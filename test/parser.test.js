import assert from 'node:assert/strict';
import { parseText } from '../lib/parser.js';

const today = new Date(2026, 10, 11); // miércoles 11 de noviembre de 2026
const p = (t, o = {}) => parseText(t, { today, ...o });
const pick = (items) => items.map((i) => [i.type, i.amount, i.currency, i.description, i.category, i.date, i.tags.join(' ')]);
let n = 0;
function eq(text, expected, opts) {
  const got = pick(p(text, opts));
  try { assert.deepEqual(got, expected); n++; } catch (e) { console.error('FALLÓ:', text, '\n  obtenido:', JSON.stringify(got), '\n  esperado:', JSON.stringify(expected)); process.exitCode = 1; }
}

eq('ayer gasté 20 mil en almuerzo y 15 mil en taxi', [
  ['expense', 20000, null, 'Almuerzo', 'Comida', '2026-11-10', ''],
  ['expense', 15000, null, 'Taxi', 'Transporte', '2026-11-10', ''],
]);
eq('Pagué el arriendo 1.200.000', [['expense', 1200000, null, 'Arriendo', 'Vivienda', '2026-11-11', '']]);
eq('me pagaron el salario 4.5 millones el 30 de octubre', [['income', 4500000, null, 'Salario', 'Salario', '2026-10-30', '']]);
eq('treinta y cinco mil en gasolina', [['expense', 35000, null, 'Gasolina', 'Transporte', '2026-11-11', '']]);
eq('20 usd en netflix #suscripcion', [['expense', 20, 'USD', 'Netflix', 'Entretenimiento', '2026-11-11', 'suscripcion']]);
eq('compré pan y leche por 8000', [['expense', 8000, null, 'Pan y leche', 'Mercado', '2026-11-11', '']]);
eq('2 cervezas por 15 mil', [['expense', 15000, null, '2 cervezas', 'Entretenimiento', '2026-11-11', '']]);
eq('gasté 20 mil en almuerzo 15 mil en taxi', [
  ['expense', 20000, null, 'Almuerzo', 'Comida', '2026-11-11', ''],
  ['expense', 15000, null, 'Taxi', 'Transporte', '2026-11-11', ''],
]);
eq('el lunes cine 32.000, uber 12,500 y farmacia $45.900', [
  ['expense', 32000, null, 'Cine', 'Entretenimiento', '2026-11-09', ''],
  ['expense', 12500, null, 'Uber', 'Transporte', '2026-11-09', ''],
  ['expense', 45900, null, 'Farmacia', 'Salud', '2026-11-09', ''],
]);
eq('05/11 mercado 180k', [['expense', 180000, null, 'Mercado', 'Mercado', '2026-11-05', '']]);
eq('Bancolombia: Compraste $45.900 en RAPPI con tu T.Deb *1234 el 10/11/2026 a las 13:20.', [
  ['expense', 45900, null, 'RAPPI', 'Comida', '2026-11-10', ''],
], { bank: true });
eq('Nequi: Recibiste $50.000 de JUAN PEREZ en tu cuenta', [['income', 50000, null, 'JUAN PEREZ', 'Otros ingresos', '2026-11-11', '']], { bank: true });
eq('Tu código de verificación es 482913', [], { bank: true });
eq('hola cómo estás', []);

const accs = [{ id: 'efectivo', name: 'Efectivo' }, { id: 'nequi', name: 'Nequi' }, { id: 'bancolombia', name: 'Bancolombia' }];
const withAcc = p('almuerzo 20 mil con Nequi y me pagaron 100 mil en Bancolombia', { accounts: accs });
assert.deepEqual(withAcc.map((i) => [i.type, i.amount, i.description, i.accountId]), [
  ['expense', 20000, 'Almuerzo', 'nequi'],
  ['income', 100000, 'Otros ingresos', 'bancolombia'],
]);
n++;

const trParsed = p('pasé 50 mil de Bancolombia a Nequi', { accounts: accs });
assert.deepEqual(trParsed.map((i) => [i.type, i.amount, i.fromAccountId, i.toAccountId]), [
  ['transfer', 50000, 'bancolombia', 'nequi'],
]);
n++;

const cards = [
  { id: 'ahorros', name: 'Ahorros', type: 'banco' },
  { id: 'visa', name: 'Visa', issuer: 'Bancolombia', type: 'credito', last4: '1234' },
  { id: 'master', name: 'Master', issuer: 'Davivienda', type: 'credito', last4: '9876' },
];
const bank = (text, accounts = cards) => p(text, { bank: true, accounts })
  .map((i) => [i.type, i.amount, i.creditAction || '', i.accountId ?? i.toAccountId ?? '', i.description]);
assert.deepEqual(bank('Bancolombia: Compraste $45.900 en RAPPI con tu T.Cred *1234 el 10/11/2026'),
  [['expense', 45900, 'purchase', 'visa', 'RAPPI']]);
assert.deepEqual(bank('Davivienda: Compra aprobada con Tarjeta de Crédito terminada en 9876 por $120.000 en EXITO'),
  [['expense', 120000, 'purchase', 'master', 'EXITO']]);
// Sin dígitos conocidos se reconoce por el banco emisor, o por ser la única tarjeta
assert.deepEqual(bank('Davivienda: Compraste $8.000 en D1 con tu T.Cred *0000').map((i) => i[3]), ['master']);
assert.deepEqual(bank('Compraste $8.000 en D1 con tu T.Cred *0000', cards.slice(0, 2)).map((i) => i[3]), ['visa']);
assert.deepEqual(bank('Compraste $8.000 en D1 con tu T.Cred *0000').map((i) => i[3]), ['']);
// Una compra con débito no toca la tarjeta
assert.deepEqual(bank('Bancolombia: Compraste $45.900 en RAPPI con tu T.Deb *5555').map((i) => i[2]), ['']);
const paid = p('Bancolombia: Pagaste $200.000 a tu T.Cred *1234 desde Ahorros', { bank: true, accounts: cards });
assert.deepEqual(paid.map((i) => [i.type, i.creditAction, i.fromAccountId, i.toAccountId]), [['transfer', 'payment', 'ahorros', 'visa']]);
n += 7;
const deferred = p('compré una nevera por 600 mil con la tarjeta de crédito Visa a 6 cuotas', { accounts: cards });
assert.deepEqual(deferred.map((it) => [it.amount, it.installments, it.accountId]), [[600000, 6, 'visa']]);
const foreignCard = [{ id: 'viajes', name: 'Visa viajes', type: 'credito', currency: 'USD' }];
for (const phrase of ['compré con mi tarjeta Visa viajes audífonos por 40 a 2 cuotas', '40 en audífonos en mi Visa viajes a 2 cuotas']) {
  const [item] = p(phrase, { accounts: foreignCard });
  assert.deepEqual([item.description, item.amount, item.accountId, item.creditAction, item.currency, item.installments],
    ['Audífonos', 40, 'viajes', 'purchase', 'USD', 2]);
}
n += 3;

console.log(process.exitCode ? 'Hay pruebas fallidas' : `OK: ${n} casos del parser`);
