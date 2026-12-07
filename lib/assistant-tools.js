// Contexto y herramientas de consulta del asistente. Todo se calcula aquí, en el servidor:
// el modelo recibe cifras exactas en vez de sumar miles de movimientos por su cuenta.
import { creditStatus } from './credit.js';
import { norm } from './parser.js';
import { convertSync } from './rates.js';
import { PLAN_PERIODS, periodBounds, limitOccurrence } from '../public/plan-periods.js';
import { balances, settlements } from '../public/lists-math.js';

const round = (n) => Math.round(n * 100) / 100;
const sum = (items, value) => round(items.reduce((total, item) => total + value(item), 0));
const dayMs = 86_400_000;
const parseDay = (date) => Date.parse(date + 'T00:00:00Z');
const shiftDay = (date, days) => new Date(parseDay(date) + days * dayMs).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / dayMs);
const MAX_ROWS = 60;
const RECENT_ROWS = 25;

function names(db) {
  return Object.fromEntries((db.accounts || []).map((a) => [a.id, a.name]));
}

/** Busca una cuenta por nombre aproximado (sin tildes ni mayúsculas). */
export function findAccount(db, name, predicate = () => true) {
  const target = norm(String(name || '')).trim();
  if (!target) return null;
  const pool = (db.accounts || []).filter(predicate);
  const exact = pool.find((a) => a.id === name || norm(a.name) === target);
  const matches = pool.filter((a) => norm(a.name).includes(target) || target.includes(norm(a.name)));
  return exact || (matches.length === 1 ? matches[0] : null);
}

function txRow(t, accountNames) {
  return {
    id: t.id, fecha: t.date, tipo: t.type === 'income' ? 'ingreso' : t.refundOf ? 'devolucion' : 'gasto',
    descripcion: t.description, categoria: t.category, montoBase: t.amountBase,
    ...(t.currency !== undefined ? { monto: t.amount, moneda: t.currency } : {}),
    ...(t.accountId && accountNames[t.accountId] ? { cuenta: accountNames[t.accountId] } : {}),
    ...(t.installments > 1 ? { cuotas: t.installments } : {}),
    ...(t.tags?.length ? { etiquetas: t.tags } : {}),
    ...(t.note ? { nota: t.note } : {}),
    ...(t.statementCharge ? { cargoDeExtracto: t.statementCharge } : {}),
  };
}

// ---------- Tarjetas de crédito ----------

const MINIMUM_STATES = {
  notProvided: 'sin informar', notRequired: 'no exigido', onTime: 'pagado a tiempo', late: 'pagado tarde',
  unknown: 'cubierto, fecha por confirmar', overdue: 'vencido', pending: 'pendiente',
};

function statementView(st) {
  if (!st) return null;
  return {
    corte: st.cutDate, vence: st.dueDate, estimado: Boolean(st.estimated), total: st.total, abonado: st.paid, pendiente: st.pending,
    ...(st.minimum != null ? { pagoMinimo: st.minimum, minimoPendiente: st.minimumPending } : {}),
    estadoMinimo: MINIMUM_STATES[st.minimumStatus] || st.minimumStatus, vencido: Boolean(st.overdue), diasParaVencer: st.daysLeft,
    ...(st.carried ? { saldoAnteriorSinPagar: st.carried } : {}),
    ...(st.charges ? { interesesYCargos: st.charges } : {}),
    ...(st.unrecorded ? { diferenciaSinRegistrar: st.unrecorded } : {}),
  };
}

