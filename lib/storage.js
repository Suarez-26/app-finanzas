import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const FIREBASE_MAX_BYTES = 9_500_000;
export const FIREBASE_WARN_RATIO = 0.8;
// Postgres admite filas mucho mayores; este tope solo evita cargar en memoria un historial desproporcionado
export const SUPABASE_MAX_BYTES = 100_000_000;

export function localStore(file) {
  let lastBytes = 0;
  return {
    async load() {
      try {
        const raw = await fs.readFile(file, 'utf8');
        lastBytes = Buffer.byteLength(raw);
        return JSON.parse(raw);
      } catch (e) {
        if (e.code === 'ENOENT') {
          lastBytes = 0;
          return null;
        }
        throw e;
      }
    },
    async save(data) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const payload = JSON.stringify(data, null, 1);
      const tmp = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(tmp, payload, { flag: 'wx', mode: 0o600 });
        for (let attempt = 0; ; attempt++) {
          try {
            await fs.rename(tmp, file);
            break;
          } catch (e) {
            if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || attempt >= 5) throw e;
            await new Promise((r) => setTimeout(r, 15 * (attempt + 1)));
          }
        }
        lastBytes = Buffer.byteLength(payload);
      } finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
    },
    stats() {
      if (lastBytes === 0) {
        try { lastBytes = fsSync.statSync(file).size; } catch { /* archivo aún no creado */ }
      }
      return { backend: 'local', bytes: lastBytes, limitBytes: null, ratio: 0, nearLimit: false };
    },
  };
}

