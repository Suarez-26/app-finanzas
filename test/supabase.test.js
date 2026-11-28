import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { supabaseStore, supabaseHeaders } from '../lib/storage.js';
import { createSupabaseSession } from '../lib/supabase-session.js';
import { supabaseConfig } from '../lib/backends.js';
import { createFakeSupabase } from './fixtures/fake-supabase.mjs';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const cookieHeader = (cookies) => cookies.map((c) => c.split(';')[0]).join('; ');

test('el historial se guarda en una fila de Supabase y la versión impide pisar cambios de otro servidor', async () => {
  const fake = createFakeSupabase();
  const makeStore = () => supabaseStore({ url: fake.state.origin, key: fake.serviceKey }, fake.request);
  const first = makeStore();
  const second = makeStore();
  assert.equal(await first.load(), null);
  assert.equal(await second.load(), null);
  const data = { settings: { baseCurrency: 'COP' }, transactions: [], lists: [{ name: 'Viaje', expenses: [] }], rates: null };
  await first.save(data);
  assert.equal(fake.state.row.version, 1);
  assert.deepEqual(fake.state.row.payload, data);
  // El segundo servidor leyó cuando la fila no existía: su inserción es un conflicto y debe recargar
  await assert.rejects(second.save({ transactions: ['obsoleto'] }), { status: 409, etagConflict: true });
  assert.equal(second.needsLoad, true);
  assert.deepEqual(await second.load(), data);
  await second.save({ ...data, budgets: { Comida: 50000 } });
  assert.equal(fake.state.row.version, 2);
  // Ahora el primero tiene la versión 1, ya superada
  await assert.rejects(first.save({ ...data, budgets: {} }), { status: 409, etagConflict: true });
  assert.deepEqual((await first.load()).budgets, { Comida: 50000 });
  assert.deepEqual(first.stats(), { backend: 'supabase', bytes: first.stats().bytes, limitBytes: null, ratio: 0, nearLimit: false });
  await assert.rejects(makeStore().save(data), /leer Supabase antes de escribir/);
});

test('las claves nuevas de Supabase van solo en apikey y las antiguas (JWT) también como Bearer', () => {
  assert.deepEqual(supabaseHeaders('sb_secret_abc'), { apikey: 'sb_secret_abc' });
  assert.deepEqual(supabaseHeaders('eyJhbGciOi.x.y'), { apikey: 'eyJhbGciOi.x.y', Authorization: 'Bearer eyJhbGciOi.x.y' });
});

test('la configuración de Supabase exige URL del proyecto, UUID de la propietaria y claves distintas', () => {
  const env = { SUPABASE_URL: 'https://abcd.supabase.co', SUPABASE_SERVICE_KEY: 'sb_secret_x', SUPABASE_ANON_KEY: 'sb_publishable_x',
    SUPABASE_OWNER_ID: '11111111-2222-4333-8444-555555555555' };
  assert.equal(supabaseConfig(env).url.href, 'https://abcd.supabase.co/');
  assert.throws(() => supabaseConfig({ ...env, SUPABASE_URL: 'http://abcd.supabase.co' }), /URL del proyecto/);
  assert.throws(() => supabaseConfig({ ...env, SUPABASE_URL: 'https://abcd.supabase.co/rest/v1' }), /URL del proyecto/);
  assert.throws(() => supabaseConfig({ ...env, SUPABASE_OWNER_ID: 'propietaria' }), /UUID/);
  assert.throws(() => supabaseConfig({ ...env, SUPABASE_ANON_KEY: 'sb_secret_x' }), /clave secreta/);
  assert.throws(() => supabaseConfig({ SUPABASE_URL: env.SUPABASE_URL }), /Completa/);
  // Supabase local (supabase start) sí puede usar HTTP
  assert.equal(supabaseConfig({ ...env, SUPABASE_URL: 'http://127.0.0.1:54321' }).url.port, '54321');
});

