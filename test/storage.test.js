import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FIREBASE_MAX_BYTES, FIREBASE_WARN_RATIO, localStore, realtimeStore } from '../lib/storage.js';

test('Firebase conserva estructuras JSON y rechaza escrituras con una versión anterior', async () => {
  let current = null;
  let version = 'null_etag';
  const request = async (_, options) => {
    assert.equal(options.headers.Authorization, 'Bearer prueba');
    assert.equal(options.headers['X-Firebase-ETag'], 'true');
    if (options.method === 'PUT') {
      if (options.headers['if-match'] !== version) return new Response(JSON.stringify(current), { status: 412, headers: { etag: version } });
      current = JSON.parse(options.body);
      assert.equal(current.schema, 1);
      assert.equal(typeof current.payload, 'string');
      version = version === 'null_etag' ? '"1"' : '"2"';
    }
    return new Response(JSON.stringify(current), { headers: { etag: version } });
  };
  const makeStore = () => realtimeStore('https://example.firebaseio.com/finanzas/v1.json', async () => 'prueba', request);
  const first = makeStore();
  const second = makeStore();
  assert.equal(await first.load(), null);
  assert.equal(await second.load(), null);
  const data = { settings: {}, transactions: [], rates: null, lists: [{ name: 'Comida / viaje', expenses: [] }] };
  await first.save(data);
  assert.equal(first.stats().backend, 'firebase');
  assert.equal(first.stats().limitBytes, FIREBASE_MAX_BYTES);
  assert.ok(first.stats().bytes > 0);
  assert.equal(first.stats().nearLimit, false);
  await assert.rejects(second.save({ transactions: ['obsolete'] }), { status: 409, etagConflict: true });
  assert.equal(second.needsLoad, true);
  assert.deepEqual(await second.load(), data);
  await second.save({ ...data, budgets: { Comida: 50000 } });
  assert.deepEqual((await first.load()).budgets, { Comida: 50000 });
});

test('localStore y realtimeStore calculan stats(), nearLimit y throttling de alertas', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'finanzas-store-'));
  try {
    const local = localStore(join(dir, 'db.json'));
    assert.deepEqual(local.stats(), { backend: 'local', bytes: 0, limitBytes: null, ratio: 0, nearLimit: false });
    assert.equal(await local.load(), null);
    await local.save({ ok: true });
    assert.ok(local.stats().bytes > 0);
    assert.equal(local.stats().limitBytes, null);
    assert.equal(local.stats().nearLimit, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  let version = '"0"';
  let current = { schema: 1, payload: '{}' };
  const warnings = [];
  const request = async (_, options) => {
    if (options.method === 'PUT') {
      current = JSON.parse(options.body);
      version = '"' + (Number(version.replace(/"/g, '')) + 1) + '"';
    }
    return new Response(JSON.stringify(current), { headers: { etag: version } });
  };
  const rt = realtimeStore('https://example.firebaseio.com/finanzas/v1.json', async () => 'tok', request, {
    warn: (msg) => warnings.push(msg),
    warnIntervalMs: 60_000,
    maxBytes: 1000,
  });
  await rt.load();
  const largeEnough = { text: 'a'.repeat(Math.ceil(1000 * FIREBASE_WARN_RATIO) + 20) };
  await rt.save(largeEnough);
  assert.equal(warnings.length, 1);
  assert.equal(rt.stats().nearLimit, true);
  assert.ok(rt.stats().ratio >= FIREBASE_WARN_RATIO);

  // Segundo guardado inmediato dentro de warnIntervalMs no repite el warning (throttling)
  await rt.save({ text: 'b'.repeat(Math.ceil(1000 * FIREBASE_WARN_RATIO) + 30) });
  assert.equal(warnings.length, 1);

  await assert.rejects(rt.save({ text: 'c'.repeat(1100) }), { status: 413 });
});
