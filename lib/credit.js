const roundMoney = (amount) => Math.round(amount * 100) / 100;
const dayMs = 86_400_000;
const utcDay = (date) => Date.parse(date + 'T00:00:00Z');
const monthDay = (year, month, day) => {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(last, day))).toISOString().slice(0, 10);
};

export function creditStatus(account, transfers, date) {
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
    lastCut, nextCut, suggestedPayment, statement: null, reminder: null,
  };
  const statement = credit.statement;
  if (!statement) return status;
  const paid = roundMoney(statement.externalPaid + transfers.reduce((sum, item) =>
    item.toAccountId === account.id && item.date > statement.cutDate && item.date <= date ? sum + item.toAmount : sum, 0));
  const pending = Math.max(0, roundMoney(statement.total - paid));
  const minimumPending = statement.minimum === null ? null : Math.max(0, roundMoney(statement.minimum - paid));
  const daysLeft = Math.round((utcDay(statement.dueDate) - utcDay(date)) / dayMs);
  status.statement = { ...statement, paid, pending, minimumPending, daysLeft };
  if (pending > 0 && daysLeft <= credit.remindDays) {
    status.reminder = { dueDate: statement.dueDate, daysLeft, pending };
  }
  return status;
}