export function cardView(account, db, today, { detail = false } = {}) {
  const status = creditStatus(account, db.transfers || [], today, db.transactions || []);
  const st = status.statement;
  // Una frase explícita evita que el modelo suponga cómo quedó un corte cuando no hay extracto
  const statementNote = st
    ? (st.pending > 0
      ? `Extracto del corte ${st.cutDate} ${st.estimated ? '(estimado por Bolsillo)' : '(confirmado con el banco)'}: quedan ${st.pending} por pagar, ${st.overdue ? 'ya vencido' : `vence ${st.dueDate}`}.`
      : `El extracto del corte ${st.cutDate} está pagado.`)
    : status.needsStatement
      ? `Hubo deuda al corte del ${status.lastCut} pero no se ha confirmado su extracto.`
      : status.debt > 0 ? `La deuda aún no ha pasado por un corte: se factura el ${status.nextCut}.` : 'No hay nada facturado por pagar.';
  // Los últimos 4 dígitos no se envían: no hacen falta para responder
  const view = {
    nombre: account.name, banco: account.issuer || undefined, moneda: account.currency, estadoExtracto: statementNote,
    deuda: status.debt, cupo: account.credit.limit, disponible: status.available,
    ...(status.overLimit ? { sobrecupo: status.overLimit } : {}),
    ...(status.surplus ? { saldoAFavor: status.surplus } : {}),
    diaCorte: account.credit.cutDay, diaPago: account.credit.payDay,
    ultimoCorte: status.lastCut, proximoCorte: status.nextCut,
    extractoActual: statementView(status.statement),
    faltaConfirmarExtracto: Boolean(status.needsStatement),
    recordatorio: status.reminder ? { vence: status.reminder.dueDate, dias: status.reminder.daysLeft, pendiente: status.reminder.pending } : null,
    proximosPagos: status.upcoming.filter((u) => u.pending > 0).map((u) => ({ corte: u.cutDate, vence: u.dueDate, estimado: u.pending })),
  };
  if (detail) {
    const lines = (cycle) => (cycle.purchases || []).map((p) => ({
      fecha: p.date, descripcion: p.description, monto: p.amount, ...(p.count > 1 ? { cuota: `${p.number}/${p.count}` } : {}),
    }));
    view.cortesAnteriores = status.history.slice(-6).map((h) => ({ ...statementView(h), compras: lines(h) }));
    if (status.statement) view.extractoActual.compras = lines(status.statement);
    view.proximosCortes = status.upcoming.map((u) => ({ corte: u.cutDate, vence: u.dueDate, total: u.total, pendiente: u.pending, compras: lines(u) }));
  }
  return view;
}

// ---------- Planes ----------

function previousRange(plan, range) {
  if (plan.period === 'custom') {
    const length = daysBetween(range.start, range.end) + 1;
    return { start: shiftDay(range.start, -length), end: shiftDay(range.end, -length) };
  }
  return periodBounds(plan.period, shiftDay(range.start, -1));
}

function spentIn(db, category, range, today) {
  return sum((db.transactions || []).filter((t) => t.type === 'expense' && t.category === category
    && t.date >= range.start && t.date <= range.end && t.date <= today), (t) => t.amountBase);
}

/** Mismos planes que muestra la pestaña Plan, incluidos los límites del formato anterior. */
export function planViews(db, today, { history = 0, name = '' } = {}) {
  const legacy = Object.entries(db.budgets || {}).map(([category, amount]) => ({
    id: `legacy:${category}`, kind: 'limit', category, amount, period: 'month', repeat: true, ...periodBounds('month', today),
  }));
  const wanted = norm(name || '').trim();
  return [...(db.plans || []), ...legacy]
    .filter((plan) => !wanted || norm(plan.kind === 'goal' ? plan.name : plan.category).includes(wanted))
    .map((plan) => {
      if (plan.kind === 'goal') {
        const saved = sum(plan.contributions || [], (c) => c.amount);
        const last = (plan.contributions || []).at(-1);
        return { tipo: 'meta', nombre: plan.name, objetivo: plan.amount, ahorrado: saved, falta: round(Math.max(0, plan.amount - saved)),
          avance: plan.amount ? Math.round(saved / plan.amount * 100) : 0, cumplida: saved >= plan.amount,
          aportes: (plan.contributions || []).length, ...(last ? { ultimoAporte: { fecha: last.date, monto: last.amount } } : {}) };
      }
      const range = limitOccurrence(plan, today);
      const used = spentIn(db, plan.category, range, today);
      const view = {
        tipo: 'limite', categoria: plan.category, limite: plan.amount, periodo: PLAN_PERIODS[plan.period] || plan.period,
        desde: range.start, hasta: range.end, gastado: used, disponible: round(plan.amount - used),
        avance: plan.amount ? Math.round(used / plan.amount * 100) : 0, excedido: used > plan.amount,
        seRenueva: Boolean(plan.repeat), terminado: !plan.repeat && today > range.end,
        diasRestantes: Math.max(0, daysBetween(today, range.end)),
      };
      if (history > 0 && plan.repeat) {
        const past = [];
        let previous = range;
        for (let i = 0; i < Math.min(history, 12); i++) {
          previous = previousRange(plan, previous);
          if (!plan.id.startsWith('legacy:') && previous.end < plan.start) break;
          past.push({ desde: previous.start, hasta: previous.end, gastado: spentIn(db, plan.category, previous, today) });
        }
        view.periodosAnteriores = past;
      }
      return view;
    });
}