// REST conditional writes protect the entire personal ledger from lost updates.
export function realtimeStore(url, getAccessToken, request = fetch, {
  warn = console.warn,
  warnIntervalMs = 3600_000,
  maxBytes = FIREBASE_MAX_BYTES,
} = {}) {
  let etag;
  let lastBytes = 0;
  let lastWarnAt = 0;
  const send = async (options) => request(url, {
    ...options,
    headers: { Authorization: 'Bearer ' + await getAccessToken(), ...options.headers },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  const remember = (response) => {
    const value = response.headers.get('etag');
    if (!value) throw new Error('Firebase no devolvió una versión de los datos');
    etag = value;
  };
  return {
    async load() {
      const response = await send({ headers: { 'X-Firebase-ETag': 'true' } });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error('No se pudo leer Firebase (HTTP ' + response.status + ')');
      }
      const data = await response.json();
      remember(response);
      if (data === null) {
        lastBytes = 0;
        return null;
      }
      if (data.schema !== 1 || typeof data.payload !== 'string') throw new Error('Formato de datos en Firebase no reconocido');
      lastBytes = Buffer.byteLength(data.payload);
      return JSON.parse(data.payload);
    },
    async save(data) {
      if (!etag) throw new Error('Debes leer Firebase antes de escribir');
      // A JSON string preserves empty arrays, nulls and user-defined keys in RTDB.
      const payload = JSON.stringify(data);
      const bytes = Buffer.byteLength(payload);
      if (bytes > maxBytes) {
        const error = new Error('El historial supera el tamaño admitido por este modo de Firebase');
        error.status = 413;
        throw error;
      }
      const match = etag;
      etag = null; // Reload after an uncertain write or missing response.
      const response = await send({
        method: 'PUT',
        headers: { 'if-match': match, 'X-Firebase-ETag': 'true', 'Content-Type': 'application/json' },
        body: JSON.stringify({ schema: 1, payload }),
      });
      await response.body?.cancel().catch(() => {});
      if (response.status === 412) {
        const error = new Error('Los datos cambiaron en Firebase. Vuelve a intentar.');
        error.status = 409;
        error.etagConflict = true;
        throw error;
      }
      if (!response.ok) throw new Error('No se pudo guardar en Firebase (HTTP ' + response.status + ')');
      // The REST API may omit the ETag on success. Reload before the next write.
      etag = response.headers.get('etag') || null;
      lastBytes = bytes;
      if (bytes > FIREBASE_WARN_RATIO * maxBytes && bytes < maxBytes) {
        const now = Date.now();
        if (!lastWarnAt || now - lastWarnAt >= warnIntervalMs) {
          lastWarnAt = now;
          warn(`[storage] Firebase RTDB cerca del límite (${Math.round((bytes / maxBytes) * 100)}%): ${bytes}/${maxBytes} bytes`);
        }
      }
    },
    stats() {
      const ratio = maxBytes > 0 ? lastBytes / maxBytes : 0;
      return {
        backend: 'firebase',
        bytes: lastBytes,
        limitBytes: maxBytes,
        ratio,
        nearLimit: ratio >= FIREBASE_WARN_RATIO,
      };
    },
    get needsLoad() { return !etag; },
  };
}

// ---------- Supabase (Postgres vía PostgREST) ----------

/** Encabezados de la API de Supabase: las claves nuevas (sb_secret_…) van solo en apikey; las antiguas son JWT. */
export function supabaseHeaders(key) {
  return { apikey: key, ...(String(key).startsWith('eyJ') ? { Authorization: 'Bearer ' + key } : {}) };
}

/**
 * Guarda el historial completo como una fila de la tabla `table` (columna payload jsonb).
 * La columna version hace el papel del ETag de Firebase: cada escritura exige la versión que se leyó
 * y la incrementa, así dos servidores nunca pisan los cambios del otro (el perdedor recibe 409 y recarga).
 */
export function supabaseStore({ url, key, table = 'finanzas_state', id = 'v1' }, request = fetch, {
  maxBytes = SUPABASE_MAX_BYTES,
  syncCheckMs = 300,
  now = () => Date.now(),
} = {}) {
  const base = new URL(`/rest/v1/${encodeURIComponent(table)}`, url);
  let version = null; // null: hay que leer antes de escribir; 0: la fila todavía no existe
  let lastBytes = 0;
  let lastCheckedAt = 0;
  const send = (target, options = {}) => request(target, {
    ...options,
    headers: { ...supabaseHeaders(key), Accept: 'application/json', ...options.headers },
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });
  const row = (extra = '') => {
    const target = new URL(base);
    target.searchParams.set('id', 'eq.' + id);
    if (extra) target.searchParams.set('version', 'eq.' + extra);
    return target;
  };
  const fail = async (response, action) => {
    const detail = await response.text().catch(() => '');
    const hint = response.status === 404 || /relation .* does not exist|could not find the table/i.test(detail)
      ? ' Crea la tabla con supabase/schema.sql.' : response.status === 401 || response.status === 403 ? ' Revisa SUPABASE_SERVICE_KEY.' : '';
    return new Error(`No se pudo ${action} Supabase (HTTP ${response.status}).${hint}`);
  };
  const conflict = () => Object.assign(new Error('Los datos cambiaron en Supabase. Vuelve a intentar.'), { status: 409, etagConflict: true });
  return {
    async load() {
      const target = row();
      target.searchParams.set('select', 'schema,payload,version');
      const response = await send(target);
      if (!response.ok) throw await fail(response, 'leer');
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error('Supabase devolvió una respuesta inesperada');
      if (!rows.length) {
        version = 0;
        lastBytes = 0;
        lastCheckedAt = now();
        return null;
      }
      const [{ schema, payload, version: current }] = rows;
      if (schema !== 1 || !payload || typeof payload !== 'object') throw new Error('Formato de datos en Supabase no reconocido');
      version = Number(current);
      lastBytes = Buffer.byteLength(JSON.stringify(payload));
      lastCheckedAt = now();
      return payload;
    },
    async save(data) {
      if (version === null) throw new Error('Debes leer Supabase antes de escribir');
      const json = JSON.stringify(data);
      const bytes = Buffer.byteLength(json);
      if (bytes > maxBytes) throw Object.assign(new Error('El historial supera el tamaño admitido'), { status: 413 });
      const expected = version;
      version = null; // ante una respuesta incierta, la próxima operación vuelve a leer
      // El payload ya serializado se inserta tal cual: Postgres lo guarda como jsonb
      const fields = `"schema":1,"payload":${json},"version":${expected + 1},"updated_at":${JSON.stringify(new Date().toISOString())}`;
      const headers = { 'Content-Type': 'application/json', Prefer: 'return=representation' };
      // La respuesta solo trae la versión nueva, no el historial completo
      const target = expected === 0 ? new URL(base) : row(String(expected));
      target.searchParams.set('select', 'version');
      const response = expected === 0
        ? await send(target, { method: 'POST', headers, body: `{"id":${JSON.stringify(id)},${fields}}` })
        : await send(target, { method: 'PATCH', headers, body: `{${fields}}` });
      // Insertar una fila que otro servidor ya creó (409) o actualizar una versión vieja (0 filas) es un conflicto
      if (response.status === 409) { await response.body?.cancel().catch(() => {}); throw conflict(); }
      if (!response.ok) throw await fail(response, 'guardar en');
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length !== 1) throw conflict();
      version = Number(rows[0].version);
      lastBytes = bytes;
      lastCheckedAt = now();
    },
    /** Consulta solo la columna version para detectar cambios externos (conectores IA / SQL) y recargar en caliente. */
    async checkFresh() {
      if (version === null) return true;
      if (syncCheckMs > 0 && now() - lastCheckedAt < syncCheckMs) return false;
      const target = row();
      target.searchParams.set('select', 'version');
      const response = await send(target);
      if (!response.ok) throw await fail(response, 'leer');
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error('Supabase devolvió una respuesta inesperada');
      lastCheckedAt = now();
      const remoteVersion = rows.length ? Number(rows[0].version) : 0;
      if (remoteVersion !== version) {
        version = null;
        return true;
      }
      return false;
    },
    stats() {
      return { backend: 'supabase', bytes: lastBytes, limitBytes: null, ratio: 0, nearLimit: false };
    },
    get needsLoad() { return version === null; },
  };
}
