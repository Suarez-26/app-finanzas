import assert from 'node:assert/strict';
import test from 'node:test';
import { askAI, localAnswer } from '../lib/ai.js';

const fmt = (n, cur = 'COP') => `${cur} ${Math.round(n)}`;

test('localAnswer escapa nombres de cuenta especiales y evita colisiones con constructor', async () => {
  const db = {
    settings: {
      baseCurrency: 'COP',
      defaultAccountId: 'a1',
      customCategories: { expense: ['constructor', 'Cafetería (especial)'] },
    },
    accounts: [
      { id: 'a1', name: 'Cuenta (', type: 'banco', currency: 'COP', balance: 150000 },
    ],
    transfers: [],
    transactions: [
      { id: 't1', type: 'expense', amount: 25000, currency: 'COP', amountBase: 25000, category: 'constructor', description: 'Prueba', date: '2026-11-10', tags: [] },
      { id: 't2', type: 'expense', amount: 15000, currency: 'COP', amountBase: 15000, category: 'Cafetería (especial)', description: 'Café', date: '2026-11-10', tags: [] },
    ],
    budgets: { constructor: 50000 },
    plans: [],
    recurring: [],
    lists: [],
  };
  const today = new Date(2026, 10, 11);

  const accRes = localAnswer('¿Cuánto tengo en Cuenta (?', db, fmt, today);
  assert.match(accRes, /Cuenta \(: COP 150000/);

  const topRes = localAnswer('¿En qué categoría gasto más?', db, fmt, today);
  assert.match(topRes, /constructor: COP 25000 \(63%\)/);
  assert.doesNotMatch(topRes, /NaN|function/);

  const budgetRes = localAnswer('¿Cómo va mi presupuesto?', db, fmt, today);
  assert.match(budgetRes, /constructor: COP 25000 de COP 50000 \(50%\)/);

  const catRes = localAnswer('¿Cuánto gasté en constructor?', db, fmt, today);
  assert.match(catRes, /En constructor gastaste COP 25000/);

  const specialCatRes = localAnswer('¿Cuánto gasté en Cafetería (especial)?', db, fmt, today);
  assert.match(specialCatRes, /En Cafetería \(especial\) gastaste COP 15000/);

  const viaAsk = await askAI('¿En qué categoría gasto más?', db, fmt, today);
  assert.match(viaAsk.answer, /constructor: COP 25000/);
});

test('localAnswer evita NaN% cuando total es cero y guía hacia Plan y Más', () => {
  const emptyDb = {
    settings: { baseCurrency: 'COP', defaultAccountId: 'a1' },
    accounts: [],
    transfers: [],
    transactions: [
      { id: 'p1', type: 'expense', amount: 20000, currency: 'COP', amountBase: 20000, category: 'Comida', description: 'Almuerzo', date: '2026-11-10', tags: [] },
      { id: 'r1', type: 'expense', refundOf: 'p1', amount: -20000, currency: 'COP', amountBase: -20000, category: 'Comida', description: 'Devolución', date: '2026-11-10', tags: [] },
    ],
    budgets: {},
    plans: [],
    recurring: [],
    lists: [],
  };
  const today = new Date(2026, 10, 11);

  const catSummary = localAnswer('¿En qué categoría gasto más?', emptyDb, fmt, today);
  assert.match(catSummary, /\(0%\)/);
  assert.doesNotMatch(catSummary, /NaN%/);

  assert.match(localAnswer('¿Cómo va mi presupuesto?', emptyDb, fmt, today), /Plan/);
  assert.match(localAnswer('¿Qué recurrentes tengo?', emptyDb, fmt, today), /Plan/);
  assert.match(localAnswer('¿Qué listas compartidas tengo?', emptyDb, fmt, today), /Más → Listas/);
  assert.match(localAnswer('ayuda', emptyDb, fmt, today), /Plan/);
});
