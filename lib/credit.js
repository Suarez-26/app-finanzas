const roundMoney = (amount) => Math.round(amount * 100) / 100;
const dayMs = 86_400_000;
const utcDay = (date) => Date.parse(date + 'T00:00:00Z');
const monthDay = (year, month, day) => {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(last, day))).toISOString().slice(0, 10);
};
const sumBy = (items, value) => roundMoney(items.reduce((total, item) => total + value(item), 0));
const txAmount = (tx) => tx.amountAccount ?? tx.amount;

function monthIndex(date) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

function calendarDay(month, day) {
  return monthDay(Math.floor(month / 12), month % 12, day);
}

/**
 * Calendario de cortes de la tarjeta: un extracto confirmado manda sobre su mes (el banco pudo correr el corte);
 * los demás meses usan los días vigentes en ese momento (pastTerms guarda los anteriores a un cambio).
 */
export function cutCalendar(credit) {
  const confirmed = new Map();
  for (const st of [...(credit.history || []), credit.statement].filter(Boolean)) confirmed.set(monthIndex(st.cutDate), st);
  function cycle(month) {
    if (confirmed.has(month)) return confirmed.get(month);
    const terms = credit.pastTerms?.find((term) => month <= term.through) || credit;
    const cutDate = calendarDay(month, terms.cutDay);
    const payment = calendarDay(month, terms.payDay);
    const dueDate = payment > cutDate ? payment : calendarDay(month + 1, terms.payDay);
    return { cutDate, dueDate, estimated: true, minimum: null, total: 0 };
  }
  /** Mes del ciclo que factura un movimiento de esa fecha: el día del corte entra en ese corte. */
  function billingMonth(date) {
    const month = monthIndex(date);
    return date > cycle(month).cutDate ? month + 1 : month;
  }
  return { confirmed, cycle, billingMonth };
}

/**
 * Deuda que Bolsillo tenía registrada al cierre de un corte, reconstruida hacia atrás desde el saldo actual:
 * se quitan las compras posteriores y se suman los abonos posteriores. Los abonos «ya incluidos en la deuda inicial»
 * no movieron el saldo, pero sí bajaron la deuda si ocurrieron entre el corte y la apertura de la tarjeta.
 */
export function debtAtCut(account, transfers, transactions, cutDate) {
  const openedAt = openingDate(account);
  const purchases = transactions.filter((tx) => tx.accountId === account.id && tx.type === 'expense' && tx.date > cutDate);
  const payments = transfers.filter((tr) => tr.toAccountId === account.id && tr.date > cutDate
    && (!tr.includedInInitialDebt || !openedAt || tr.date <= openedAt));
  return roundMoney(-account.balance - sumBy(purchases, txAmount) + sumBy(payments, (tr) => tr.toAmount));
}

function openingDate(account) {
  return account.credit?.openedAt || account.createdAt?.slice(0, 10) || null;
}

/**
 * Deuda con la que se abrió la tarjeta en Bolsillo que todavía no está en un extracto confirmado.
 * Si hay un extracto confirmado antes de la apertura, esa parte ya la cobra el banco en ese extracto.
 */
function openingDebt(account, transfers, transactions, calendar) {
  const openedAt = openingDate(account);
  if (!openedAt) return null;
  const purchases = transactions.filter((tx) => tx.accountId === account.id && tx.type === 'expense');
  const payments = transfers.filter((tr) => tr.toAccountId === account.id);
  let amount = -account.balance - sumBy(purchases, txAmount) + sumBy(payments.filter((tr) => !tr.includedInInitialDebt), (tr) => tr.toAmount);
  const prior = [...calendar.confirmed.values()].filter((st) => st.cutDate <= openedAt)
    .sort((a, b) => a.cutDate.localeCompare(b.cutDate)).at(-1);
  if (prior) {
    const includedSince = payments.filter((tr) => tr.includedInInitialDebt && tr.date > prior.cutDate);
    amount += (prior.externalPaid || 0) + sumBy(includedSince, (tr) => tr.toAmount) - prior.total;
  }
  amount = roundMoney(amount);
  if (amount <= 0) return null;
  let month = calendar.billingMonth(openedAt);
  if (prior && calendar.cycle(month).cutDate <= prior.cutDate) month++;
  return { amount, date: openedAt, month };
}

