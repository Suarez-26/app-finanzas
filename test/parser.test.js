import assert from 'node:assert/strict';
import test from 'node:test';
import { parseText } from '../lib/parser.js';

const today = new Date(2026, 10, 11); // miércoles 11 de noviembre de 2026
const p = (t, o = {}) => parseText(t, { today, ...o });
const pick = (items) => items.map((i) => [i.type, i.amount, i.currency, i.description, i.category, i.date, i.tags.join(' ')]);

test('parsea gastos, ingresos, palabras numéricas, monedas y segmentos múltiples', () => {
  const cases = [
    ['ayer gasté 20 mil en almuerzo y 15 mil en taxi', [
      ['expense', 20000, null, 'Almuerzo', 'Comida', '2026-11-10', ''],
      ['expense', 15000, null, 'Taxi', 'Transporte', '2026-11-10', ''],
    ]],
    ['Pagué el arriendo 1.200.000', [['expense', 1200000, null, 'Arriendo', 'Vivienda', '2026-11-11', '']]],
    ['me pagaron el salario 4.5 millones el 30 de octubre', [['income', 4500000, null, 'Salario', 'Salario', '2026-10-30', '']]],
    ['treinta y cinco mil en gasolina', [['expense', 35000, null, 'Gasolina', 'Transporte', '2026-11-11', '']]],
    ['20 usd en netflix #suscripcion', [['expense', 20, 'USD', 'Netflix', 'Entretenimiento', '2026-11-11', 'suscripcion']]],
    ['compré pan y leche por 8000', [['expense', 8000, null, 'Pan y leche', 'Mercado', '2026-11-11', '']]],
    ['2 cervezas por 15 mil', [['expense', 15000, null, '2 cervezas', 'Entretenimiento', '2026-11-11', '']]],
    ['gasté 20 mil en almuerzo 15 mil en taxi', [
      ['expense', 20000, null, 'Almuerzo', 'Comida', '2026-11-11', ''],
      ['expense', 15000, null, 'Taxi', 'Transporte', '2026-11-11', ''],
    ]],
    ['el lunes cine 32.000, uber 12,500 y farmacia $45.900', [
      ['expense', 32000, null, 'Cine', 'Entretenimiento', '2026-11-09', ''],
      ['expense', 12500, null, 'Uber', 'Transporte', '2026-11-09', ''],
      ['expense', 45900, null, 'Farmacia', 'Salud', '2026-11-09', ''],
    ]],
    ['05/11 mercado 180k', [['expense', 180000, null, 'Mercado', 'Mercado', '2026-11-05', '']]],
    ['hola cómo estás', []],
  ];
  for (const [text, expected] of cases) {
    assert.deepEqual(pick(p(text)), expected, text);
  }
});

test('notificaciones bancarias de débito, ingreso y descarte de mensajes sin dinero', () => {
  assert.deepEqual(
    pick(p('Bancolombia: Compraste $45.900 en RAPPI con tu T.Deb *1234 el 10/11/2026 a las 13:20.', { bank: true })),
    [['expense', 45900, null, 'RAPPI', 'Comida', '2026-11-10', '']],
  );
  assert.deepEqual(
    pick(p('Nequi: Recibiste $50.000 de JUAN PEREZ en tu cuenta', { bank: true })),
    [['income', 50000, null, 'JUAN PEREZ', 'Otros ingresos', '2026-11-11', '']],
  );
  assert.deepEqual(pick(p('Tu código de verificación es 482913', { bank: true })), []);
});

test('detecta cuentas, transferencias y bolsillos nuevos', () => {
  const accs = [{ id: 'efectivo', name: 'Efectivo' }, { id: 'nequi', name: 'Nequi' }, { id: 'bancolombia', name: 'Bancolombia' }];
  const withAcc = p('almuerzo 20 mil con Nequi y me pagaron 100 mil en Bancolombia', { accounts: accs });
  assert.deepEqual(withAcc.map((i) => [i.type, i.amount, i.description, i.accountId]), [
    ['expense', 20000, 'Almuerzo', 'nequi'],
    ['income', 100000, 'Otros ingresos', 'bancolombia'],
  ]);
  const trParsed = p('pasé 50 mil de Bancolombia a Nequi', { accounts: accs });
  assert.deepEqual(trParsed.map((i) => [i.type, i.amount, i.fromAccountId, i.toAccountId]), [
    ['transfer', 50000, 'bancolombia', 'nequi'],
  ]);
});