test('Supabase Auth: solo la propietaria entra, el token vencido se renueva una sola vez y cerrar sesión lo revoca', async () => {
  const fake = createFakeSupabase();
  const make = (extra = {}) => createSupabaseSession({ url: fake.state.origin, anonKey: fake.anonKey, ownerId: fake.ownerId, secure: true,
    httpError, request: fake.request, ...extra });
  const session = make();
  await assert.rejects(session.login(fake.email, 'otra clave'), { status: 401 });
  const cookies = await session.login(fake.email, fake.password);
  assert.ok(cookies.every((c) => c.includes('HttpOnly; SameSite=Strict') && c.endsWith('; Secure')));
  assert.match(cookies[1], /Max-Age=31536000/);
  assert.equal(await session.authenticate(cookieHeader(cookies)), null);

  // Otra persona registrada en el mismo proyecto no es la propietaria
  const other = make({ ownerId: '99999999-2222-4333-8444-555555555555' });
  await assert.rejects(other.login(fake.email, fake.password), { status: 401 });

  // Un token con la firma alterada no sirve: se intenta renovar con el refresh token
  const [header, payload] = fake.accessFor(fake.ownerId).split('.');
  const forged = `finanzas_session=${header}.${payload}.AAAA`;
  await assert.rejects(session.authenticate(forged), { status: 401 });

  // Token vencido: varias peticiones simultáneas comparten una sola renovación (Supabase rota el refresh token)
  const realNow = fake.state.now;
  fake.state.now = () => realNow() + 2 * 3600_000;
  const later = make({ now: fake.state.now });
  const results = await Promise.all([1, 2, 3].map(() => later.authenticate(cookieHeader(cookies))));
  assert.equal(fake.state.calls.refresh, 1);
  assert.ok(results.every((r) => Array.isArray(r) && r[0] === results[0][0]));
  assert.equal(await later.authenticate(cookieHeader(results[0])), null);

  // Cerrar sesión revoca en Supabase y borra las cookies, aunque el token estuviera vencido
  const cleared = await later.logout(cookieHeader(results[0]));
  assert.equal(fake.state.calls.logout, 1);
  assert.ok(cleared.every((c) => c.includes('Max-Age=0')));
  await assert.rejects(later.authenticate(cookieHeader(cookies)), { status: 401 });
});

test('Supabase Auth con el secreto JWT antiguo (HS256)', async () => {
  const fake = createFakeSupabase();
  const secret = 'secreto-jwt-de-prueba-con-longitud-suficiente';
  const token = fake.sign({ sub: fake.ownerId, aud: 'authenticated', iss: `${fake.state.origin}/auth/v1`, exp: Math.floor(Date.now() / 1000) + 600 },
    { alg: 'HS256', secret });
  const session = createSupabaseSession({ url: fake.state.origin, anonKey: fake.anonKey, ownerId: fake.ownerId, secure: false, httpError,
    request: fake.request, jwtSecret: secret });
  assert.equal(await session.authenticate(`finanzas_session=${token}`), null);
  const wrongSecret = createSupabaseSession({ url: fake.state.origin, anonKey: fake.anonKey, ownerId: fake.ownerId, secure: false, httpError,
    request: fake.request, jwtSecret: 'otro-secreto' });
  await assert.rejects(wrongSecret.authenticate(`finanzas_session=${token}`), { status: 401 });
});