function billingPeriods(account, transactions, payments, calendar, opening, lastMonth) {
  const periods = new Map();
  function period(month) {
    if (!periods.has(month)) periods.set(month, { ...calendar.cycle(month), purchases: [], payments: [], postedPayments: [], advances: [] });
    return periods.get(month);
  }
  for (const month of calendar.confirmed.keys()) period(month);
  if (opening) {
    const cycle = period(opening.month);
    cycle.purchases.push({ id: null, opening: true, date: opening.date, description: 'Deuda inicial', amount: opening.amount, number: 1, count: 1 });
    cycle.opening = opening.amount;
    cycle.billed = opening.amount;
    if (cycle.estimated) cycle.total = roundMoney(cycle.total + opening.amount);
  }
  for (const tx of transactions) {
    if (tx.accountId !== account.id || tx.type !== 'expense') continue;
    const first = calendar.billingMonth(tx.date);
    const count = tx.installments || 1;
    const amount = txAmount(tx);
    const scale = ['COP', 'CLP', 'ARS', 'JPY', 'PYG'].includes(account.currency) && Number.isInteger(amount) ? 1 : 100;
    const units = Math.round(amount * scale);
    const slice = Math.trunc(units / count);
    for (let i = 0; i < count; i++) {
      const part = (slice + (i === count - 1 ? units - slice * count : 0)) / scale;
      const cycle = period(first + i);
      cycle.purchases.push({ id: tx.id, date: tx.date, description: tx.description, amount: part, number: i + 1, count, refundOf: tx.refundOf, statementCharge: tx.statementCharge });
      // Lo que Bolsillo cobraría en este corte, aunque el banco confirme otro total
      cycle.billed = roundMoney((cycle.billed || 0) + part);
      if (cycle.estimated) cycle.total = roundMoney(cycle.total + part);
    }
  }
  // Un mes sin compras también tiene corte: sin él, lo que quedó sin pagar no pasaría al corte siguiente
  if (periods.size) {
    for (let month = Math.min(...periods.keys()) + 1; month <= lastMonth; month++) {
      if (!periods.has(month)) period(month).filler = true;
    }
  }
  for (const payment of payments) {
    const month = calendar.billingMonth(payment.date);
    if (!periods.has(month)) period(month).activityOnly = true;
    period(month).postedPayments.push(payment);
  }
  return [...periods.values()].sort((a, b) => a.cutDate.localeCompare(b.cutDate));
}

