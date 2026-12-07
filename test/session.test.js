import assert from 'node:assert/strict';
import test from 'node:test';
import { createOwnerSession } from '../lib/session.js';

const authError = (code) => Object.assign(new Error(code), { code });
const requestCookies = (headers) => headers.map((header) => header.split(';')[0]).join('; ');
const config = {
  ownerUid: 'propietario',
  webKey: 'clave-de-prueba',
  secure: true,
  httpError: (status, message) => Object.assign(new Error(message), { status }),
};

test('el dispositivo recupera la sesión vencida tras reiniciar el servidor', async () => {
  let revokedUid = null;
  const auth = {
    async createSessionCookie(idToken, { expiresIn }) {
      assert.equal(expiresIn, 5 * 24 * 60 * 60 * 1000);
      return 'sesion-' + idToken;
    },
    async verifySessionCookie(session, checkRevoked) {
      assert.equal(checkRevoked, true);
      if (session === 'sesion-inicial') throw authError('auth/session-cookie-expired');
      assert.equal(session, 'sesion-renovada');
      return { uid: config.ownerUid };
    },
    async verifyIdToken(idToken, checkRevoked) {
      assert.equal(idToken, 'renovada');
      assert.equal(checkRevoked, true);
      return { uid: config.ownerUid };
    },
    async revokeRefreshTokens(uid) {
      revokedUid = uid;
    },
  };
  const beforeRestart = createOwnerSession({
    ...config, auth,
    request: async (url, { body }) => {
      assert.equal(url.pathname, '/v1/accounts:signInWithPassword');
      assert.equal(JSON.parse(body).returnSecureToken, true);
      return Response.json({ idToken: 'inicial', localId: config.ownerUid, refreshToken: 'token/inicial' });
    },
  });
  const initial = await beforeRestart.login('propietario@example.com', 'contraseña de prueba');
  assert.ok(initial.every((value) => value.includes('HttpOnly; SameSite=Strict') && value.endsWith('; Secure')));
  assert.match(initial[1], /Max-Age=31536000/);

  let refreshCount = 0;
  const afterRestart = createOwnerSession({
    ...config, auth,
    request: async (url, { body, headers }) => {
      refreshCount++;
      assert.equal(url.hostname, 'securetoken.googleapis.com');
      assert.equal(headers['Content-Type'], 'application/x-www-form-urlencoded');
      assert.equal(body.get('grant_type'), 'refresh_token');
      assert.equal(body.get('refresh_token'), 'token/inicial');
      return Response.json({ id_token: 'renovada', user_id: config.ownerUid, refresh_token: 'token-nuevo' });
    },
  });
  const renewed = await afterRestart.authenticate(requestCookies(initial));
  assert.match(renewed[1], /^finanzas_refresh=token-nuevo;/);
  assert.equal(await afterRestart.authenticate(requestCookies(renewed)), null);
  assert.equal(refreshCount, 1);
  const cleared = afterRestart.clear();
  assert.ok(cleared.every((header) => header.includes('Max-Age=0')));
  await assert.rejects(afterRestart.authenticate(requestCookies(cleared)), { status: 401 });
  const loggedOut = await afterRestart.logout();
  assert.equal(revokedUid, config.ownerUid);
  assert.ok(loggedOut.every((header) => header.includes('Max-Age=0')));
});

test('logout tolera fallos al revocar tokens y login unifica el mensaje 401', async () => {
  const auth = {
    async revokeRefreshTokens() { throw new Error('Firebase caído'); },
  };
  let nextResponse;
  const session = createOwnerSession({
    ...config, auth,
    request: async () => nextResponse,
  });
  const cleared = await session.logout();
  assert.ok(cleared.every((header) => header.includes('Max-Age=0')));

  nextResponse = Response.json({ error: { message: 'INVALID_PASSWORD' } }, { status: 400 });
  await assert.rejects(session.login('a@example.com', 'mal'), { status: 401, message: 'Correo o contraseña incorrectos' });
  nextResponse = Response.json({ idToken: 't', localId: 'otro-usuario', refreshToken: 'r' });
  await assert.rejects(session.login('otro@example.com', 'bien'), { status: 401, message: 'Correo o contraseña incorrectos' });
});

test('la renovación rechaza cuentas revocadas y distingue una caída temporal de Firebase', async () => {
  const auth = {
    async verifySessionCookie() { throw authError('auth/session-cookie-revoked'); },
    async createSessionCookie() { assert.fail('No debe crear una sesión'); },
  };
  let response;
  let requests = 0;
  const session = createOwnerSession({
    ...config, auth,
    request: async () => {
      requests++;
      return response;
    },
  });
  await assert.rejects(session.authenticate('finanzas_session=revocada; finanzas_refresh=anterior'), { status: 401 });
  assert.equal(requests, 0);
  response = Response.json({ error: { message: 'TOKEN_EXPIRED' } }, { status: 400 });
  await assert.rejects(session.authenticate('finanzas_refresh=revocada'), { status: 401 });
  response = Response.json({ user_id: 'otra-cuenta' });
  await assert.rejects(session.authenticate('finanzas_refresh=otra-cuenta'), { status: 401 });
  response = new Response(null, { status: 503 });
  await assert.rejects(session.authenticate('finanzas_refresh=vigente'), { status: 503 });
});
