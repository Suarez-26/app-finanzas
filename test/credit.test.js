import assert from 'node:assert/strict';
import test from 'node:test';
import { creditStatus } from '../lib/credit.js';

test('cuotas por corte, último peso, cambio de año y abonos exclusivos por tarjeta', () => {
  const card = { id: 'v', currency: 'COP', balance: -100000, credit: { limit: 200000, cutDay: 31, payDay: 7, remindDays: 3 } };
  const txs = [{ id: 'p', accountId: 'v', type: 'expense', amountAccount: 100000, date: '2026-12-31', installments: 3 }];
  const pay = [{ id: 'a', date: '2027-01-07', toAccountId: 'v', toAmount: 10000 },
    { date: '2027-01-31', toAccountId: 'v', toAmount: 23333 }, { date: '2027-02-03', toAccountId: 'otra', toAmount: 20000 }];
  const at = (date) => creditStatus(card, pay, date, txs);
  assert.deepEqual(at('2026-12-30').upcoming.map((st) => st.total), [33333, 33333, 33334]);
  const feb = at('2027-02-07');
  assert.equal(feb.reminder.pending, 33333);
  assert.deepEqual(feb.statement.purchases.map((r) => [r.id, r.number]), [['p', 2]]);
  assert.equal(feb.history[0].pending, 0);
  assert.equal(feb.history[0].payments.length, 2);
  assert.equal(feb.statement.payments.length, 0);
  assert.equal(feb.upcoming[0].cutDate, '2027-02-28');
  assert.equal(feb.upcoming[0].dueDate, '2027-03-07');
  card.credit.payDay = 31;
  const cutoff = at('2027-02-28');
  assert.equal(cutoff.paymentCutDate, '2027-01-31');
  assert.equal(cutoff.reminder.pending, 33333);
});

test('una devolución completa compensa las cuotas futuras y el abono anticipado queda registrado', () => {
  // Saldo coherente con los movimientos: compra 100, devolución 100 y abono 10 dejan 10 a favor
  const card = { id: 'v', currency: 'USD', balance: 10, credit: { limit: 500, cutDay: 15, payDay: 25, remindDays: 3 } };
  const tx = { accountId: 'v', type: 'expense', date: '2026-01-16', amountAccount: 100, installments: 3 };
  const returned = { ...tx, date: '2026-02-16', installments: 1, amountAccount: -100, refundOf: 'p' };
  const status = creditStatus(card, [{ toAccountId: 'v', toAmount: 10, date: '2026-02-14' }], '2026-02-25', [tx, returned]);
  // La cuota de febrero se facturó, pero la devolución posterior la cubre: no se debe nada y no hay recordatorio
  assert.equal(status.statement.total, 33.33);
  assert.equal(status.statement.pending, 0);
  assert.equal(status.statement.exceedsDebt, 23.33);
  assert.equal(status.reminder, null);
  assert.deepEqual(status.upcoming.map((st) => st.pending), [0, 0]);
  assert.equal(status.statement.postedPayments.length, 1);
  assert.equal(status.available, 510);
});

test('el extracto solo aplica abonos posteriores al corte y avisa hasta cubrir el pendiente', () => {
  const credit = { limit: 1000, cutDay: 18, payDay: 7, remindDays: 3,
    statement: { cutDate: '2026-11-18', dueDate: '2026-12-07', total: 350, minimum: 100, externalPaid: 20 } };
  const card = { id: 'visa', balance: -480, credit };
  const transfers = [
    { date: '2026-11-18', toAccountId: 'visa', toAmount: 200 },
    { date: '2026-11-20', toAccountId: 'visa', toAmount: 80 },
    { date: '2026-12-06', toAccountId: 'visa', toAmount: 250 },
    { date: '2026-11-20', toAccountId: 'other', toAmount: 100 },
  ];
  const early = creditStatus(card, transfers, '2026-12-03');
  // El abono del 6 de diciembre aún no ocurrió el 3: la deuda a esa fecha incluye esos 250
  assert.deepEqual([early.debt, early.available], [730, 270]);
  assert.deepEqual([creditStatus(card, transfers, '2026-12-06').debt, creditStatus(card, transfers, '2026-12-06').available], [480, 520]);
  assert.equal(early.statement.pending, 250);
  assert.equal(early.statement.minimumPending, 0);
  assert.equal(early.statement.minimumStatus, 'unknown');
  assert.equal(early.reminder, null);
  assert.equal(creditStatus(card, transfers, '2026-12-04').reminder.pending, 250);
  assert.equal(creditStatus(card, transfers, '2026-12-06').reminder, null);
  assert.equal(creditStatus(card, transfers.slice(0, 2), '2026-12-08').reminder.daysLeft, -1);
});

