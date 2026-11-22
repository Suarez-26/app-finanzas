import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const FIREBASE_MAX_BYTES = 9_500_000;
export const FIREBASE_WARN_RATIO = 0.8;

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
