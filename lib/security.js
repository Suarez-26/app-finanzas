// Utilidades de seguridad HTTP: errores, cabeceras, lectura acotada, CSRF, origen e IP de cliente.
import crypto from 'node:crypto';
import net from 'node:net';

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

export function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function readBody(req, limit = 8e6) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume();
      reject(httpError(413, 'Cuerpo demasiado grande'));
      return;
    }
    const chunks = [];
    let size = 0;
    let oversized = false;
    const onData = (chunk) => {
      if (oversized) return;
      size += chunk.length;
      if (size > limit) {
        oversized = true;
        chunks.length = 0;
        req.removeListener('data', onData);
        req.removeListener('end', onEnd);
        req.removeListener('error', onError);
        req.resume();
        reject(httpError(413, 'Cuerpo demasiado grande'));
      } else {
        chunks.push(chunk);
      }
    };
    const onEnd = () => { if (!oversized) resolve(Buffer.concat(chunks)); };
    const onError = (err) => { if (!oversized) reject(err); };
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

export async function readJson(req, limit = 8e6) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  let data;
  try {
    data = JSON.parse(buf.toString('utf8'));
  } catch {
    throw httpError(400, 'JSON inválido');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw httpError(400, 'JSON inválido');
  }
  return data;
}

/**
 * Resuelve la IP del cliente. Solo confía en X-Forwarded-For cuando trustProxy es true,
 * tomando la última IP válida (la agregada por el proxy confiable de borde).
 */
export function resolveClientIp(req, { trustProxy = false } = {}) {
  const direct = req.socket?.remoteAddress || 'unknown';
  if (!trustProxy) return direct;
  const raw = req.headers?.['x-forwarded-for'];
  const header = Array.isArray(raw) ? raw.join(',') : raw;
  if (typeof header !== 'string' || !header.trim()) return direct;
  const parts = header.split(',');
  for (let i = parts.length - 1; i >= 0; i--) {
    const ip = parts[i].trim();
    if (net.isIP(ip)) return ip;
  }
  return direct;
}

export function createRateLimiter({ maxEntries = 2000 } = {}) {
  const buckets = new Map();

  function prune(now = Date.now()) {
    for (const [k, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(k);
    }
  }

  function check(key, limit, windowMs) {
    const now = Date.now();
    prune(now);
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      if (buckets.size >= maxEntries) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count++;
    if (entry.count > limit) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      const err = httpError(429, 'Demasiadas solicitudes. Intenta de nuevo en unos momentos.');
      err.headers = { 'Retry-After': String(retryAfter) };
      throw err;
    }
  }

  return {
    check,
    clear: () => buckets.clear(),
    get size() { prune(); return buckets.size; },
  };
}

export function validateRequestOrigin(req, { appOrigin, loopback, configuredOrigin, port }) {
  const origin = req.headers.origin;
  const localOrigin = loopback && !configuredOrigin
    && [`http://localhost:${port}`, `http://127.0.0.1:${port}`, `http://[::1]:${port}`].includes(origin);
  if (origin !== undefined) {
    if (origin !== appOrigin.origin && !localOrigin) throw httpError(403, 'Origen no permitido');
    return;
  }
  if (req.headers['sec-fetch-site'] !== undefined) {
    const site = String(req.headers['sec-fetch-site']).trim().toLowerCase();
    if (!['same-origin', 'none'].includes(site)) throw httpError(403, 'Origen no permitido');
  }
}

export function validateApiCsrf(req, pathname) {
  if (['POST', 'PUT', 'DELETE'].includes(req.method) && !(req.method === 'POST' && pathname === '/api/ingest')) {
    if (req.headers['x-finanzas-request'] !== '1') throw httpError(403, 'Solicitud no permitida');
  }
}
