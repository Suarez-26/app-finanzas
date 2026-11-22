// Cálculo puro de saldos y liquidaciones en listas compartidas.
import { ZERO_DECIMAL } from './format.js';

export function balances(list) {
  const b = Object.create(null);
  for (const m of list.members || []) b[m] = 0;
  for (const e of list.expenses || []) {
    b[e.paidBy] = (b[e.paidBy] || 0) + e.amount;
    if (!Array.isArray(e.participants) || !e.participants.length) continue;
    const share = e.amount / e.participants.length;
    for (const p of e.participants) {
      b[p] = (b[p] || 0) - share;
    }
  }
  return b;
}

/** Pagos mínimos sugeridos para saldar: se empareja al mayor deudor con el mayor acreedor. */
export function settlements(balancesMap, currency = 'COP') {
  const zeroDec = ZERO_DECIMAL.has(currency);
  const eps = zeroDec ? 0.5 : 0.005;
  const factor = zeroDec ? 1 : 100;
  const round = (v) => Math.round(v * factor) / factor;
  const entries = balancesMap instanceof Map ? [...balancesMap.entries()] : Object.entries(balancesMap || {});
  const debt = entries.filter(([, v]) => v < -eps).map(([n, v]) => [n, -v]).sort((x, y) => y[1] - x[1]);
  const cred = entries.filter(([, v]) => v > eps).sort((x, y) => y[1] - x[1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < debt.length && j < cred.length) {
    const rawPay = Math.min(debt[i][1], cred[j][1]);
    const amount = round(rawPay);
    if (amount > eps) {
      out.push({ from: debt[i][0], to: cred[j][0], amount });
    }
    debt[i][1] -= rawPay;
    cred[j][1] -= rawPay;
    if (debt[i][1] <= eps) i++;
    if (cred[j][1] <= eps) j++;
  }
  return out;
}
