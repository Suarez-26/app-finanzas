const SESSION_AGE = 5 * 24 * 60 * 60;
const REMEMBER_AGE = 365 * 24 * 60 * 60;
const SESSION_COOKIE = 'finanzas_session';
const REFRESH_COOKIE = 'finanzas_refresh';
const INVALID_REFRESH = new Set(['TOKEN_EXPIRED', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_REFRESH_TOKEN']);
const INVALID_ACCOUNT = new Set(['auth/user-disabled', 'auth/user-not-found', 'auth/id-token-revoked', 'auth/session-cookie-revoked']);

export function createOwnerSession({ auth, ownerUid, webKey, secure, httpError, request = fetch }) {
  const signInUrl = new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword');
  const refreshUrl = new URL('https://securetoken.googleapis.com/v1/token');
  signInUrl.searchParams.set('key', webKey);
  refreshUrl.searchParams.set('key', webKey);

  const unavailable = () => httpError(503, 'Firebase Auth no está disponible. Intenta de nuevo.');
  const unauthorized = () => httpError(401, 'Inicia sesión para continuar');
  const cookie = (name, value, age) =>
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;

  function readCookie(header, name) {
    const value = header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(name + '='));
    try { return value ? decodeURIComponent(value.slice(name.length + 1)) : ''; } catch { return ''; }
  }

  async function exchange(url, body, contentType) {
    try {
      const response = await request(url, {
        method: 'POST', headers: { 'Content-Type': contentType }, body, signal: AbortSignal.timeout(10000),
      });
      return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) };
    } catch {
      throw unavailable();
    }
  }

  async function issueCookies(idToken, refreshToken) {
    if (typeof idToken !== 'string' || !idToken || typeof refreshToken !== 'string' || !refreshToken) throw unavailable();
    const session = await auth.createSessionCookie(idToken, { expiresIn: SESSION_AGE * 1000 }).catch(() => { throw unavailable(); });
    return [cookie(SESSION_COOKIE, session, SESSION_AGE), cookie(REFRESH_COOKIE, refreshToken, REMEMBER_AGE)];
  }

  async function login(email, password) {
    if (typeof email !== 'string' || typeof password !== 'string' || email.length > 320 || password.length > 1024) {
      throw httpError(400, 'Correo o contraseña inválidos');
    }
    const { ok, status, data } = await exchange(signInUrl, JSON.stringify({ email, password, returnSecureToken: true }), 'application/json');
    if (status === 429) throw httpError(429, 'Demasiados intentos. Espera antes de volver a intentar.');
    if (!ok) throw status >= 500 ? unavailable() : httpError(401, 'Correo o contraseña incorrectos');
    if (data.localId !== ownerUid) throw httpError(401, 'Correo o contraseña incorrectos');
    return issueCookies(data.idToken, data.refreshToken);
  }

  async function authenticate(header) {
    const session = readCookie(header, SESSION_COOKIE);
    if (session) {
      let account;
      try {
        account = await auth.verifySessionCookie(session, true);
      } catch (error) {
        if (INVALID_ACCOUNT.has(error.code)) throw unauthorized();
        // Firebase devuelve argument-error para una cookie malformada o con firma inválida.
        if (!['auth/session-cookie-expired', 'auth/argument-error'].includes(error.code)) throw unavailable();
      }
      if (account) {
        if (account.uid !== ownerUid) throw unauthorized();
        return null;
      }
    }

    const refreshToken = readCookie(header, REFRESH_COOKIE);
    if (!refreshToken) throw unauthorized();
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken });
    const { ok, data } = await exchange(refreshUrl, body, 'application/x-www-form-urlencoded');
    if (!ok) throw INVALID_REFRESH.has(data.error?.message) ? unauthorized() : unavailable();
    if (data.user_id !== ownerUid) throw unauthorized();
    if (typeof data.id_token !== 'string' || !data.id_token) throw unavailable();
    let account;
    try {
      account = await auth.verifyIdToken(data.id_token, true);
    } catch (error) {
      throw INVALID_ACCOUNT.has(error.code) ? unauthorized() : unavailable();
    }
    if (account.uid !== ownerUid) throw unauthorized();
    return issueCookies(data.id_token, data.refresh_token);
  }

  function clear() {
    return [cookie(SESSION_COOKIE, '', 0), cookie(REFRESH_COOKIE, '', 0)];
  }

  async function logout() {
    try {
      await auth.revokeRefreshTokens?.(ownerUid);
    } catch { /* best-effort: no interrumpir el cierre de sesión si Firebase falla */ }
    return clear();
  }

  return { login, authenticate, clear, logout };
}
