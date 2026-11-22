import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ZERO_DECIMAL,
  amountNumber,
  compact,
  dayLabel,
  esc,
  formatSavedAmount,
  fullDateLabel,
  groupAmount,
  iso,
  money,
  monthLabel,
  movementDateRows,
  niceDate,
  pad,
  safeMoney,
  shiftDay,
  shiftMonth,
  today,
} from '../public/format.js';
import { balances, settlements } from '../public/lists-math.js';

test('public/format.js formatea montos, fechas y escapado de forma pura', () => {
  assert.equal(esc(`<script>"x"&'y'</script>`), '&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;');
  assert.equal(pad(5), '05');
  assert.equal(iso(new Date(2026, 0, 9)), '2026-01-09');
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(shiftDay('2026-02-28', 1), '2026-03-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.match(monthLabel('2026-11'), /noviembre/i);
  assert.match(dayLabel('2025-01-05'), /2025/);
  assert.match(fullDateLabel('2026-11-11'), /11.*noviembre.*2026/i);
  assert.match(niceDate('2025-11-11'), /2025/);

  assert.equal(ZERO_DECIMAL.has('COP'), true);
  assert.match(money(25000, 'COP'), /25\.000/);
  assert.match(safeMoney(25000, 'MONEDA_INVALIDA', 'COP'), /25\.000/);
  assert.ok(compact(1_500_000).length > 0);
  assert.equal(groupAmount('1234567,89'), '1.234.567,89');
  assert.equal(amountNumber('1.234.567,89'), 1234567.89);
  assert.ok(Number.isNaN(amountNumber('abc')));
  assert.equal(formatSavedAmount(null), '');
  assert.equal(formatSavedAmount(12500.5), '12.500,5');

  const sameDayHtml = movementDateRows({ date: '2026-11-11', createdAt: '2026-11-11T15:30:00.000Z' });
  assert.match(sameDayHtml, /11 nov 2026 10:30/);
  const diffDayHtml = movementDateRows({ date: '2026-11-10', createdAt: '2026-11-11T15:30:00.000Z' });
  assert.match(diffDayHtml, /Fecha del movimiento/);
  assert.match(diffDayHtml, /Registrado/);
});

test('public/lists-math.js calcula saldos seguros y liquidaciones redondeadas', () => {
  const list = {
    members: ['Ana', 'Luis', 'constructor'],
    expenses: [
      { paidBy: 'Ana', amount: 100, participants: ['Ana', 'Luis', 'constructor'] },
    ],
  };
  const b = balances(list);
  assert.equal(Object.getPrototypeOf(b), null);
  assert.ok(Math.abs(b.Ana - 66.6666) < 0.01);

  // En COP redondea a enteros y omite residuos <= 0.5
  const copSettle = settlements({ Ana: 10000.2, Luis: -10000.2, Sofia: 0.4, Pedro: -0.4 }, 'COP');
  assert.deepEqual(copSettle, [{ from: 'Luis', to: 'Ana', amount: 10000 }]);

  // En USD redondea a 2 decimales y omite residuos <= 0.005
  const usdSettle = settlements(new Map([['Ana', 33.333], ['Luis', -33.333], ['Extra', 0.004]]), 'USD');
  assert.deepEqual(usdSettle, [{ from: 'Luis', to: 'Ana', amount: 33.33 }]);
});