// ---------- Resumen fijo ----------

function monthKey(date) { return date.slice(0, 7); }

function totalsByMonth(db, months) {
  const out = {};
  for (const t of db.transactions || []) {
    const key = monthKey(t.date);
    if (!months.includes(key)) continue;
    const row = out[key] ??= { ingresos: 0, gastos: 0 };
    row[t.type === 'income' ? 'ingresos' : 'gastos'] = round(row[t.type === 'income' ? 'ingresos' : 'gastos'] + t.amountBase);
  }
  return Object.fromEntries(months.map((m) => [m, out[m] || { ingresos: 0, gastos: 0 }]));
}

function lastMonths(today, count) {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  }).reverse();
}

function byCategory(transactions) {
  const map = new Map();
  for (const t of transactions) map.set(t.category, round((map.get(t.category) || 0) + t.amountBase));
  return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([categoria, total]) => ({ categoria, total }));
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Avisos calculados para que el asistente los mencione cuando vengan al caso. */
export function alerts(db, today) {
  const out = [];
  for (const card of (db.accounts || []).filter((a) => a.type === 'credito' && a.credit)) {
    const status = creditStatus(card, db.transfers || [], today, db.transactions || []);
    const st = status.statement;
    if (st?.pending > 0 && st.overdue) out.push({ tipo: 'pago_vencido', texto: `${card.name}: ${st.pending} ${card.currency} vencidos desde ${st.carriedDue && st.lateCarry ? st.carriedDue : st.dueDate}.` });
    else if (status.reminder) out.push({ tipo: 'pago_proximo', texto: `${card.name}: pagar ${status.reminder.pending} ${card.currency} antes del ${status.reminder.dueDate} (${status.reminder.daysLeft} días).` });
    if (status.overLimit) out.push({ tipo: 'sobrecupo', texto: `${card.name} supera el cupo por ${status.overLimit} ${card.currency}.` });
    if (status.needsStatement) out.push({ tipo: 'extracto_sin_confirmar', texto: `${card.name} hizo corte el ${status.lastCut} y falta confirmar el extracto.` });
  }
  for (const plan of planViews(db, today)) {
    if (plan.tipo !== 'limite' || plan.terminado) continue;
    if (plan.excedido) out.push({ tipo: 'limite_excedido', texto: `Límite de ${plan.categoria}: gastado ${plan.gastado} de ${plan.limite} (hasta ${plan.hasta}).` });
    else if (plan.avance >= 80) out.push({ tipo: 'limite_casi_agotado', texto: `Límite de ${plan.categoria} al ${plan.avance} % con ${plan.diasRestantes} días por delante.` });
  }
  // Gasto de la última semana que triplica lo habitual de su categoría en los 90 días anteriores
  const weekAgo = shiftDay(today, -7);
  const history = (db.transactions || []).filter((t) => t.type === 'expense' && !t.refundOf && t.date < weekAgo && t.date >= shiftDay(today, -97));
  for (const t of (db.transactions || []).filter((x) => x.type === 'expense' && !x.refundOf && x.date >= weekAgo && x.date <= today)) {
    const usual = history.filter((h) => h.category === t.category).map((h) => h.amountBase);
    if (usual.length >= 3 && t.amountBase > 3 * median(usual)) {
      out.push({ tipo: 'gasto_inusual', texto: `${t.description} (${t.date}) por ${t.amountBase}: más del triple de lo usual en ${t.category}.` });
    }
  }
  const soon = shiftDay(today, 3);
  for (const r of (db.recurring || []).filter((x) => x.active && x.nextDate > today && x.nextDate <= soon)) {
    out.push({ tipo: 'recurrente_proximo', texto: `${r.description}: ${r.amount} ${r.currency} el ${r.nextDate}.` });
  }
  return out.slice(0, 12);
}

