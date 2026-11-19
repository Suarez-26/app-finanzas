const roundMoney = (amount) => Math.round(amount * 100) / 100;
const dayMs = 86_400_000;
const utcDay = (date) => Date.parse(date + 'T00:00:00Z');
const monthDay = (year, month, day) => {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(last, day))).toISOString().slice(0, 10);
};

function monthIndex(date) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

function calendarDay(month, day) {
  return monthDay(Math.floor(month / 12), month % 12, day);
}

function billingPeriods(account, transactions, payments) {
  const { credit } = account;
  const confirmed = new Map();
  for (const st of [...(credit.history || []), credit.statement].filter(Boolean)) confirmed.set(monthIndex(st.cutDate), st);
  const periods = new Map();
  function calendar(month) {
    if (confirmed.has(month)) return confirmed.get(month);
    const terms = credit.pastTerms?.find((term) => month <= term.through) || credit;
    const cutDate = calendarDay(month, terms.cutDay);
    const payment = calendarDay(month, terms.payDay);
    const dueDate = payment > cutDate ? payment : calendarDay(month + 1, terms.payDay);
    return { cutDate, dueDate, estimated: true, minimum: null, total: 0 };
  }
  function period(month) {
    if (!periods.has(month)) periods.set(month, { ...calendar(month), purchases: [], payments: [], postedPayments: [], advances: [] });
    return periods.get(month);
  }
  for (const month of confirmed.keys()) period(month);
  for (const tx of transactions) {
    if (tx.accountId !== account.id || tx.type !== 'expense') continue;
    let first = monthIndex(tx.date);
    if (tx.date > calendar(first).cutDate) first++;
    const count = tx.installments || 1;
    const amount = tx.amountAccount ?? tx.amount;
    const scale = ['COP', 'CLP', 'ARS', 'JPY', 'PYG'].includes(account.currency) && Number.isInteger(amount) ? 1 : 100;
    const units = Math.round(amount * scale);
    const slice = Math.trunc(units / count);
    for (let i = 0; i < count; i++) {
      const part = (slice + (i === count - 1 ? units - slice * count : 0)) / scale;
      const cycle = period(first + i);
      cycle.purchases.push({ id: tx.id, date: tx.date, description: tx.description, amount: part, number: i + 1, count, refundOf: tx.refundOf });
      if (cycle.estimated) cycle.total = roundMoney(cycle.total + part);
    }
  }
  for (const payment of payments) {
    let month = monthIndex(payment.date);
    if (payment.date > calendar(month).cutDate) month++;
    if (!periods.has(month)) period(month).activityOnly = true;
    period(month).postedPayments.push(payment);
  }
  return [...periods.values()].sort((a, b) => a.cutDate.localeCompare(b.cutDate));
}

export function creditStatus(account, transfers, date, transactions = []) {
  const { credit, balance } = account;
  const [year, month] = date.split('-').map(Number);
  const currentMonth = month - 1;
  const thisCut = monthDay(year, currentMonth, credit.cutDay);
  const lastCutMonth = thisCut > date ? currentMonth - 1 : currentMonth;
  const lastCut = monthDay(year, lastCutMonth, credit.cutDay);
  const payMonth = lastCutMonth + Number(credit.payDay <= credit.cutDay);
  const payment = monthDay(year, payMonth, credit.payDay);
  const suggestedPayment = payment > lastCut ? payment : monthDay(year, payMonth + 1, credit.payDay);
  const nextCut = thisCut >= date ? thisCut : monthDay(year, currentMonth + 1, credit.cutDay);
  const debt = Math.max(0, -balance);
  const status = {
    debt, available: Math.max(0, roundMoney(credit.limit - debt)), overLimit: Math.max(0, roundMoney(debt - credit.limit)),
    surplus: Math.max(0, balance),
    lastCut, nextCut, suggestedPayment, statement: null, reminder: null, history: [], upcoming: [],
  };
  const payments = transfers.filter((item) => item.toAccountId === account.id && item.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const allPeriods = billingPeriods(account, transactions, payments);
  const periods = allPeriods.filter((cycle) => !cycle.activityOnly);
  let index = -1;
  for (const item of payments) {
    while (index + 1 < periods.length && periods[index + 1].cutDate < item.date) index++;
    if (periods.length) (index < 0 ? periods[0].advances : periods[index].payments).push(item);
  }
  let creditForward = 0;
  for (const [i, cycle] of periods.entries()) {
    const advances = cycle.advances.reduce((sum, item) => sum + item.toAmount, 0);
    const availableCredit = cycle.estimated ? roundMoney(creditForward + advances + Math.max(0, -cycle.total)) : 0;
    cycle.total = Math.max(0, cycle.total);
    cycle.creditApplied = Math.min(cycle.total, availableCredit);
    const end = periods[i + 1]?.cutDate;
    const asOf = end && end < date ? end : date;
    const summary = statementStatus(cycle, asOf);
    creditForward = roundMoney(availableCredit - cycle.creditApplied + Math.max(0, summary.paid - cycle.total));
    if (cycle.cutDate > date) status.upcoming.push(summary);
    else status.history.push(summary);
  }
  status.statement = status.history.pop() || null;
  const active = status.history.findLast((st) => st.dueDate === date && st.pending > 0) || status.statement;
  status.paymentCutDate = active?.cutDate || null;
  if (active?.pending > 0 && active.daysLeft <= credit.remindDays) {
    status.reminder = { dueDate: active.dueDate, daysLeft: active.daysLeft, pending: active.pending };
  }
  for (const cycle of allPeriods) {
    if (cycle.activityOnly && cycle.cutDate <= date) status.history.push(statementStatus({ ...cycle, creditApplied: 0 }, date));
  }
  status.history.sort((a, b) => a.cutDate.localeCompare(b.cutDate));
  return status;
}

function statementStatus(statement, date) {
  const payments = statement.payments;
  const legacyPaid = statement.externalPaid || 0;
  const paid = roundMoney(statement.creditApplied + legacyPaid + payments.reduce((sum, item) => sum + item.toAmount, 0));
  const paidByDue = roundMoney(statement.creditApplied + payments.reduce((sum, item) => sum + (item.date <= statement.dueDate ? item.toAmount : 0), 0));
  const pending = Math.max(0, roundMoney(statement.total - paid));
  const minimumPending = statement.minimum == null ? null : Math.max(0, roundMoney(statement.minimum - paid));
  const daysLeft = Math.round((utcDay(statement.dueDate) - utcDay(date)) / dayMs);
  let minimumStatus;
  if (statement.minimum == null) minimumStatus = 'notProvided';
  else if (statement.minimum === 0) minimumStatus = 'notRequired';
  else if (paidByDue >= statement.minimum) minimumStatus = 'onTime';
  else if (minimumPending === 0 && roundMoney(paidByDue + legacyPaid) >= statement.minimum) minimumStatus = 'unknown';
  else if (minimumPending === 0) minimumStatus = 'late';
  else minimumStatus = daysLeft < 0 ? 'overdue' : 'pending';
  return { ...statement, paid, pending, minimumPending, minimumStatus, daysLeft };
}
