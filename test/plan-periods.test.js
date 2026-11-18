import test from 'node:test';
import assert from 'node:assert/strict';
import { limitOccurrence, periodBounds } from '../public/plan-periods.js';

test('los períodos cubren cambios de mes y año, incluidas las quincenas bisiestas', () => {
  assert.deepEqual(periodBounds('week', '2027-01-01'), { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(periodBounds('fortnight', '2028-02-29'), { start: '2028-02-16', end: '2028-02-29' });
  assert.deepEqual(periodBounds('quarter', '2026-11-18'), { start: '2026-10-01', end: '2026-12-31' });
});

test('un período personalizado se renueva con la misma duración, con fechas inclusivas', () => {
  const plan = { period: 'custom', start: '2026-11-29', end: '2026-12-01', repeat: true };
  assert.deepEqual(limitOccurrence(plan, '2026-12-02'), { start: '2026-12-02', end: '2026-12-04' });
  assert.deepEqual(limitOccurrence(plan, '2026-12-09'), { start: '2026-12-08', end: '2026-12-10' });
  assert.deepEqual(limitOccurrence({ ...plan, repeat: false }, '2026-12-09'), { start: plan.start, end: plan.end });
});