test('el mínimo usa los abonos del ciclo hasta la fecha límite inclusive', () => {
  const statement = { cutDate: '2026-10-18', dueDate: '2026-11-07', total: 50000, minimum: 20000 };
  const card = { id: 'visa', balance: -50000, credit: { limit: 100000, cutDay: 18, payDay: 7, remindDays: 3, statement } };
  const payment = (date, toAmount) => ({ date, toAmount, toAccountId: card.id });
  const early = payment('2026-11-01', 5000);
  const due = payment('2026-11-07', 15000);
  const late = payment('2026-11-08', 15000);
  const status = (payments, asOf = '2026-11-08') => creditStatus(card, payments, asOf).statement.minimumStatus;
  assert.equal(status([early, due]), 'onTime');
  assert.equal(status([early, late]), 'late');
  assert.equal(status([early, late], '2026-11-07'), 'pending');
  assert.equal(status([payment(statement.cutDate, 20000)]), 'overdue');
  assert.equal(status([early]), 'overdue');
  statement.externalPaid = 5000;
  assert.equal(status([early, late]), 'late');
  statement.externalPaid = 20000;
  assert.equal(status([late]), 'unknown');
  assert.equal(status([early, due]), 'onTime');
  statement.minimum = null;
  assert.equal(status([]), 'notProvided');
  statement.minimum = 0;
  assert.equal(status([]), 'notRequired');
});

test('la deuda por encima del cupo se informa como sobrecupo', () => {
  const card = { id: 'visa', balance: -1250, credit: { limit: 1000, cutDay: 18, payDay: 7, remindDays: 3 } };
  const status = creditStatus(card, [], '2026-11-19');
  assert.deepEqual([status.available, status.overLimit], [0, 250]);
  assert.equal(creditStatus({ ...card, balance: -400 }, [], '2026-11-19').overLimit, 0);
});

test('las fechas sugeridas de corte y pago se ajustan a los meses cortos', () => {
  const card = { id: 'visa', balance: 0, credit: { limit: 100, cutDay: 30, payDay: 31, remindDays: 3 } };
  const february = creditStatus(card, [], '2027-02-28');
  assert.equal(february.lastCut, '2027-02-28');
  assert.equal(february.suggestedPayment, '2027-03-31');
  assert.equal(february.statement, null);
});

const mc = (credit = {}, balance = -75600, createdAt = '2026-01-01T12:00:00.000Z') => ({ id: 'mc', currency: 'COP', balance, createdAt,
  credit: { limit: 1300000, cutDay: 30, payDay: 17, remindDays: 3, ...credit } });
const buy = (date, amountAccount, installments = 1) => ({ id: 'p' + date, accountId: 'mc', type: 'expense', date, amountAccount, installments });
const pay = (date, toAmount, extra = {}) => ({ toAccountId: 'mc', date, toAmount, ...extra });

test('sin deuda al último corte no se pide confirmar ese extracto', () => {
  const after = creditStatus(mc(), [], '2026-11-21', [buy('2026-11-05', 75600)]);
  assert.equal(after.needsStatement, false);
  assert.equal(after.statement, null);
  assert.deepEqual(after.upcoming.map((st) => [st.cutDate, st.dueDate, st.pending]), [['2026-11-30', '2026-12-17', 75600]]);
  const before = creditStatus(mc(), [], '2026-11-21', [buy('2026-10-20', 75600)]);
  assert.equal(before.needsStatement, false); // el corte estimado de octubre ya sirve de recordatorio
  assert.equal(before.statement.pending, 75600);
  // Tarjeta registrada después del corte con deuda: esa deuda venía del extracto de octubre, que sí hay que confirmar
  const opened = creditStatus(mc({}, -400000, '2026-11-18T15:00:00.000Z'), [], '2026-11-21');
  assert.deepEqual([opened.needsStatement, opened.debtAtLastCut, opened.lastCut], [true, 400000, '2026-10-30']);
});

