import assert from 'node:assert/strict';
import test from 'node:test';
import { httpError } from '../lib/security.js';
import { FALLBACK_RATES, convertSync, createRatesService, formatMoney, isRatesFresh } from '../lib/rates.js';

test('isRatesFresh, convertSync y formatMoney', () => {
  assert.equal(isRatesFresh(null), false);
  assert.equal(isRatesFresh({ live: false, fetchedAt: Date.now() }), false);
  assert.equal(isRatesFresh({ live: true, fetchedAt: Date.now() - 1000 }), true);
  assert.equal(isRatesFresh({ live: true, fetchedAt: Date.now() - 13 * 3600e3 }), false);

  assert.equal(convertSync(10, 'USD', 'COP'), 40000);
  assert.equal(convertSync(10, 'USD', 'USD'), 10);
  assert.match(formatMoney(15000, 'COP'), /15\.000/);
  assert.match(formatMoney(15.5, 'USD'), /15,50|15\.50/);
});

test('createRatesService deduplica fetches concurrentes, respalda offline y rechaza monedas desconocidas', async () => {
  let storedRates = null;
  let fetchCalls = 0;
  let opCalls = 0;
  const service = createRatesService({
    getRatesState: () => storedRates,
    setRatesState: (next) => { storedRates = next; },
    runOperation: async (fn) => { opCalls++; return fn(); },
    httpError,
    fetchImpl: async () => {
      fetchCalls++;
      return Response.json({ result: 'success', rates: { USD: 1, COP: 4200, EUR: 0.9 } });
    },
  });

  const [r1, r2] = await Promise.all([service.ensureRates(), service.ensureRates()]);
  assert.equal(fetchCalls, 1);
  assert.equal(r1.live, true);
  assert.equal(r2.rates.COP, 4200);
  assert.equal(opCalls, 2);

  // Con caché fresca no vuelve a hacer fetch ni operation
  await service.ensureRates();
  assert.equal(fetchCalls, 1);
  assert.equal(await service.convert(2, 'USD', 'COP'), 8400);
  await assert.rejects(service.convert(10, 'USD', 'ZZZ'), { status: 400 });

  // Si fetch falla sin caché previa usa FALLBACK_RATES y cancela cuerpo en !ok
  let cancelled = false;
  let emptyRates = null;
  const offline = createRatesService({
    getRatesState: () => emptyRates,
    setRatesState: (next) => { emptyRates = next; },
    runOperation: async (fn) => fn(),
    httpError,
    fetchImpl: async () => ({
      ok: false,
      status: 503,
      body: { cancel: async () => { cancelled = true; } },
    }),
  });
  const res = await offline.ensureRates();
  assert.equal(cancelled, true);
  assert.equal(res.live, false);
  assert.deepEqual(res.rates, FALLBACK_RATES);
});
