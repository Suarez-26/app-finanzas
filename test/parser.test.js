import assert from 'node:assert/strict';
import test from 'node:test';
import { parseText, hasMoneyAmount } from '../lib/parser.js';
import { applyNotificationAccountFallback, createIngestDedupCache, matchRecurringPayment } from '../lib/ingest-notifications.js';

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
  assert.deepEqual(bank('Davivienda: Compraste $8.000 en D1 con tu T.Cred *0000').map((i) => i[3]), ['']);
  assert.deepEqual(bank('Compraste $8.000 en D1 con tu T.Cred *0000', cards.slice(0, 2)).map((i) => i[3]), ['']);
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

  const miBancolombiaPkg = parseText('Pagaste $30.000 en D1 con tu T.Cred', {
    today, bank: true, title: '', packageName: 'com.bancolombia.apppersonas', accounts,
  });
  assert.equal(miBancolombiaPkg[0].accountId, 'visa');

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

test('la app del banco no lleva a la tarjeta los ingresos, transferencias, retiros ni pagos de facturas', () => {
  // La persona tiene una cuenta de ahorros con otro nombre y una tarjeta emitida por Bancolombia
  const accounts = [
    { id: 'efectivo', name: 'Efectivo', type: 'efectivo', currency: 'COP' },
    { id: 'ahorros', name: 'Ahorros', type: 'banco', currency: 'COP' },
    { id: 'visa', name: 'Visa', issuer: 'Bancolombia', type: 'credito', currency: 'COP' },
  ];
  const opts = { today, bank: true, title: 'Bancolombia', packageName: 'com.bancolombia.aplicacionmovil', accounts };
  const read = (text) => {
    const [item] = applyNotificationAccountFallback(parseText(text, opts), { title: opts.title, app: opts.packageName, accounts });
    return [item.type, item.amount, item.creditAction || '', item.accountId || ''];
  };
  assert.deepEqual(read('Transferiste $100.000 a la cuenta de Juan Perez'), ['expense', 100000, '', '']);
  assert.deepEqual(read('Retiraste $200.000 en cajero'), ['expense', 200000, '', '']);
  assert.deepEqual(read('Pagaste $85.000 de factura EPM desde tu cuenta de ahorros'), ['expense', 85000, '', 'ahorros']);
  assert.deepEqual(read('Recibiste $1.200.000 de NOMINA EMPRESA'), ['income', 1200000, '', '']);
  // Una compra explícita sí se deduce como compra con la tarjeta de ese banco
  assert.deepEqual(read('Compraste $50.000 en EXITO'), ['expense', 50000, 'purchase', 'visa']);
});

test('los avisos sin cifra no cuentan como movimientos de dinero', () => {
  assert.equal(hasMoneyAmount('Tu clave dinámica para validar la operación es 492817. No la compartas.'), false);
  assert.equal(hasMoneyAmount('Hola, ¿nos vemos a las 7?'), false);
  for (const text of ['Pagaste $24.500 en Farmatodo', 'Compra por COP 45.900', 'Recibiste 1.200.000', 'almuerzo 20 mil']) {
    assert.equal(hasMoneyAmount(text), true, text);
  }
});

test('la deduplicación separa el mismo pago avisado dos veces de dos compras iguales', () => {
  const cache = createIngestDedupCache({ ttlMs: 120_000 });
  const item = { type: 'expense', amount: 5000, currency: 'COP', accountId: 'nequi', description: 'Juan Valdez' };
  const nequi = 'com.nequi.mobileapp';
  cache.remember([item], { notificationId: '0|com.nequi.mobileapp|7|null|10123|1000', app: nequi });
  // Otra notificación de la misma app: es una segunda compra real
  assert.equal(cache.filterDuplicates([item], { notificationId: '0|com.nequi.mobileapp|8|null|10123|2000', app: nequi }).fresh.length, 1);
  // Actualización del mismo aviso (misma clave de Android, otra hora de publicación)
  assert.equal(cache.filterDuplicates([item], { notificationId: '0|com.nequi.mobileapp|7|null|10123|3000', app: nequi }).fresh.length, 0);
  // El SMS del mismo pago llega desde otra app
  assert.equal(cache.filterDuplicates([item], { notificationId: 'sms-1', app: 'com.google.android.apps.messaging' }).fresh.length, 0);
});