test('la deuda inicial se cobra en el primer corte y no se duplica con un extracto confirmado', () => {
  const card = mc({}, -300000, '2026-11-18T15:00:00.000Z');
  const status = creditStatus(card, [pay('2026-12-02', 100000)], '2026-12-05', [buy('2026-11-20', 50000)]);
  assert.equal(status.statement.cutDate, '2026-11-30');
  assert.equal(status.statement.opening, 350000);
  assert.equal(status.statement.total, 400000);
  assert.equal(status.statement.pending, 300000);
  assert.equal(status.needsStatement, false);
  // Sin compras, los abonos igual descuentan la deuda inicial
  const onlyDebt = creditStatus(mc({}, -300000, '2026-11-18T15:00:00.000Z'), [pay('2026-12-02', 100000)], '2026-12-05');
  assert.equal(onlyDebt.statement.pending, 300000);
  // Si el extracto de octubre (antes de abrirla) ya cobra 300.000 de los 350.000 iniciales, el corte de noviembre solo suma 50.000 + compras
  const withStatement = mc({ statement: { cutDate: '2026-10-30', dueDate: '2026-11-17', total: 300000, minimum: null } }, -400000, '2026-11-18T15:00:00.000Z');
  const st = creditStatus(withStatement, [], '2026-11-21', [buy('2026-11-20', 50000)]);
  assert.equal(st.statement.pending, 300000);
  assert.deepEqual(st.upcoming.map((u) => [u.opening, u.pending]), [[50000, 100000]]);
});

test('lo que no se paga en un corte se vuelve a cobrar en el siguiente', () => {
  const status = creditStatus(mc({}, -150000), [], '2026-12-20', [buy('2026-10-10', 100000), buy('2026-11-10', 50000)]);
  assert.equal(status.statement.carried, 100000);
  assert.equal(status.statement.pending, 150000);
  assert.equal(status.reminder.pending, 150000);
  assert.equal(status.history[0].pending, 100000);
});

test('un pago vencido se marca aunque el extracto no traiga mínimo', () => {
  const card = mc({ statement: { cutDate: '2026-10-30', dueDate: '2026-11-17', total: 75600, minimum: null, externalPaid: 0 } });
  const status = creditStatus(card, [], '2026-11-21', [buy('2026-10-10', 75600)]);
  assert.equal(status.statement.overdue, true);
  assert.equal(creditStatus(card, [], '2026-11-17', [buy('2026-10-10', 75600)]).statement.overdue, false);
  const minimumPaid = mc({ statement: { cutDate: '2026-10-30', dueDate: '2026-11-17', total: 75600, minimum: 10000 } });
  assert.equal(creditStatus(minimumPaid, [pay('2026-11-10', 10000)], '2026-11-21', [buy('2026-10-10', 75600)]).statement.overdue, false);
});

test('el corte confirmado manda sobre el día configurado y el día de corte no es el próximo corte', () => {
  const card = mc({ statement: { cutDate: '2026-10-29', dueDate: '2026-11-17', total: 75600, minimum: 7000 } });
  const status = creditStatus(card, [], '2026-11-21', [buy('2026-10-10', 75600)]);
  assert.deepEqual([status.lastCut, status.needsStatement, status.paymentCutDate], ['2026-10-29', false, '2026-10-29']);
  const cutDay = creditStatus(mc(), [], '2026-11-30');
  assert.deepEqual([cutDay.lastCut, cutDay.nextCut], ['2026-11-30', '2026-12-30']);
  // Los días anteriores a un cambio siguen rigiendo los cortes pasados
  const changed = mc({ cutDay: 15, payDay: 5, pastTerms: [{ through: 2026 * 12 + 10, cutDay: 30, payDay: 17 }] });
  const terms = creditStatus(changed, [], '2026-11-21');
  assert.deepEqual([terms.lastCut, terms.nextCut, terms.suggestedPayment], ['2026-10-30', '2026-11-30', '2026-11-17']);
  assert.equal(creditStatus(changed, [], '2026-12-20').nextCut, '2027-01-15');
});

