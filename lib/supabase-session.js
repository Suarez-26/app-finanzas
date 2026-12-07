// Sesión de la persona propietaria con Supabase Auth. Misma interfaz que lib/session.js (Firebase):
// login(email, password), authenticate(cookieHeader) → cookies nuevas o null, logout(cookieHeader), clear().
// El access token (JWT, ~1 h) y el refresh token viajan solo en cookies HttpOnly; el navegador nunca los lee.
import crypto from 'node:crypto';

const SESSION_AGE = 5 * 24 * 60 * 60;
const REMEMBER_AGE = 365 * 24 * 60 * 60;
const SESSION_COOKIE = 'finanzas_session';
const REFRESH_COOKIE = 'finanzas_refresh';
const JWKS_TTL_MS = 10 * 60_000;
const REMOTE_CACHE_MS = 60_000;
// Supabase rota el refresh token en cada uso: las peticiones simultáneas comparten una sola renovación
const REFRESH_REUSE_MS = 30_000;

const b64json = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

export function decodeJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    return { header: b64json(parts[0]), payload: b64json(parts[1]), signed: `${parts[0]}.${parts[1]}`, signature: Buffer.from(parts[2], 'base64url') };
  } catch {
    return null;
  }
}

export function createSupabaseSession({
  url, anonKey, ownerId, secure, httpError, jwtSecret = '', request = fetch, now = () => Date.now(),
}) {
  const base = new URL(url);
  const issuer = new URL('/auth/v1', base).href;
  const endpoint = (path) => new URL(path, base);
  const unavailable = () => httpError(503, 'Supabase Auth no está disponible. Intenta de nuevo.');
  const unauthorized = () => httpError(401, 'Inicia sesión para continuar');
  const cookie = (name, value, age) =>
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const keyHeaders = { apikey: anonKey };
  let revokedBefore = 0; // instante del último cierre de sesión (ms)

  function readCookie(header, name) {
    const value = header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(name + '='));
    try { return value ? decodeURIComponent(value.slice(name.length + 1)) : ''; } catch { return ''; }
  }

  async function call(path, { method = 'POST', body, token } = {}) {
    try {
      const response = await request(endpoint(path), {
        method,
        headers: { ...keyHeaders, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) };
    } catch {
      throw unavailable();
    }
  }

  // ---------- Verificación del access token ----------
  let jwks = { keys: new Map(), fetchedAt: 0 };
  async function publicKey(kid, force = false) {
    if (force || now() - jwks.fetchedAt > JWKS_TTL_MS) {
      const { ok, data } = await call('/auth/v1/.well-known/jwks.json', { method: 'GET' });
      if (ok && Array.isArray(data.keys)) {
        const keys = new Map();
        for (const jwk of data.keys) {
          try { keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })); } catch { /* clave no compatible */ }
        }
        jwks = { keys, fetchedAt: now() };
      }
    }
    return jwks.keys.get(kid) || null;
  }

  const remoteChecks = new Map(); // token → vence (ms) cuando no hay forma de verificar la firma localmente
  async function signatureValid(jwt, token) {
    const { header, signed, signature } = jwt;
    if (header.alg === 'HS256') {
      if (jwtSecret) {
        const expected = crypto.createHmac('sha256', jwtSecret).update(signed).digest();
        return expected.length === signature.length && crypto.timingSafeEqual(expected, signature);
      }
      // Proyecto con el secreto JWT antiguo y sin SUPABASE_JWT_SECRET: Supabase confirma el token (con caché breve)
      for (const [cached, until] of remoteChecks) if (until <= now()) remoteChecks.delete(cached);
      if (remoteChecks.has(token)) return true;
      const { ok, status, data } = await call('/auth/v1/user', { method: 'GET', token });
      if (status >= 500) throw unavailable();
      if (!ok || data.id !== ownerId) return false;
      if (remoteChecks.size > 50) remoteChecks.clear();
      remoteChecks.set(token, now() + REMOTE_CACHE_MS);
      return true;
    }
    if (header.alg !== 'ES256' && header.alg !== 'RS256') return false;
    const key = (await publicKey(header.kid)) || (await publicKey(header.kid, true));
    if (!key) return false;
    return crypto.verify('sha256', Buffer.from(signed), header.alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key, signature);
  }

  /** 'ok' si el token es válido y de la persona propietaria, 'expired' si solo venció, 'invalid' en otro caso. */
  async function check(token) {
    const jwt = decodeJwt(token);
    if (!jwt) return 'invalid';
    const { payload } = jwt;
    if (payload.iss && payload.iss !== issuer) return 'invalid';
    const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audience.includes('authenticated') || payload.sub !== ownerId) return 'invalid';
    // Un token emitido antes del último cierre de sesión ya no vale, aunque su firma y su vencimiento sigan bien
    if (revokedBefore && !(Number(payload.iat) * 1000 >= revokedBefore)) return 'invalid';
    if (!(await signatureValid(jwt, token))) return 'invalid';
    return Number(payload.exp) * 1000 > now() + 5000 ? 'ok' : 'expired';
  }

  function issueCookies({ access_token: access, refresh_token: refresh, user }) {
    if (typeof access !== 'string' || !access || typeof refresh !== 'string' || !refresh) throw unavailable();
    if (user?.id !== ownerId || decodeJwt(access)?.payload.sub !== ownerId) throw unauthorized();
    return [cookie(SESSION_COOKIE, access, SESSION_AGE), cookie(REFRESH_COOKIE, refresh, REMEMBER_AGE)];
  }

  async function login(email, password) {
    if (typeof email !== 'string' || typeof password !== 'string' || email.length > 320 || password.length > 1024) {
      throw httpError(400, 'Correo o contraseña inválidos');
    }
    const { ok, status, data } = await call('/auth/v1/token?grant_type=password', { body: { email, password } });
    if (status === 429) throw httpError(429, 'Demasiados intentos. Espera antes de volver a intentar.');
    if (!ok) throw status >= 500 ? unavailable() : httpError(401, 'Correo o contraseña incorrectos');
    if (data.user?.id !== ownerId) throw httpError(401, 'Correo o contraseña incorrectos');
    return issueCookies(data);
  }

  const refreshing = new Map(); // refresh token → { promise, at }
  function renew(refreshToken) {
    for (const [token, entry] of refreshing) if (now() - entry.at > REFRESH_REUSE_MS) refreshing.delete(token);
    const current = refreshing.get(refreshToken);
    if (current) return current.promise;
    const promise = (async () => {
      const { ok, status, data } = await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: refreshToken } });
      if (!ok) throw status >= 500 || status === 429 ? unavailable() : unauthorized();
      return { cookies: issueCookies(data), access: data.access_token };
    })();
    refreshing.set(refreshToken, { promise, at: now() });
    promise.catch(() => refreshing.delete(refreshToken));
    return promise;
  }

  async function authenticate(header) {
    const access = readCookie(header, SESSION_COOKIE);
    if (access && (await check(access)) === 'ok') return null;
    const refreshToken = readCookie(header, REFRESH_COOKIE);
    if (!refreshToken) throw unauthorized();
    return (await renew(refreshToken)).cookies;
  }

  function clear() {
    return [cookie(SESSION_COOKIE, '', 0), cookie(REFRESH_COOKIE, '', 0)];
  }

  /** Cierra la sesión en todos los dispositivos (revoca los refresh tokens); si Supabase falla, igual borra las cookies. */
  async function logout(header) {
    try {
      let access = readCookie(header, SESSION_COOKIE);
      if (!access || (await check(access)) !== 'ok') {
        const refreshToken = readCookie(header, REFRESH_COOKIE);
        access = refreshToken ? (await renew(refreshToken)).access : '';
      }
      if (access) await call('/auth/v1/logout?scope=global', { token: access });
    } catch { /* best-effort */ }
    // Las renovaciones recientes guardadas en memoria tampoco pueden reutilizarse después de salir
    refreshing.clear();
    remoteChecks.clear();
    // iat va en segundos: se redondea para que un inicio de sesión inmediato después de salir siga funcionando
    revokedBefore = Math.floor(now() / 1000) * 1000;
    return clear();
  }

  return { login, authenticate, clear, logout };
}
