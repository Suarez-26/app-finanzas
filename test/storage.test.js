import assert from 'node:assert/strict';
import test from 'node:test';
import { realtimeStore } from '../lib/storage.js';

test('Firebase conserva estructuras JSON y rechaza escrituras con una versión anterior', async () => {
  let current = null;
  let version = 'null_etag';
  const request = async (_, options) => {
    assert.equal(options.headers.Authorization, 'Bearer prueba');
    assert.equal(options.headers['X-Firebase-ETag'], 'true');
    if (options.method === 'PUT') {
      if (options.headers['if-match'] !== version) return new Response(JSON.stringify(current), { status: 412, headers: { etag: version } });
      current = JSON.parse(options.body);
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
  await assert.rejects(second.save({ transactions: ['obsolete'] }), { status: 409 });
  assert.equal(second.needsLoad, true);
  assert.deepEqual(await second.load(), data);
  await second.save({ ...data, budgets: { Comida: 50000 } });
  assert.deepEqual((await first.load()).budgets, { Comida: 50000 });
});