test('un extracto mayor que la deuda no se cobra dos veces y se avisa la diferencia', () => {
  const card = mc({ statement: { cutDate: '2026-10-30', dueDate: '2026-11-17', total: 510906, minimum: null, externalPaid: 0 } }, -130000, '2026-11-18T15:00:00.000Z');
  const status = creditStatus(card, [pay('2026-11-17', 20000)], '2026-11-21');
  assert.equal(status.statement.pending, 130000);
  assert.equal(status.statement.exceedsDebt, 360906);
  assert.equal(status.statement.unrecorded, 360906);
  assert.equal(status.reminder.pending, 130000);
});

test('el saldo a favor amplía el cupo disponible', () => {
  assert.deepEqual(['available', 'surplus', 'debt'].map((k) => creditStatus(mc({}, 50000), [], '2026-11-21')[k]), [1350000, 50000, 0]);
});

test('un mes sin compras también corta y arrastra lo que quedó sin pagar', () => {
  const card = mc({ statement: { cutDate: '2026-09-30', dueDate: '2026-10-17', total: 75600, minimum: null } });
  const status = creditStatus(card, [], '2026-11-21', [buy('2026-09-10', 75600)]);
  assert.deepEqual([status.statement.cutDate, status.statement.carried, status.statement.pending, status.needsStatement], ['2026-10-30', 75600, 75600, false]);
  const paid = creditStatus({ ...card, balance: 0 }, [pay('2026-10-10', 75600)], '2026-11-21', [buy('2026-09-10', 75600)]);
  assert.deepEqual(paid.history.map((st) => st.cutDate), ['2026-09-30']);
});

test('el corte que vence hoy no se descuenta dos veces del tope', () => {
  const card = { id: 'mc', currency: 'COP', balance: -66666, credit: { limit: 1000000, cutDay: 31, payDay: 31, remindDays: 3 } };
  const status = creditStatus(card, [], '2027-02-28', [buy('2027-01-20', 33333), buy('2027-02-10', 33333)]);
  assert.deepEqual([status.statement.pending, status.statement.exceedsDebt, status.statement.carried], [66666, undefined, 33333]);
  assert.deepEqual([status.paymentCutDate, status.reminder.pending], ['2027-01-31', 33333]);
});

test('el saldo a favor sobrante sigue disponible después de un extracto confirmado', () => {
  const tv = buy('2027-01-05', 300000, 3);
  const refund = { ...buy('2027-01-08', -300000), refundOf: tv.id };
  const card = mc({ cutDay: 15, payDay: 25, statement: { cutDate: '2027-02-15', dueDate: '2027-02-25', total: 0, minimum: 0 } }, -50000);
  const status = creditStatus(card, [], '2027-03-16', [tv, refund, buy('2027-02-20', 50000)]);
  assert.deepEqual([status.statement.cutDate, status.statement.pending, status.statement.exceedsDebt], ['2027-03-15', 50000, undefined]);
});

test('lo arrastrado sigue vencido desde su propia fecha límite', () => {
  const card = mc({ cutDay: 15, payDay: 10, statement: { cutDate: '2027-01-15', dueDate: '2027-02-20', total: 100000, minimum: null } }, -100000);
  const at = (date) => creditStatus(card, [], date, [buy('2027-01-10', 100000)]);
  assert.equal(at('2027-02-20').statement.overdue, false);
  const late = at('2027-02-21');
  assert.deepEqual([late.statement.overdue, late.reminder.dueDate, late.reminder.daysLeft], [true, '2027-02-20', -1]);
  assert.equal(late.history[0].overdue, true);
  assert.equal(creditStatus(card, [pay('2027-02-21', 100000)], '2027-02-22', [buy('2027-01-10', 100000)]).statement.overdue, false);
});