/** Lo que el asistente recibe siempre: pequeño, exacto y suficiente para la mayoría de preguntas. */
export function panorama(db, today, categories) {
  const accountNames = names(db);
  const month = monthKey(today);
  const previousMonth = lastMonths(today, 2)[0];
  const dayOfMonth = Number(today.slice(8));
  const inMonth = (t, key) => monthKey(t.date) === key;
  const sameDayLastMonth = (t) => inMonth(t, previousMonth) && Number(t.date.slice(8)) <= dayOfMonth;
  const expenses = (db.transactions || []).filter((t) => t.type === 'expense');
  const income = (db.transactions || []).filter((t) => t.type === 'income');
  const cashAccounts = (db.accounts || []).filter((a) => a.type !== 'credito');
  return {
    hoy: today,
    monedaBase: db.settings.baseCurrency,
    categorias: { gasto: categories.expense, ingreso: categories.income },
    cuentas: cashAccounts.map((a) => ({
      nombre: a.name, tipo: a.type, moneda: a.currency, saldo: a.balance,
      ...(a.currency !== db.settings.baseCurrency ? { saldoEnMonedaBase: round(convertSync(a.balance, a.currency, db.settings.baseCurrency, db.rates)) } : {}),
      ...(a.id === db.settings.defaultAccountId ? { predeterminada: true } : {}),
    })),
    disponibleTotal: sum(cashAccounts, (a) => convertSync(a.balance, a.currency, db.settings.baseCurrency, db.rates)),
    tarjetasDeCredito: (db.accounts || []).filter((a) => a.type === 'credito' && a.credit).map((a) => cardView(a, db, today)),
    planes: planViews(db, today),
    mesActual: {
      mes: month,
      ingresos: sum(income.filter((t) => inMonth(t, month)), (t) => t.amountBase),
      gastos: sum(expenses.filter((t) => inMonth(t, month)), (t) => t.amountBase),
      gastosPorCategoria: byCategory(expenses.filter((t) => inMonth(t, month))),
      gastosMesPasadoAlMismoDia: sum(expenses.filter(sameDayLastMonth), (t) => t.amountBase),
    },
    ultimos12Meses: totalsByMonth(db, lastMonths(today, 12)),
    totalMovimientos: (db.transactions || []).length,
    primerMovimiento: (db.transactions || []).reduce((first, t) => (!first || t.date < first ? t.date : first), null),
    recurrentesActivos: (db.recurring || []).filter((r) => r.active).sort((a, b) => a.nextDate.localeCompare(b.nextDate)).slice(0, 12)
      .map((r) => ({ descripcion: r.description, tipo: r.type === 'income' ? 'ingreso' : 'gasto', monto: r.amount, moneda: r.currency,
        frecuencia: r.frequency, proxima: r.nextDate, ...(r.accountId && accountNames[r.accountId] ? { cuenta: accountNames[r.accountId] } : {}) })),
    listasCompartidas: (db.lists || []).map((l) => l.name),
    alertas: alerts(db, today),
    memoria: (db.assistant?.memory || []).map((m) => ({ id: m.id, dato: m.text })),
    movimientosRecientes: [...(db.transactions || [])].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, RECENT_ROWS).map((t) => txRow(t, accountNames)),
  };
}

// ---------- Herramientas de consulta ----------

const text = (description) => ({ type: 'string', description });
const number = (description) => ({ type: 'number', description });
const DATE = 'Fecha YYYY-MM-DD o "" si no aplica';
const object = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

const FILTERS = {
  desde: text(DATE), hasta: text(DATE),
  tipo: { type: 'string', enum: ['', 'gasto', 'ingreso'], description: '"" para ambos' },
  categoria: text('Categoría exacta o ""'), cuenta: text('Nombre de cuenta o tarjeta, o ""'),
  texto: text('Palabras a buscar en descripción o nota, o ""'), etiqueta: text('Etiqueta sin # o ""'),
};

