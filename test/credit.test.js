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
  const card = { id: 'v', currency: 'USD', balance: 0, credit: { limit: 500, cutDay: 15, payDay: 25, remindDays: 3 } };
  const tx = { accountId: 'v', type: 'expense', date: '2026-01-16', amountAccount: 100, installments: 3 };
  const returned = { ...tx, date: '2026-02-16', installments: 1, amountAccount: -100, refundOf: 'p' };
  const status = creditStatus(card, [{ toAccountId: 'v', toAmount: 10, date: '2026-02-14' }], '2026-02-25', [tx, returned]);
  assert.equal(status.reminder.pending, 23.33);
  assert.deepEqual(status.upcoming.map((st) => st.pending), [0, 0]);
  assert.equal(status.statement.postedPayments.length, 1);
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
  assert.equal(early.available, 520);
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
