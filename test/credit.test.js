import assert from 'node:assert/strict';
import test from 'node:test';
import { creditStatus } from '../lib/credit.js';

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
  assert.equal(early.reminder, null);
  assert.equal(creditStatus(card, transfers, '2026-12-04').reminder.pending, 250);
  assert.equal(creditStatus(card, transfers, '2026-12-06').reminder, null);
  assert.equal(creditStatus(card, transfers.slice(0, 2), '2026-12-08').reminder.daysLeft, -1);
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