function filterTransactions(db, args) {
  const account = args.cuenta ? findAccount(db, args.cuenta) : null;
  if (args.cuenta && !account) return { error: `No hay una cuenta llamada «${args.cuenta}».` };
  const words = norm(args.texto || '').split(/\s+/).filter(Boolean);
  const tag = norm(String(args.etiqueta || '').replace(/^#/, ''));
  const category = norm(args.categoria || '');
  const rows = (db.transactions || []).filter((t) => (!args.desde || t.date >= args.desde) && (!args.hasta || t.date <= args.hasta)
    && (!args.tipo || t.type === (args.tipo === 'ingreso' ? 'income' : 'expense'))
    && (!category || norm(t.category) === category)
    && (!account || t.accountId === account.id)
    && (!tag || (t.tags || []).includes(tag))
    && (!words.length || words.every((w) => norm(`${t.description} ${t.note || ''}`).includes(w)))
    && (!(args.montoMinimo > 0) || Math.abs(t.amountBase) >= args.montoMinimo)
    && (!(args.montoMaximo > 0) || Math.abs(t.amountBase) <= args.montoMaximo));
  return { rows };
}

function groupKey(t, by, accountNames) {
  switch (by) {
    case 'categoria': return t.category;
    case 'cuenta': return accountNames[t.accountId] || 'Sin cuenta';
    case 'mes': return monthKey(t.date);
    case 'dia': return t.date;
    case 'semana': {
      const date = new Date(parseDay(t.date));
      return shiftDay(t.date, -((date.getUTCDay() + 6) % 7));
    }
    case 'descripcion': return norm(t.description).trim() || 'Sin descripción';
    case 'etiqueta': return (t.tags || [])[0] || 'Sin etiqueta';
    default: return 'total';
  }
}

function grouped(rows, by, accountNames) {
  const groups = new Map();
  for (const t of rows) {
    const keys = by === 'etiqueta' && t.tags?.length ? t.tags : [groupKey(t, by, accountNames)];
    for (const key of keys) {
      const g = groups.get(key) || { grupo: by === 'descripcion' ? t.description : key, total: 0, cantidad: 0 };
      g.total = round(g.total + t.amountBase);
      g.cantidad++;
      groups.set(key, g);
    }
  }
  const list = [...groups.values()];
  return ['mes', 'dia', 'semana'].includes(by) ? list.sort((a, b) => a.grupo.localeCompare(b.grupo)) : list.sort((a, b) => b.total - a.total);
}

const GROUPS = { type: 'string', enum: ['ninguno', 'categoria', 'cuenta', 'mes', 'semana', 'dia', 'descripcion', 'etiqueta'] };

export const QUERY_TOOLS = [
  {
    name: 'buscar_movimientos',
    description: 'Lista movimientos (gastos e ingresos) con filtros. Úsala para ver compras concretas, buscar por comercio o revisar un día. Devuelve id, fecha, descripción, categoría, cuenta y montos. Los gastos de devoluciones son negativos.',
    parameters: object({ ...FILTERS, offset: number('Posición inicial, 0 en la primera página'),
      montoMinimo: number('Monto base mínimo o 0'), montoMaximo: number('Monto base máximo o 0'),
      orden: { type: 'string', enum: ['recientes', 'antiguos', 'mayor', 'menor'] }, limite: number('Cuántos devolver, máximo 60') }),
    run(db, args) {
      const { rows, error } = filterTransactions(db, args);
      if (error) return { error };
      const sorters = { recientes: (a, b) => b.date.localeCompare(a.date), antiguos: (a, b) => a.date.localeCompare(b.date),
        mayor: (a, b) => b.amountBase - a.amountBase, menor: (a, b) => a.amountBase - b.amountBase };
      const sorted = [...rows].sort(sorters[args.orden] || sorters.recientes);
      const limit = Math.min(MAX_ROWS, Math.max(1, Math.round(args.limite) || 20));
      const accountNames = names(db);
      const offset = Math.max(0, Math.trunc(args.offset) || 0);
      const page = sorted.slice(offset, offset + limit);
      return { encontrados: rows.length, sumaMontoBase: sum(rows, (t) => t.amountBase), monedaBase: db.settings.baseCurrency,
        desde: args.desde || null, hasta: args.hasta || null, mostrados: page.length, siguiente: offset + page.length < rows.length ? offset + page.length : null,
        movimientos: page.map((t) => txRow(t, accountNames)) };
    },
  },
  {
    name: 'totales',
    description: 'Suma movimientos en moneda base y los agrupa (por categoría, cuenta, mes, semana, día, comercio/descripción o etiqueta). Úsala para cualquier "cuánto gasté/recibí", rankings y tendencias.',
    parameters: object({ ...FILTERS, agrupar: GROUPS }),
    run(db, args) {
      const { rows, error } = filterTransactions(db, args);
      if (error) return { error };
      return { total: sum(rows, (t) => t.amountBase), cantidad: rows.length, grupos: grouped(rows, args.agrupar, names(db)).slice(0, 40) };
    },
  },
  {
    name: 'comparar_periodos',
    description: 'Compara dos rangos de fechas (por ejemplo este mes contra el anterior) con totales y diferencias por grupo.',
    parameters: object({ desdeA: text('Inicio del período A'), hastaA: text('Fin del período A'), desdeB: text('Inicio del período B'), hastaB: text('Fin del período B'),
      tipo: FILTERS.tipo, categoria: FILTERS.categoria, cuenta: FILTERS.cuenta, agrupar: GROUPS }),
    run(db, args) {
      const pick = (desde, hasta) => filterTransactions(db, { ...args, desde, hasta, texto: '', etiqueta: '' });
      const a = pick(args.desdeA, args.hastaA);
      const b = pick(args.desdeB, args.hastaB);
      if (a.error || b.error) return { error: a.error || b.error };
      const accountNames = names(db);
      const ga = new Map(grouped(a.rows, args.agrupar, accountNames).map((g) => [g.grupo, g.total]));
      const gb = new Map(grouped(b.rows, args.agrupar, accountNames).map((g) => [g.grupo, g.total]));
      const keys = [...new Set([...ga.keys(), ...gb.keys()])];
      const totalA = sum(a.rows, (t) => t.amountBase);
      const totalB = sum(b.rows, (t) => t.amountBase);
      return { periodoA: { desde: args.desdeA, hasta: args.hastaA, total: totalA }, periodoB: { desde: args.desdeB, hasta: args.hastaB, total: totalB },
        diferencia: round(totalA - totalB),
        grupos: keys.map((k) => ({ grupo: k, a: ga.get(k) || 0, b: gb.get(k) || 0, diferencia: round((ga.get(k) || 0) - (gb.get(k) || 0)) }))
          .sort((x, y) => Math.abs(y.diferencia) - Math.abs(x.diferencia)).slice(0, 30) };
    },
  },
  {
    name: 'extractos_tarjeta',
    description: 'Busca cortes por tarjeta y fecha. Usa fecha YYYY-MM-DD o YYYY-MM, o vacío para paginar el historial. Incluye cuotas, devoluciones y abonos.',
    parameters: object({ tarjeta: text('Nombre exacto'), fecha: text('Fecha o mes de corte, o vacío'), offset: number('Posición inicial de corte'), linea: number('Posición inicial de movimiento') }),
    run(db, args, { today }) {
      const card = db.accounts.find((a) => a.type === 'credito' && norm(a.name) === norm(args.tarjeta || ''));
      if (!card) return { error: 'Indica la tarjeta por su nombre.' };
      const status = creditStatus(card, db.transfers || [], today, db.transactions || []);
      const cycles = [...status.history, status.statement].filter((s) => s && s.cutDate <= today && s.cutDate.startsWith(args.fecha || '')).reverse();
      const offset = Math.max(0, Math.trunc(args.offset) || 0);
      const line = Math.max(0, Math.trunc(args.linea) || 0);
      const st = cycles[offset];
      const result = { tarjeta: card.name, moneda: card.currency, hasta: today, encontrados: cycles.length, siguiente: offset + 1 < cycles.length ? offset + 1 : null };
      if (!st) return { ...result, extracto: null };
      const entries = [...st.purchases.map((p) => ({ id: p.id, tipo: p.opening ? 'deuda inicial' : p.refundOf ? 'devolución' : p.statementCharge ? 'cargo' : p.count > 1 ? 'cuota' : 'compra',
        fecha: p.date, descripcion: p.description, monto: p.amount, cuota: p.number, cuotas: p.count })),
        ...st.postedPayments.map((p) => ({ id: p.id, tipo: 'abono durante el corte', fecha: p.date, monto: p.toAmount })),
        ...st.payments.map((p) => ({ id: p.id, tipo: 'abono aplicado después del corte', fecha: p.date, monto: p.toAmount }))];
      return { ...result, extracto: statementView(st), totalLineas: entries.length, movimientos: entries.slice(line, line + 30), siguienteLinea: line + 30 < entries.length ? line + 30 : null };
    },
  },
  {
    name: 'estado_tarjeta',
    description: 'Detalle de tarjetas de crédito: deuda, cupo, extracto actual con sus compras, cortes anteriores y próximos pagos estimados. Usa "" para todas.',
    parameters: object({ tarjeta: text('Nombre de la tarjeta o ""') }),
    run(db, args, { today }) {
      const cards = (db.accounts || []).filter((a) => a.type === 'credito' && a.credit);
      const chosen = args.tarjeta ? [findAccount(db, args.tarjeta, (a) => a.type === 'credito')].filter(Boolean) : cards;
      if (!chosen.length) return { error: cards.length ? `No hay una tarjeta llamada «${args.tarjeta}». Tarjetas: ${cards.map((c) => c.name).join(', ')}` : 'No hay tarjetas de crédito registradas.' };
      return { tarjetas: chosen.map((card) => cardView(card, db, today, { detail: true })) };
    },
  },
  {
    name: 'progreso_planes',
    description: 'Límites de gasto y metas de ahorro con su avance; con periodosAnteriores > 0 incluye lo gastado en períodos pasados de los límites que se renuevan.',
    parameters: object({ nombre: text('Categoría del límite o nombre de la meta, o "" para todos'), periodosAnteriores: number('0 a 12') }),
    run(db, args, { today }) {
      return { planes: planViews(db, today, { history: Math.max(0, Math.round(args.periodosAnteriores) || 0), name: args.nombre }) };
    },
  },
  {
    name: 'transferencias',
    description: 'Transferencias entre cuentas y abonos a tarjetas en un rango de fechas.',
    parameters: object({ desde: FILTERS.desde, hasta: FILTERS.hasta, cuenta: FILTERS.cuenta }),
    run(db, args) {
      const account = args.cuenta ? findAccount(db, args.cuenta) : null;
      if (args.cuenta && !account) return { error: `No hay una cuenta llamada «${args.cuenta}».` };
      const accountNames = names(db);
      const rows = (db.transfers || []).filter((tr) => (!args.desde || tr.date >= args.desde) && (!args.hasta || tr.date <= args.hasta)
        && (!account || tr.fromAccountId === account.id || tr.toAccountId === account.id))
        .sort((a, b) => b.date.localeCompare(a.date));
      return { encontradas: rows.length, transferencias: rows.slice(0, MAX_ROWS).map((tr) => ({
        id: tr.id, fecha: tr.date, tipo: tr.kind === 'creditPayment' ? 'abono a tarjeta' : 'transferencia',
        origen: tr.external ? 'Cuenta externa' : accountNames[tr.fromAccountId] || 'Cuenta eliminada', destino: accountNames[tr.toAccountId] || 'Cuenta eliminada',
        monto: tr.amount, moneda: tr.fromCurrency, montoDestino: tr.toAmount, monedaDestino: tr.toCurrency, descripcion: tr.description })) };
    },
  },
  {
    name: 'recurrentes',
    description: 'Todos los cobros e ingresos recurrentes, activos y pausados.',
    parameters: object({}),
    run(db) {
      const accountNames = names(db);
      return { recurrentes: (db.recurring || []).map((r) => ({ descripcion: r.description, tipo: r.type === 'income' ? 'ingreso' : 'gasto',
        monto: r.amount, moneda: r.currency, categoria: r.category, frecuencia: r.frequency, proxima: r.nextDate, activo: r.active,
        ...(r.accountId && accountNames[r.accountId] ? { cuenta: accountNames[r.accountId] } : {}) })) };
    },
  },
  {
    name: 'proyeccion_mes',
    description: 'Proyección del mes en curso: gasto e ingreso a la fecha, promedio diario, cierre estimado, recurrentes que faltan y pagos de tarjeta que vencen este mes.',
    parameters: object({}),
    run(db, _args, { today }) {
      const month = monthKey(today);
      const [y, m] = today.split('-').map(Number);
      const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const elapsed = Number(today.slice(8));
      const rows = (db.transactions || []).filter((t) => monthKey(t.date) === month && t.date <= today);
      const spent = sum(rows.filter((t) => t.type === 'expense'), (t) => t.amountBase);
      const earned = sum(rows.filter((t) => t.type === 'income'), (t) => t.amountBase);
      const base = db.settings.baseCurrency;
      const pending = (db.recurring || []).filter((r) => r.active && r.nextDate > today && monthKey(r.nextDate) === month)
        .map((r) => ({ descripcion: r.description, tipo: r.type === 'income' ? 'ingreso' : 'gasto', fecha: r.nextDate,
          montoBase: round(convertSync(r.amount, r.currency, base, db.rates)) }));
      const cardsDue = (db.accounts || []).filter((a) => a.type === 'credito' && a.credit).flatMap((card) => {
        const status = creditStatus(card, db.transfers || [], today, db.transactions || []);
        return [status.statement, ...status.upcoming].filter((st) => st && st.pending > 0 && monthKey(st.dueDate) === month)
          .map((st) => ({ tarjeta: card.name, vence: st.dueDate, pendiente: st.pending, moneda: card.currency }));
      });
      const daily = elapsed ? round(spent / elapsed) : 0;
      return { mes: month, diasTranscurridos: elapsed, diasDelMes: days, gastado: spent, ingresado: earned, promedioDiario: daily,
        cierreEstimadoGastos: round(daily * days), recurrentesPendientes: pending,
        recurrentesPendientesGasto: sum(pending.filter((r) => r.tipo === 'gasto'), (r) => r.montoBase),
        recurrentesPendientesIngreso: sum(pending.filter((r) => r.tipo === 'ingreso'), (r) => r.montoBase), pagosDeTarjetaEsteMes: cardsDue };
    },
  },
  {
    name: 'listas_compartidas',
    description: 'Listas para dividir gastos con otras personas: gastos, saldos de cada integrante y pagos sugeridos para quedar a paz. Usa "" para resumir todas.',
    parameters: object({ nombre: text('Nombre de la lista o ""') }),
    run(db, args) {
      const target = norm(args.nombre || '').trim();
      const lists = (db.lists || []).filter((l) => !target || norm(l.name).includes(target));
      if (!lists.length) return { error: target ? `No hay una lista llamada «${args.nombre}».` : 'No hay listas compartidas.' };
      return { listas: lists.map((l) => {
        // Los montos de las listas están en la moneda base
        const currency = db.settings.baseCurrency;
        const owed = balances(l);
        return { nombre: l.name, integrantes: l.members, moneda: currency,
          totalGastado: sum((l.expenses || []).filter((e) => !e.settlement), (e) => e.amount),
          saldos: Object.fromEntries(Object.entries(owed).map(([k, v]) => [k, round(v)])),
          pagosSugeridos: settlements(owed, currency).map((s) => ({ de: s.from, para: s.to, monto: s.amount })),
          ...(target ? { gastos: [...(l.expenses || [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_ROWS)
            .map((e) => ({ fecha: e.date, descripcion: e.description, monto: e.amount, pago: e.paidBy, participantes: e.participants, liquidacion: Boolean(e.settlement) })) } : {}) };
      }) };
    },
  },
];

/** Ejecuta una herramienta de consulta sobre una copia de los datos; los errores vuelven al modelo como texto. */
export function runQueryTool(name, args, db, context) {
  const tool = QUERY_TOOLS.find((t) => t.name === name);
  if (!tool) return { error: `Herramienta desconocida: ${name}` };
  try {
    return tool.run(db, args && typeof args === 'object' ? args : {}, context);
  } catch (error) {
    return { error: `No se pudo consultar: ${error.message}` };
  }
}
