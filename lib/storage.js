import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function localStore(file) {
  return {
    async load() {
      try { return JSON.parse(await fs.readFile(file, 'utf8')); }
      catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async save(data) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(tmp, JSON.stringify(data, null, 1), { flag: 'wx', mode: 0o600 });
        await fs.rename(tmp, file);
      } finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
    },
  };
}

// REST conditional writes protect the entire personal ledger from lost updates.
export function realtimeStore(url, getAccessToken, request = fetch) {
  let etag;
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
      if (!response.ok) throw new Error('No se pudo leer Firebase (HTTP ' + response.status + ')');
      const data = await response.json();
      remember(response);
      if (data === null) return null;
      if (data.schema !== 1 || typeof data.payload !== 'string') throw new Error('Formato de datos en Firebase no reconocido');
      return JSON.parse(data.payload);
    },
    async save(data) {
      if (!etag) throw new Error('Debes leer Firebase antes de escribir');
      // A JSON string preserves empty arrays, nulls and user-defined keys in RTDB.
      const payload = JSON.stringify(data);
      if (Buffer.byteLength(payload) > 9_500_000) {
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
        throw error;
      }
      if (!response.ok) throw new Error('No se pudo guardar en Firebase (HTTP ' + response.status + ')');
      // The REST API may omit the ETag on success. Reload before the next write.
      etag = response.headers.get('etag') || null;
    },
    get needsLoad() { return !etag; },
  };
}