export function creditStatus(account, transfers, date, transactions = []) {
  const { credit } = account;
  // La deuda se mide a la fecha consultada: un abono o compra con fecha posterior (datos antiguos) aún no cuenta
  const later = (item) => item.date > date;
  const balance = roundMoney(account.balance
    - sumBy(transfers.filter((tr) => tr.toAccountId === account.id && later(tr) && !tr.includedInInitialDebt), (tr) => tr.toAmount)
    + sumBy(transactions.filter((tx) => tx.accountId === account.id && tx.type === 'expense' && later(tx)), txAmount));
  const calendar = cutCalendar(credit);
  const month = monthIndex(date);
  const cutOf = (m) => calendar.cycle(m).cutDate;
  const lastMonth = cutOf(month) <= date ? month : month - 1;
  const lastCut = cutOf(lastMonth);
  const nextCut = cutOf(month) > date ? cutOf(month) : cutOf(month + 1);
  const suggestedPayment = calendar.cycle(lastMonth).dueDate;
  const debt = Math.max(0, -balance);
  const surplus = Math.max(0, balance);
  // El saldo a favor también se puede gastar: amplía el cupo disponible
  const status = {
    debt, available: Math.max(0, roundMoney(credit.limit + balance)), overLimit: Math.max(0, roundMoney(debt - credit.limit)),
    surplus, lastCut, nextCut, suggestedPayment, statement: null, reminder: null, history: [], upcoming: [],
  };
  const payments = transfers.filter((item) => item.toAccountId === account.id && item.date <= date)
    .sort((a, b) => a.date.localeCompare(b.date));
  const opening = openingDebt(account, transfers, transactions, calendar);
  const allPeriods = billingPeriods(account, transactions, payments, calendar, opening, lastMonth);
  const periods = allPeriods.filter((cycle) => !cycle.activityOnly);
  let index = -1;
  for (const item of payments) {
    while (index + 1 < periods.length && periods[index + 1].cutDate < item.date) index++;
    if (periods.length) (index < 0 ? periods[0].advances : periods[index].payments).push(item);
  }
  let creditForward = 0;
  let carry = 0;
  let carryDue = null;
  for (const cycle of periods) {
    // Lo que quedó sin pagar al cerrar el corte anterior se vuelve a cobrar en este (el extracto del banco ya lo incluye);
    // conserva su fecha límite para seguir marcándolo vencido aunque el corte nuevo venza más adelante
    const carried = cycle.cutDate <= date && carry > 0 ? carry : 0;
    if (cycle.estimated && carried) {
      cycle.carried = carried;
      cycle.carriedDue = carryDue;
      cycle.total = roundMoney(cycle.total + carried);
    }
    const advances = cycle.advances.reduce((sum, item) => sum + item.toAmount, 0);
    // El saldo a favor se descuenta de lo que Bolsillo cobraría en el corte. En un extracto confirmado el banco ya lo
    // reflejó en su total, pero lo que sobra después de ese cobro sigue disponible para los cortes siguientes
    const estimate = cycle.estimated ? cycle.total : roundMoney((cycle.billed || 0) + carried);
    const availableCredit = roundMoney(creditForward + advances + Math.max(0, -estimate));
    const leftover = roundMoney(availableCredit - Math.min(Math.max(0, estimate), availableCredit));
    cycle.total = Math.max(0, cycle.total);
    cycle.creditApplied = cycle.estimated ? Math.min(cycle.total, availableCredit) : 0;
    // Pendiente y abonos se cuentan al cierre del corte, pero el vencimiento se juzga con la fecha de hoy
    const summary = statementStatus(cycle, date);
    creditForward = roundMoney(leftover + Math.max(0, summary.paid - cycle.total));
    carry = summary.pending;
    carryDue = cycle.dueDate;
    // Un corte de relleno sin nada que cobrar ni abonos no es un extracto
    if (cycle.filler && !summary.total && !summary.payments.length && !summary.postedPayments.length) continue;
    if (cycle.cutDate > date) status.upcoming.push(summary);
    else status.history.push(summary);
  }
  status.statement = status.history.pop() || null;
  // Los cortes de relleno sin compras ni abonos solo repiten el saldo arrastrado: el historial muestra el corte que lo originó
  status.history = status.history.filter((st) => !st.filler || st.payments.length || st.postedPayments.length);
  const active = status.history.findLast((st) => st.dueDate === date && st.pending > 0) || status.statement;
  // Lo pendiente nunca supera lo que realmente se debe: si el extracto dice más, Bolsillo lo avisa en vez de cobrarlo dos veces
  const cap = (st, room) => {
    if (st.pending <= room) return;
    st.exceedsDebt = roundMoney(st.pending - room);
    st.pending = room;
    if (st.minimumPending !== null) st.minimumPending = Math.min(st.minimumPending, room);
    Object.assign(st, dueState(st));
  };
  let room = debt;
  for (const st of [status.statement, ...status.upcoming].filter(Boolean)) {
    cap(st, room);
    room = roundMoney(room - st.pending);
  }
  // El corte que vence hoy ya va dentro del último extracto (arrastrado o en el total del banco): no se descuenta otra vez
  if (active && active !== status.statement) cap(active, debt);
  if (status.statement && !status.statement.estimated) {
    const recorded = debtAtCut(account, transfers, transactions, status.statement.cutDate);
    const gap = roundMoney(status.statement.total - recorded);
    if (gap > 0) status.statement.unrecorded = gap;
  }
  status.paymentCutDate = active?.cutDate || null;
  if (active?.pending > 0 && (active.daysLeft <= credit.remindDays || active.overdue)) {
    // Si lo vencido es el saldo arrastrado, el aviso muestra su fecha límite, no la del corte nuevo
    const dueDate = active.lateCarry ? active.carriedDue : active.dueDate;
    const daysLeft = Math.round((utcDay(dueDate) - utcDay(date)) / dayMs);
    status.reminder = { dueDate, daysLeft, pending: active.pending };
  }
  // Solo hace falta el extracto del último corte si a esa fecha ya había deuda: si todo se compró después, no hay nada que confirmar
  const billedAtCut = Math.max(0, debtAtCut(account, transfers, transactions, lastCut));
  status.debtAtLastCut = billedAtCut;
  status.needsStatement = billedAtCut > 0 && (!status.statement || lastCut > status.statement.cutDate);
  for (const cycle of allPeriods) {
    if (cycle.activityOnly && cycle.cutDate <= date) status.history.push(statementStatus({ ...cycle, creditApplied: 0 }, date));
  }
  status.history.sort((a, b) => a.cutDate.localeCompare(b.cutDate));
  return status;
}

function dueState(st) {
  const overdue = st.pending > 0 && (st.lateCarry || (st.daysLeft < 0 && ['overdue', 'notProvided'].includes(st.minimumStatus)));
  return { overdue };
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
  // El saldo arrastrado sigue vencido mientras sus abonos no lo cubran y su propia fecha límite ya haya pasado
  const lateCarry = Boolean(statement.carried) && statement.carriedDue < date && paid < statement.carried;
  const summary = { ...statement, paid, pending, minimumPending, minimumStatus, daysLeft, lateCarry };
  return { ...summary, ...dueState(summary) };
}