test('tarjetas de crédito: compras en cuotas, notificaciones por dígitos/emisor y abonos', () => {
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
  assert.deepEqual(bank('Davivienda: Compraste $8.000 en D1 con tu T.Cred *0000').map((i) => i[3]), ['master']);
  assert.deepEqual(bank('Compraste $8.000 en D1 con tu T.Cred *0000', cards.slice(0, 2)).map((i) => i[3]), ['visa']);
  assert.deepEqual(bank('Compraste $8.000 en D1 con tu T.Cred *0000').map((i) => i[3]), ['']);
  assert.deepEqual(bank('Bancolombia: Compraste $45.900 en RAPPI con tu T.Deb *5555').map((i) => i[2]), ['']);

  const paid = p('Bancolombia: Pagaste $200.000 a tu T.Cred *1234 desde Ahorros', { bank: true, accounts: cards });
  assert.deepEqual(paid.map((i) => [i.type, i.creditAction, i.fromAccountId, i.toAccountId]), [['transfer', 'payment', 'ahorros', 'visa']]);

  const deferred = p('compré una nevera por 600 mil con la tarjeta de crédito Visa a 6 cuotas', { accounts: cards });
  assert.deepEqual(deferred.map((it) => [it.amount, it.installments, it.accountId]), [[600000, 6, 'visa']]);

  const foreignCard = [{ id: 'viajes', name: 'Visa viajes', type: 'credito', currency: 'USD' }];
  for (const phrase of ['compré con mi tarjeta Visa viajes audífonos por 40 a 2 cuotas', '40 en audífonos en mi Visa viajes a 2 cuotas']) {
    const [item] = p(phrase, { accounts: foreignCard });
    assert.deepEqual([item.description, item.amount, item.accountId, item.creditAction, item.currency, item.installments],
      ['Audífonos', 40, 'viajes', 'purchase', 'USD', 2]);
  }
});

test('rechaza fechas inexistentes sin rollover de calendario y mitiga ReDoS', () => {
  for (const invalid of ['31/02 almuerzo 20 mil', '31/02/2026 almuerzo 20 mil', '2026-02-31 almuerzo 20 mil', '31 de febrero almuerzo 20 mil']) {
    const [item] = p(invalid);
    assert.equal(item.date, '2026-11-11', invalid);
  }
  const febToday = new Date(2026, 1, 15);
  assert.equal(parseText('el día 31 almuerzo 20 mil', { today: febToday })[0].date, '2026-01-31');
  assert.equal(parseText('el día 32 almuerzo 20 mil', { today: febToday })[0].date, '2026-02-15');

  const cards = [{ id: 'visa', name: 'Visa', issuer: 'Bancolombia', type: 'credito', last4: '1234' }];
  const t0 = performance.now();
  const starRes = p('*'.repeat(50000) + ' almuerzo 20 mil');
  assert.equal(starRes[0].amount, 20000);
  const payRes = p('pago '.repeat(5000) + '$100 en tienda', { bank: true, accounts: cards });
  assert.equal(payRes[0].amount, 100);
  assert.equal(payRes[0].type, 'expense');
  assert.ok(performance.now() - t0 < 1000, 'El parser tardó demasiado ante entrada repetitiva');
});

test('notificaciones detectan cuenta o tarjeta por título y paquete Android sin ensuciar la descripción', () => {
  const accounts = [
    { id: 'efectivo', name: 'Efectivo', type: 'efectivo', currency: 'COP' },
    { id: 'nequi', name: 'Nequi', type: 'banco', currency: 'COP' },
    { id: 'davi', name: 'Daviplata', type: 'banco', currency: 'COP' },
    { id: 'visa', name: 'Visa', issuer: 'Bancolombia', type: 'credito', last4: '1234', currency: 'COP' },
    { id: 'mc', name: 'Mastercard', issuer: 'Davivienda', type: 'credito', last4: '9988', currency: 'COP' },
    { id: 'nu', name: 'Moradita', issuer: 'Nu', type: 'credito', last4: '7744', currency: 'COP' },
  ];

  const nequiExpense = parseText('Pagaste $24.500 en Farmatodo. Tu saldo disponible es $180.000.', {
    today, bank: true, title: 'Nequi', packageName: 'com.nequi.MobileApp', accounts,
  });
  assert.deepEqual([nequiExpense[0].type, nequiExpense[0].amount, nequiExpense[0].accountId, nequiExpense[0].description],
    ['expense', 24500, 'nequi', 'Farmatodo']);

  const pkgOnly = parseText('Pagaste $15.000 en Cafetería Central.', {
    today, bank: true, title: '', packageName: 'com.davivienda.daviplataapp', accounts,
  });
  assert.equal(pkgOnly[0].accountId, 'davi');

  const cardByIssuerTitle = parseText('Compraste $48.900 en D1 con tu T.Cred', {
    today, bank: true, title: 'Davivienda', packageName: 'com.davivienda.daviviendaapp', accounts,
  });
  assert.deepEqual([cardByIssuerTitle[0].creditAction, cardByIssuerTitle[0].accountId, cardByIssuerTitle[0].description],
    ['purchase', 'mc', 'D1']);

  const cardByPkgWithoutMarker = parseText('Compra aprobada por $62.000 en Crepes & Waffles.', {
    today, bank: true, title: 'Nu', packageName: 'com.nu.production', accounts,
  });
  assert.deepEqual([cardByPkgWithoutMarker[0].creditAction, cardByPkgWithoutMarker[0].accountId, cardByPkgWithoutMarker[0].description],
    ['purchase', 'nu', 'Crepes & Waffles']);

  assert.deepEqual(parseText('Tu saldo disponible es $180.000.', { today, bank: true, title: 'Nequi', accounts }), []);
});