test('un aviso bancario se vincula solo con un recurrente pendiente e inequívoco', () => {
  const rules = [
    { id: 'arriendo', active: true, type: 'expense', description: 'Arriendo', amount: 1200000, currency: 'COP', nextDate: '2026-11-05' },
    { id: 'luz', active: true, type: 'expense', description: 'Recibo de luz', amount: 90000, currency: 'COP', nextDate: '2026-11-10' },
    { id: 'netflix', active: true, type: 'expense', description: 'Netflix', amount: 45900, currency: 'COP', nextDate: '2026-11-20' },
    { id: 'gym', active: false, type: 'expense', description: 'Gimnasio', amount: 120000, currency: 'COP', nextDate: '2026-11-01' },
    { id: 'sueldo', active: true, type: 'income', description: 'Sueldo', amount: 3000000, currency: 'COP', nextDate: '2026-11-11' },
  ];
  const match = (item, text = '') => matchRecurringPayment({ type: 'expense', currency: 'COP', ...item }, { text, recurring: rules, today: '2026-11-11' })?.id || null;
  // Ni el monto ni un nombre generado por la IA sustituyen lo que realmente decía el aviso.
  assert.equal(match({ amount: 1200000, description: 'Arriendo' }, 'Pagaste $1.200.000 a INMOBILIARIA ACME'), null);
  // Lo nombra y el monto varía (factura de servicios)
  assert.equal(match({ amount: 84500, description: 'EPM' }, 'Pago de tu recibo de luz por $84.500'), 'luz');
  // Sin nombrarlo, un monto distinto no basta
  assert.equal(match({ amount: 84500, description: 'EPM' }, 'Pagaste $84.500 a EPM'), null);
  // Todavía no llega la fecha programada, igual que al marcarlo a mano
  assert.equal(match({ amount: 45900, description: 'Netflix' }, 'Compra en NETFLIX por $45.900'), null);
  // Un recurrente en pausa no se marca
  assert.equal(match({ amount: 120000, description: 'Gimnasio' }, 'Pagaste $120.000 a Gimnasio'), null);
  // El tipo debe coincidir: un ingreso solo paga un recurrente de ingreso
  assert.equal(match({ type: 'income', amount: 3000000, description: 'Nomina' }, 'Recibiste tu sueldo por $3.000.000'), 'sueldo');
  assert.equal(match({ amount: 3000000, description: 'Tienda' }, 'Compraste $3.000.000'), null);
  // Dos recurrentes con el mismo monto: no se adivina
  const twins = [...rules, { id: 'colegio', active: true, type: 'expense', description: 'Colegio', amount: 1200000, currency: 'COP', nextDate: '2026-11-08' }];
  assert.equal(matchRecurringPayment({ type: 'expense', currency: 'COP', amount: 1200000, description: 'Pago' }, { text: 'Pagaste $1.200.000', recurring: twins, today: '2026-11-11' }), null);
});

test('las compras con tarjeta en el formato de Bancolombia se leen con su monto, comercio y tarjeta', () => {
  const accounts = [
    { id: 'banco', name: 'Bancolombia', type: 'banco', currency: 'COP' },
    { id: 'visa', name: 'Tarjeta de crédito', issuer: 'Bancolombia', last4: '1234', type: 'credito', currency: 'COP' },
  ];
  const opts = { today, bank: true, title: 'Bancolombia', packageName: 'com.bancolombia.aplicacionmovil', accounts };
  const read = (text) => parseText(text, opts).map((i) => [i.amount, i.creditAction, i.accountId, i.description]);
  // «COP» pegado al monto y con centavos
  assert.deepEqual(read('Bancolombia: Compraste COP45.900,00 en RAPPI COLOMBIA*DL con tu T.Cred *1234, el 27/11/2026 a las 12:01.'),
    [[45900, 'purchase', 'visa', 'RAPPI COLOMBIA*DL']]);
  // El teléfono de atención al final no es el monto
  assert.deepEqual(read('Bancolombia: Compraste COP45.900,00 en RAPPI con tu T.Cred *1234. Inquietudes al 6045109095'),
    [[45900, 'purchase', 'visa', 'RAPPI']]);
  // Sin ningún monto reconocible, un teléfono solo no se convierte en un gasto
  assert.deepEqual(read('Bancolombia: Compraste en RAPPI con tu T.Cred. Inquietudes al 6045109095'), []);
});
