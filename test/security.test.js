import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import {
  SECURITY_HEADERS,
  createRateLimiter,
  httpError,
  readBody,
  readJson,
  resolveClientIp,
  safeEqual,
  validateApiCsrf,
  validateRequestOrigin,
} from '../lib/security.js';

function fakeReq({ headers = {}, body = '', remoteAddress = '127.0.0.1', method = 'GET' } = {}) {
  const chunks = Array.isArray(body) ? body : [Buffer.from(body)];
  const stream = Readable.from(chunks);
  stream.headers = headers;
  stream.socket = { remoteAddress };
  stream.method = method;
  return stream;
}

test('safeEqual, SECURITY_HEADERS y httpError', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(httpError(418, 'Tetera').status, 418);
  assert.equal(SECURITY_HEADERS['X-Content-Type-Options'], 'nosniff');
  assert.equal(SECURITY_HEADERS['X-Frame-Options'], 'DENY');
  assert.match(SECURITY_HEADERS['Content-Security-Policy'], /frame-ancestors 'none'/);
});

test('readBody y readJson manejan límites 413 y objetos planos 400', async () => {
  assert.deepEqual(await readJson(fakeReq({ body: '' })), {});
  assert.deepEqual(await readJson(fakeReq({ body: '{"a":1}' })), { a: 1 });
  await assert.rejects(readJson(fakeReq({ body: 'null' })), { status: 400 });
  await assert.rejects(readJson(fakeReq({ body: '[1,2]' })), { status: 400 });
  await assert.rejects(readJson(fakeReq({ body: '"texto"' })), { status: 400 });
  await assert.rejects(readJson(fakeReq({ body: '{mal' })), { status: 400 });

  await assert.rejects(readBody(fakeReq({ headers: { 'content-length': '20' }, body: '12345' }), 10), { status: 413 });
  const reqStream = fakeReq({ body: ['123456', '78901'] });
  await assert.rejects(readBody(reqStream, 10), { status: 413 });
});

test('resolveClientIp respeta trustProxy y toma la última IP válida de X-Forwarded-For', () => {
  const req = {
    headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.5, basura-invalida' },
    socket: { remoteAddress: '10.0.0.1' },
  };
  assert.equal(resolveClientIp(req, { trustProxy: false }), '10.0.0.1');
  assert.equal(resolveClientIp(req, { trustProxy: true }), '203.0.113.5');
  assert.equal(resolveClientIp({ headers: { 'x-forwarded-for': 'invalida' }, socket: { remoteAddress: '10.0.0.2' } }, { trustProxy: true }), '10.0.0.2');
});

test('createRateLimiter acota memoria, limpia expirados y emite Retry-After', () => {
  const rl = createRateLimiter({ maxEntries: 2 });
  rl.check('ip1', 2, 60_000);
  rl.check('ip1', 2, 60_000);
  assert.throws(() => rl.check('ip1', 2, 60_000), (err) => err.status === 429 && Number(err.headers['Retry-After']) >= 1);
  rl.check('ip2', 2, 60_000);
  rl.check('ip3', 2, 60_000); // evicta entrada más antigua para respetar maxEntries=2
  assert.equal(rl.size, 2);
});

test('validateRequestOrigin y validateApiCsrf aplican políticas de origen y cabecera', () => {
  const appOrigin = new URL('http://localhost:3000');
  validateRequestOrigin({ headers: { origin: 'http://127.0.0.1:3000' } }, { appOrigin, loopback: true, configuredOrigin: '', port: 3000 });
  assert.throws(() => validateRequestOrigin({ headers: { origin: 'https://evil.test' } }, { appOrigin, loopback: true, configuredOrigin: '', port: 3000 }), { status: 403 });
  validateRequestOrigin({ headers: { 'sec-fetch-site': 'same-origin' } }, { appOrigin, loopback: true, configuredOrigin: '', port: 3000 });
  assert.throws(() => validateRequestOrigin({ headers: { 'sec-fetch-site': 'cross-site' } }, { appOrigin, loopback: true, configuredOrigin: '', port: 3000 }), { status: 403 });

  validateApiCsrf({ method: 'POST', headers: {} }, '/api/ingest');
  validateApiCsrf({ method: 'POST', headers: { 'x-finanzas-request': '1' } }, '/api/transactions');
  assert.throws(() => validateApiCsrf({ method: 'POST', headers: {} }, '/api/transactions'), { status: 403, message: 'Solicitud no permitida' });
});
