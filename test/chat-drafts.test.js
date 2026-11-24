import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatDraftStore } from '../lib/chat-drafts.js';

test('el estado del chat detecta un borrador vencido antes de intentar confirmarlo', () => {
  const store = createChatDraftStore({ ttlMs: 0 });
  const { id } = store.store({ action: 'expense' });
  assert.equal(store.has(id), false);
  assert.throws(() => store.beginConfirm(id), { status: 404 });
});

const snapshot = {
  settings: { baseCurrency: 'COP', defaultAccountId: 'efectivo' },
  accounts: [{ id: 'efectivo', name: 'Efectivo', type: 'efectivo' }],
  budgets: {},
};
const deps = {
  categories: { expense: ['Comida', 'Transporte', 'constructor'], income: ['Salario'] },
  categorize: () => 'Otros',
  resolveAccount: (_row, accounts, defaultId) => accounts.find((a) => a.id === defaultId) || null,
  validDate: (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s),
  isoDate: (d) => d.toISOString().slice(0, 10),
  maxMoney: Number.MAX_SAFE_INTEGER / 100,
};

test('createChatDraftStore valida propuestas, maneja confirm/discard/clear y evicta LRU inactivo', () => {
  const store = createChatDraftStore({ ttlMs: 60_000, maxEntries: 3 });
  const today = new Date('2026-11-11T12:00:00Z');

  // Rechaza propuesta inválida
  assert.equal(store.stage({ action: 'expense', items: [{ description: 'Café', amount: -5 }] }, snapshot, today, deps), null);

  const d1 = store.stage({ action: 'expense', items: [{ description: 'Café 1', amount: 5000 }] }, snapshot, today, deps);
  const d2 = store.stage({ action: 'budget', budgets: [{ category: 'constructor', amount: 80000 }] }, snapshot, today, deps);
  const d3 = store.stage({ action: 'recurring', items: [{ description: 'Netflix', amount: 25000, frequency: 'monthly', date: '2026-11-11' }] }, snapshot, today, deps);
  assert.equal(store.size, 3);
  assert.equal(d2.budgets[0].previous, null);

  // Marca d1 en uso y refresca d1 vía beginConfirm -> d1 queda ocupado y LRU más reciente; d2 es el inactivo más antiguo
  const e1 = store.beginConfirm(d1.id);
  assert.equal(e1.busy, true);
  assert.throws(() => store.beginConfirm(d1.id), { status: 409 });
  assert.throws(() => store.discard(d1.id), { status: 409 });

  // Al insertar d4 con maxEntries=3, debe evictar d2 (inactivo más antiguo), conservando d1 (ocupado) y d3
  const d4 = store.stage({ action: 'expense', items: [{ description: 'Café 4', amount: 6000 }] }, snapshot, today, deps);
  assert.ok(d4);
  assert.equal(store.size, 3);
  assert.equal(store.has(d2.id), false);
  assert.equal(store.has(d1.id), true);
  assert.equal(store.has(d3.id), true);

  store.endConfirm(d1.id, true);
  assert.equal(store.has(d1.id), false);
  store.discard(d3.id);
  assert.throws(() => store.discard(d3.id), { status: 404 });

  store.clear();
  assert.equal(store.size, 0);
  assert.throws(() => store.beginConfirm(d4.id), { status: 404 });
});