test('el servidor completo funciona con Supabase: pide sesión, guarda y conserva los datos al reiniciar', { timeout: 30000 }, async () => {
  const fake = createFakeSupabase();
  const supa = await fake.listen();
  const root = await mkdtemp(join(tmpdir(), 'finanzas-supabase-'));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const start = async () => {
    const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_ORIGIN: '',
      DATA_BACKEND: 'supabase', AI_PROVIDER: 'local', DATA_DIR: root, FINANZAS_RESTORE_FILE: '', TZ: 'America/Bogota',
      SUPABASE_URL: supa.url, SUPABASE_SERVICE_KEY: fake.serviceKey, SUPABASE_ANON_KEY: fake.anonKey, SUPABASE_OWNER_ID: fake.ownerId } });
    const closed = once(child, 'close');
    await new Promise((resolve, reject) => {
      let error = '';
      child.stderr.on('data', (chunk) => { error += chunk; });
      child.stdout.on('data', (chunk) => { if (String(chunk).includes('App de finanzas en')) resolve(); });
      closed.then(() => reject(new Error(error || 'El servidor terminó antes de iniciar')));
    });
    return { stop: async () => { child.kill(); await closed; } };
  };
  const base = `http://127.0.0.1:${port}`;
  const H = { 'Content-Type': 'application/json', 'X-Finanzas-Request': '1' };
  let app = await start();
  try {
    assert.equal(fake.state.row.version, 1, 'el primer arranque crea la fila');
    assert.equal((await fetch(base + '/api/state')).status, 401);
    assert.equal((await fetch(base + '/api/session/login', { method: 'POST', headers: H,
      body: JSON.stringify({ email: fake.email, password: 'mala' }) })).status, 401);
    const login = await fetch(base + '/api/session/login', { method: 'POST', headers: H, body: JSON.stringify({ email: fake.email, password: fake.password }) });
    assert.equal(login.status, 200);
    const cookie = cookieHeader(login.headers.getSetCookie());
    const saved = await fetch(base + '/api/transactions', { method: 'POST', headers: { ...H, Cookie: cookie },
      body: JSON.stringify({ amount: 25000, description: 'Almuerzo' }) });
    assert.equal(saved.status, 201);
    assert.equal(fake.state.row.payload.transactions.length, 1);

    await app.stop();
    app = await start();
    const state = await (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json();
    assert.equal(state.cloud, true);
    assert.equal(state.storage.backend, 'supabase');
    assert.deepEqual(state.transactions.map((t) => [t.description, t.amount]), [['Almuerzo', 25000]]);
  } finally {
    await app.stop();
    await supa.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('cambios externos en Supabase (Claude / ChatGPT / Antigravity) se reflejan en caliente sin reiniciar ni dar 409', { timeout: 30000 }, async () => {
  const fake = createFakeSupabase();
  const supa = await fake.listen();
  const root = await mkdtemp(join(tmpdir(), 'finanzas-supabase-sync-'));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_ORIGIN: '',
      DATA_BACKEND: 'supabase', SUPABASE_SYNC_MS: '0', AI_PROVIDER: 'local', DATA_DIR: root, FINANZAS_RESTORE_FILE: '', TZ: 'America/Bogota',
      SUPABASE_URL: supa.url, SUPABASE_SERVICE_KEY: fake.serviceKey, SUPABASE_ANON_KEY: fake.anonKey, SUPABASE_OWNER_ID: fake.ownerId,
    },
  });
  const closed = once(child, 'close');
  await new Promise((resolve, reject) => {
    let error = '';
    child.stderr.on('data', (chunk) => { error += chunk; });
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('App de finanzas en')) resolve(); });
    closed.then(() => reject(new Error(error || 'El servidor terminó antes de iniciar')));
  });
  const base = `http://127.0.0.1:${port}`;
  const H = { 'Content-Type': 'application/json', 'X-Finanzas-Request': '1' };
  try {
    const login = await fetch(base + '/api/session/login', { method: 'POST', headers: H, body: JSON.stringify({ email: fake.email, password: fake.password }) });
    const cookie = cookieHeader(login.headers.getSetCookie());

    // Simula que un conector externo (Claude / ChatGPT / Antigravity) inserta un movimiento y ajusta saldo subiendo version
    const extPayload = structuredClone(fake.state.row.payload);
    extPayload.accounts[0].balance = -18000;
    extPayload.transactions.push({
      id: 'ext0000000000001', type: 'expense', amount: 18000, currency: 'COP', amountBase: 18000,
      accountId: 'efectivo', installments: 1, amountAccount: 18000, description: 'Café desde conector',
      note: '', category: 'Comida', date: '2026-11-28', tags: [], source: 'conector', createdAt: '2026-11-28T22:00:00.000Z',
    });
    fake.state.row.payload = extPayload;
    fake.state.row.version += 1;

    // Sin reiniciar el servidor, GET /api/state detecta la nueva versión y devuelve el movimiento y saldo actualizados
    const state = await (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json();
    assert.equal(state.transactions.length, 1);
    assert.equal(state.transactions[0].description, 'Café desde conector');
    assert.equal(state.accounts.find((a) => a.id === 'efectivo').balance, -18000);

    // Si después otro cambio externo entra justo antes de guardar desde la app, la app recarga primero y suma ambos sin pisar nada ni dar 409
    const extPayload2 = structuredClone(fake.state.row.payload);
    extPayload2.plans.push({ id: 'planext1', kind: 'goal', name: 'Ahorro conector', amount: 500000, currency: 'COP', contributions: [] });
    fake.state.row.payload = extPayload2;
    fake.state.row.version += 1;

    const addFromApp = await fetch(base + '/api/transactions', {
      method: 'POST', headers: { ...H, Cookie: cookie },
      body: JSON.stringify({ amount: 12000, description: 'Taxi desde app' }),
    });
    assert.equal(addFromApp.status, 201);

    const finalState = await (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json();
    assert.deepEqual(finalState.transactions.map((t) => t.description).sort(), ['Café desde conector', 'Taxi desde app']);
    assert.equal(finalState.accounts.find((a) => a.id === 'efectivo').balance, -30000);
    assert.equal(finalState.plans.length, 1);
    assert.equal(finalState.plans[0].name, 'Ahorro conector');
  } finally {
    child.kill();
    await closed;
    await supa.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('después de cerrar sesión se puede volver a entrar de inmediato', async () => {
  const fake = createFakeSupabase();
  const session = createSupabaseSession({ url: fake.state.origin, anonKey: fake.anonKey, ownerId: fake.ownerId, secure: false, httpError, request: fake.request });
  const first = await session.login(fake.email, fake.password);
  await session.logout(cookieHeader(first));
  const again = await session.login(fake.email, fake.password);
  assert.equal(await session.authenticate(cookieHeader(again)), null);
});

test('el script de migración copia un respaldo a Supabase, lo verifica y no sobrescribe sin --reemplazar', { timeout: 30000 }, async () => {
  const { writeFile } = await import('node:fs/promises');
  const fake = createFakeSupabase();
  const supa = await fake.listen();
  const root = await mkdtemp(join(tmpdir(), 'finanzas-migrar-'));
  const run = (...extra) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/migrar-a-supabase.mjs', '--desde', join(root, 'db.json'), ...extra], {
      env: { ...process.env, SUPABASE_URL: supa.url, SUPABASE_SERVICE_KEY: fake.serviceKey, SUPABASE_ANON_KEY: fake.anonKey, SUPABASE_OWNER_ID: fake.ownerId } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    child.on('close', (code) => resolve({ code, out }));
  });
  try {
    const data = { settings: { baseCurrency: 'COP', token: 'token-de-prueba' }, accounts: [], transfers: [], transactions: [{ id: 'a', amount: 1.5, tags: [] }],
      budgets: {}, plans: [], recurring: [], lists: [], rates: null };
    await writeFile(join(root, 'db.json'), JSON.stringify(data));
    const first = await run();
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, /Migración completa .* 1 movimientos/);
    assert.deepEqual(fake.state.row.payload, data);
    const second = await run();
    assert.equal(second.code, 1);
    assert.match(second.out, /ya tiene datos/);
    assert.equal((await run('--reemplazar')).code, 0);
    assert.equal(fake.state.row.version, 2);
  } finally {
    await supa.close();
    await rm(root, { recursive: true, force: true });
  }
});
