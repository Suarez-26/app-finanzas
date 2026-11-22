import assert from 'node:assert/strict';
import test from 'node:test';
import { httpError } from '../lib/security.js';
import {
  buildCsvImportPlan,
  csvCell,
  exportCsv,
  parseCsv,
  parseCsvAmount,
  parseCsvDate,
} from '../lib/csv.js';

test('csvCell neutraliza fórmulas, conserva números y entrecomilla \\r', () => {
  assert.equal(csvCell(-40000), '-40000');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('+100'), "'+100");
  assert.equal(csvCell('-cmd'), "'-cmd");
  assert.equal(csvCell('@cmd'), "'@cmd");
  assert.equal(csvCell('\tfoo'), "'\tfoo");
  assert.equal(csvCell('=1+1;2'), `"'=1+1;2"`);
  assert.equal(csvCell('a\rb'), '"a\rb"');
});

test('parseCsv, parseCsvAmount y parseCsvDate procesan separadores y signo tras moneda', () => {
  assert.equal(parseCsvAmount('$ -45.900'), -45900);
  assert.equal(parseCsvAmount('USD -12.50'), -12.5);
  assert.equal(parseCsvAmount('(1.200,50)'), -1200.5);
  assert.equal(parseCsvDate('31/01/2025'), '2025-01-31');
  assert.equal(parseCsvDate('2025-02-10'), '2025-02-10');
  const rows = parseCsv('\uFEFFfecha;monto;desc\r\n2025-01-01;1000;"hola;mundo"');
  assert.deepEqual(rows, [['fecha', 'monto', 'desc'], ['2025-01-01', '1000', 'hola;mundo']]);
});

test('exportCsv + buildCsvImportPlan conservan duplicados tras neutralizar y omiten filas inválidas', async () => {
  const db = {
    accounts: [{ id: 'a1', name: '=Banco', type: 'banco', currency: 'COP' }],
    transactions: [
      {
        id: 'tx1', type: 'expense', amount: 15000, currency: 'COP', amountBase: 15000,
        description: '=SUM(1,2)', category: '+Cat', date: '2025-01-10', tags: ['=tag'],
        source: 'manual', accountId: 'a1', installments: 1,
      },
    ],
  };
  const csv = exportCsv(db);
  const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  const buildTx = async (input) => {
    if (input.currency === 'ZZZ') throw httpError(400, 'Moneda inválida');
    return {
      id: 'new-' + Math.random(),
      type: input.type,
      amount: input.amount,
      currency: input.currency || 'COP',
      description: input.description || 'Otros',
      category: input.category || 'Otros',
      date: input.date || '2025-01-10',
      accountId: input.account === '=Banco' ? 'a1' : null,
    };
  };

  const reimport = await buildCsvImportPlan(csv, db, { buildTx, makeRefund: () => ({}), validDate, httpError });
  assert.deepEqual({ pending: reimport.pending, skipped: reimport.skipped, duplicates: reimport.duplicates }, {
    pending: 0, skipped: 0, duplicates: 1,
  });

  const external = 'fecha,descripcion,monto,moneda\n2025-02-01,Compra,"$ -45.900",COP\n2025-02-02,Mala,5000,ZZZ';
  const plan = await buildCsvImportPlan(external, db, { buildTx, makeRefund: () => ({}), validDate, httpError });
  assert.equal(plan.pending, 1);
  assert.equal(plan.skipped, 1);
  assert.equal(plan.additions[0].amount, 45900);
  assert.equal(plan.additions[0].type, 'expense');
});
