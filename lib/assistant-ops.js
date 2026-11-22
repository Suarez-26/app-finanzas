// Cambios que el asistente puede proponer. Aquí solo se validan y se describen: nada se guarda
// hasta que la persona pulsa Confirmar (ver applyOperations en server.js).
import { norm } from './parser.js';
import { FALLBACK_RATES } from './rates.js';
import { PLAN_PERIODS } from '../public/plan-periods.js';
import { findAccount } from './assistant-tools.js';

const MAX_OPERATIONS = 10;
const LIMIT_PERIODS = ['week', 'fortnight', 'month', 'quarter', 'semester', 'year'];
const FREQUENCIES = { daily: 'cada día', weekly: 'cada semana', monthly: 'cada mes', yearly: 'cada año' };
const KINDS = ['gasto', 'ingreso', 'transferencia', 'abono_tarjeta', 'recurrente', 'limite', 'meta', 'aporte_meta', 'extracto', 'editar_movimiento', 'eliminar_movimiento'];

const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'number', description });
const OPERATION_FIELDS = {
  tipo: { type: 'string', enum: KINDS },
  descripcion: str('Descripción del movimiento o ""'),
  monto: num('Monto positivo; 0 si no aplica o no cambia'),
  moneda: str('Código ISO de 3 letras o "" para la moneda de la cuenta/base'),
  categoria: str('Categoría exacta de la lista o "" (automática / sin cambio)'),
  fecha: str('YYYY-MM-DD o "" para hoy / sin cambio'),
  cuenta: str('Cuenta o tarjeta de origen (gasto, ingreso, transferencia, abono), tarjeta del extracto, o ""'),
  cuentaDestino: str('Destino de transferencia (cuenta existente o nombre de bolsillo nuevo) o tarjeta a abonar, o ""'),
  cuotas: num('Cuotas de una compra con tarjeta de crédito (1 a 120); 0 si no aplica'),
  frecuencia: { type: 'string', enum: ['', 'daily', 'weekly', 'monthly', 'yearly'] },
  naturaleza: { type: 'string', enum: ['', 'gasto', 'ingreso'], description: 'Solo para recurrente' },
  periodo: { type: 'string', enum: ['', ...LIMIT_PERIODS], description: 'Solo para limite; "" = month' },
  nombre: str('Nombre de la meta (meta, aporte_meta) o ""'),
  movimientoId: str('id del movimiento a editar o eliminar (de buscar_movimientos o movimientosRecientes) o ""'),
  buscar: str('Descripción original a buscar si el movimiento es ambiguo. Deja movimientoId vacío para ofrecer candidatos.'),
  fechaBusqueda: str('Fecha original para filtrar los movimientos candidatos, o ""'),
  fechaCorte: str('Extracto: fecha de corte YYYY-MM-DD o ""'),
  fechaLimite: str('Extracto: fecha límite de pago YYYY-MM-DD o ""'),
  pagoMinimo: num('Extracto: pago mínimo; -1 si no lo informaron'),
  cargos: num('Extracto: intereses, cuota de manejo y otros cargos; 0 si no hay'),
};

export const PROPOSE_TOOL = {
  name: 'proponer_cambios',
  description: 'Prepara uno o varios cambios para que la persona los revise y confirme con un botón. No guarda nada. '
    + 'Tipos: gasto, ingreso, transferencia (entre cuentas o a un bolsillo nuevo), abono_tarjeta (pago a tarjeta de crédito, cuenta="externa" si se pagó desde fuera de Bolsillo), '
    + 'recurrente (cobro o ingreso periódico), limite (límite de gasto por categoría), meta (meta de ahorro nueva o nuevo objetivo), aporte_meta, '
    + 'extracto (confirmar el extracto de una tarjeta; monto = total facturado), editar_movimiento y eliminar_movimiento. '
    + 'Si devuelve un error, corrige los datos o pregunta a la persona.',
  parameters: {
    type: 'object', additionalProperties: false, required: ['operaciones'],
    properties: {
      operaciones: {
        type: 'array', description: `De 1 a ${MAX_OPERATIONS} cambios`,
        items: { type: 'object', additionalProperties: false, required: Object.keys(OPERATION_FIELDS), properties: OPERATION_FIELDS },
      },
    },
  },
};

/** Fecha legible para la persona que revisa la propuesta: «21 nov 2026». */
const show = (date) => new Date(date + 'T12:00:00Z').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('.', '');

const EXTERNAL = new Set(['externa', 'cuenta externa', 'externo', 'fuera de bolsillo']);

/**
 * Valida y describe los cambios propuestos sobre una copia de los datos.
 * Devuelve { ops } listo para el borrador, o { error } para que el modelo corrija o pregunte.
 */
export function stageOperations(rawOps, { db, today, categories, fmt, maxMoney, validDate }) {
  if (!Array.isArray(rawOps) || !rawOps.length) return { error: 'No hay cambios para proponer.' };
  if (rawOps.length > MAX_OPERATIONS) return { error: `Propón como máximo ${MAX_OPERATIONS} cambios a la vez.` };
  const base = db.settings.baseCurrency;
  const accounts = db.accounts || [];
  const cards = accounts.filter((a) => a.type === 'credito');
  const cash = accounts.filter((a) => a.type !== 'credito');
  const listNames = (pool) => pool.map((a) => a.name).join(', ') || 'ninguna';
  const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= maxMoney;
  const day = (value, fallback = today) => (value ? (validDate(value) ? value : null) : fallback);
  const currencyOf = (value, fallback) => {
    const code = String(value || '').trim().toUpperCase() || fallback;
    return Object.hasOwn(FALLBACK_RATES, code) ? code : null;
  };
  const defaultCash = accounts.find((a) => a.id === db.settings.defaultAccountId && a.type !== 'credito') || cash[0] || null;
  const pickCategory = (value, type) => {
    if (!value) return '';
    const list = type === 'income' ? categories.income : categories.expense;
    return list.find((c) => norm(c) === norm(value)) ?? null;
  };
  const goals = (db.plans || []).filter((p) => p.kind === 'goal');
  const findGoal = (name) => goals.find((g) => g.id === name || norm(g.name) === norm(name)) || goals.find((g) => norm(g.name).includes(norm(name)));
  const ops = [];

  for (const [index, op] of rawOps.entries()) {
    const n = index + 1;
    const fail = (message) => ({ error: `Cambio ${n} (${op?.tipo || 'sin tipo'}): ${message}` });
    if (!op || !KINDS.includes(op.tipo)) return fail('tipo no válido.');
    const description = String(op.descripcion || '').trim().slice(0, 120);
    let field, title, pool;
    const editing = ['editar_movimiento', 'eliminar_movimiento'].includes(op.tipo);
    if (editing && !op.movimientoId && (op.buscar || op.fechaBusqueda)) {
      field = 'movimientoId';
      title = 'Elige el movimiento';
      pool = db.transactions.filter((t) => (!op.fechaBusqueda || t.date === op.fechaBusqueda) && norm(t.description).includes(norm(op.buscar || '')) && !t.statementCharge);
    } else if (op.tipo === 'aporte_meta') {
      field = 'nombre';
      title = 'Elige la meta';
      pool = goals;
    } else if (['transferencia', 'abono_tarjeta', 'gasto', 'recurrente'].includes(op.tipo) && !EXTERNAL.has(norm(op.cuenta || '')) && !/^tarjeta(?: de cr[eé]dito)?$/i.test(op.cuenta || '')) {
      field = 'cuenta';
      title = 'Elige la cuenta de origen';
      pool = ['transferencia', 'abono_tarjeta'].includes(op.tipo) ? cash.filter((a) => a.id !== op.cuentaDestino && norm(a.name) !== norm(op.cuentaDestino || '')) : accounts;
    }
    if (pool) {
      const key = norm(String(op[field] || ''));
      const exact = pool.filter((e) => e.id === op[field] || (e.name && norm(e.name) === key));
      const candidates = exact.length ? exact : pool.filter((e) => !key || norm(e.name || '').includes(key));
      const missingSource = !key && ['transferencia', 'abono_tarjeta'].includes(op.tipo) && cash.length > 1;
      const select = editing || missingSource || (candidates.length > 1 && (key || op.tipo !== 'gasto' && op.tipo !== 'recurrente'));
      if (select && candidates.length) {
        if (candidates.length > 40) return fail('hay más de 40 coincidencias; precisa el nombre o la fecha.');
        const options = candidates.map((e) => ({ id: e.id, label: editing ? [e.description, e.date, accounts.find((a) => a.id === e.accountId)?.name || 'Sin cuenta', fmt(e.amount, e.currency)].join(' · ') : e.name }));
        ops.push({ kind: 'choice', field, options, raw: op, title, editAmount: op.tipo === 'editar_movimiento',
          detail: [op.tipo.replaceAll('_', ' '), description, op.monto ? fmt(op.monto, op.moneda || base) : '', op.cuentaDestino].filter(Boolean).join(' · ') });
        continue;
      }
    }

    if (op.tipo === 'gasto' || op.tipo === 'ingreso') {
      const type = op.tipo === 'ingreso' ? 'income' : 'expense';
      if (!positive(op.monto)) return fail('el monto debe ser mayor que cero.');
      const chooseCard = type === 'expense' && (/^(?:tarjeta(?: de credito)?|tc)$/.test(norm(String(op.cuenta || '').trim())) || (!op.cuenta && op.cuotas > 1));
      if (chooseCard && !cards.length) return fail('primero agrega una tarjeta de crédito.');
      const account = chooseCard ? null : op.cuenta ? findAccount(db, op.cuenta) : defaultCash;
      if (!chooseCard && op.cuenta && !account) return fail(`no existe la cuenta «${op.cuenta}». Cuentas: ${listNames(accounts)}.`);
      if (type === 'income' && account?.type === 'credito') return fail('un ingreso no puede ir a una tarjeta de crédito; para pagarla usa abono_tarjeta.');
      const currency = currencyOf(op.moneda, account?.currency || base);
      if (!currency) return fail(`moneda «${op.moneda}» no disponible.`);
      const category = pickCategory(op.categoria, type);
      if (category === null) return fail(`la categoría «${op.categoria}» no existe. Usa: ${(type === 'income' ? categories.income : categories.expense).join(', ')}.`);
      const date = day(op.fecha);
      if (!date) return fail('fecha inválida.');
      if (date > today) return fail('la fecha no puede ser futura; para algo que se repite usa recurrente.');
      const installments = Math.round(op.cuotas) || 1;
      if (installments < 1 || installments > 120 || (installments > 1 && !chooseCard && account?.type !== 'credito')) return fail('solo las compras con tarjeta de crédito pueden ir a cuotas (1 a 120).');
      ops.push({
        kind: type === 'income' ? 'income' : 'expense', description: description || category || (type === 'income' ? 'Ingreso' : 'Gasto'),
        amount: op.monto, currency, category, date, accountId: account?.id ?? null, installments,
        ...(chooseCard ? { chooseCard: true, useCardCurrency: !op.moneda, creditAction: 'purchase' } : {}),
        title: `${type === 'income' ? 'Ingreso' : account?.type === 'credito' ? 'Compra con tarjeta' : 'Gasto'} · ${description || category || 'sin descripción'}`,
        detail: [fmt(op.monto, currency), category || 'Categoría automática', chooseCard ? 'Tarjeta por elegir' : account?.name || 'Sin cuenta', show(date),
          installments > 1 ? `${installments} cuotas` : ''].filter(Boolean).join(' · '),
      });
      continue;
    }

    if (op.tipo === 'transferencia' || op.tipo === 'abono_tarjeta') {
      if (!positive(op.monto)) return fail('el monto debe ser mayor que cero.');
      const date = day(op.fecha);
      if (!date || date > today) return fail('la fecha debe ser hoy o anterior.');
      const destination = op.cuentaDestino ? findAccount(db, op.cuentaDestino) : null;
      const toCard = op.tipo === 'abono_tarjeta' || destination?.type === 'credito';
      if (toCard) {
        const card = destination?.type === 'credito' ? destination : null;
        if (!card) return fail(`indica la tarjeta a abonar. Tarjetas: ${listNames(cards)}.`);
        const external = EXTERNAL.has(norm(op.cuenta || ''));
        const from = external ? null : op.cuenta ? findAccount(db, op.cuenta, (a) => a.type !== 'credito') : defaultCash;
        if (!external && !from) return fail(`no existe la cuenta de origen «${op.cuenta}». Cuentas: ${listNames(cash)} o "externa".`);
        const currency = currencyOf(op.moneda, card.currency);
        if (!currency || (external && currency !== card.currency)) return fail(`el abono externo va en ${card.currency}.`);
        if (from && currency === from.currency && op.monto > from.balance) {
          return fail(`${from.name} tiene ${fmt(Math.max(0, from.balance), from.currency)}, no alcanza para abonar ${fmt(op.monto, currency)}. Pregunta desde qué cuenta pagó o si fue desde una cuenta externa.`);
        }
        ops.push({
          kind: 'cardPayment', amount: op.monto, currency, date, toAccountId: card.id, fromAccountId: from?.id ?? '__external__',
          title: `Abono a ${card.name}`, detail: [fmt(op.monto, currency), external ? 'Desde una cuenta externa' : `Desde ${from.name}`, show(date)].join(' · '),
        });
        continue;
      }
      const from = op.cuenta ? findAccount(db, op.cuenta, (a) => a.type !== 'credito') : defaultCash;
      if (!from) return fail(`no existe la cuenta de origen «${op.cuenta}». Cuentas: ${listNames(cash)}.`);
      const newPocket = !destination ? String(op.cuentaDestino || '').trim().slice(0, 40) : '';
      if (!destination && !newPocket) return fail('indica la cuenta de destino.');
      if (destination?.id === from.id) return fail('el origen y el destino deben ser distintos.');
      const currency = currencyOf(op.moneda, from.currency);
      if (!currency) return fail(`moneda «${op.moneda}» no disponible.`);
      ops.push({
        kind: 'transfer', amount: op.monto, currency, date, fromAccountId: from.id, description,
        ...(destination ? { toAccountId: destination.id } : { toAccountId: '__new__', toAccountName: newPocket }),
        title: `Transferencia a ${destination?.name || `${newPocket} (bolsillo nuevo)`}`,
        detail: [fmt(op.monto, currency), `Desde ${from.name}`, show(date)].join(' · '),
      });
      continue;
    }

    if (op.tipo === 'recurrente') {
      const type = op.naturaleza === 'ingreso' ? 'income' : 'expense';
      if (!positive(op.monto)) return fail('el monto debe ser mayor que cero.');
      if (!FREQUENCIES[op.frecuencia]) return fail('indica cada cuánto se repite (daily, weekly, monthly o yearly).');
      const date = day(op.fecha);
      if (!date || date < today) return fail('la primera fecha debe ser hoy o posterior.');
      const account = op.cuenta ? findAccount(db, op.cuenta) : defaultCash;
      if (op.cuenta && !account) return fail(`no existe la cuenta «${op.cuenta}». Cuentas: ${listNames(accounts)}.`);
      if (type === 'income' && account?.type === 'credito') return fail('un ingreso recurrente no puede ir a una tarjeta de crédito.');
      const currency = currencyOf(op.moneda, account?.currency || base);
      if (!currency) return fail(`moneda «${op.moneda}» no disponible.`);
      const category = pickCategory(op.categoria, type);
      if (category === null) return fail(`la categoría «${op.categoria}» no existe.`);
      ops.push({
        kind: 'recurring', type, description: description || category || 'Recurrente', amount: op.monto, currency, category, date,
        frequency: op.frecuencia, accountId: account?.id ?? null,
        title: `${type === 'income' ? 'Ingreso' : 'Pago'} recurrente · ${description || category}`,
        detail: [fmt(op.monto, currency), FREQUENCIES[op.frecuencia], `desde el ${show(date)}`, account?.name || 'Sin cuenta',
          date === today ? 'el primero se registra hoy' : ''].filter(Boolean).join(' · '),
      });
      continue;
    }

    if (op.tipo === 'limite') {
      const category = pickCategory(op.categoria, 'expense');
      if (!category) return fail(`indica una categoría de gasto existente: ${categories.expense.join(', ')}.`);
      if (!positive(op.monto)) return fail('el límite debe ser mayor que cero.');
      const period = op.periodo || 'month';
      const existing = (db.plans || []).find((p) => p.kind === 'limit' && p.category === category && p.period === period && p.repeat);
      const legacy = period === 'month' && Object.hasOwn(db.budgets || {}, category) ? db.budgets[category] : null;
      const previous = existing?.amount ?? legacy;
      ops.push({
        kind: 'limit', category, amount: op.monto, period, planId: existing?.id ?? null, previous: previous ?? null,
        title: `Límite de ${category}`,
        detail: `${previous != null ? `${fmt(previous, base)} → ` : ''}${fmt(op.monto, base)} por ${PLAN_PERIODS[period].toLowerCase()} · se renueva solo`,
      });
      continue;
    }

    if (op.tipo === 'meta') {
      const name = String(op.nombre || description).trim().slice(0, 60);
      if (!name) return fail('ponle un nombre a la meta.');
      if (!positive(op.monto)) return fail('el objetivo debe ser mayor que cero.');
      const existing = goals.find((g) => norm(g.name) === norm(name));
      ops.push({
        kind: 'goal', name, amount: op.monto, planId: existing?.id ?? null, previous: existing?.amount ?? null,
        title: existing ? `Nuevo objetivo para ${existing.name}` : `Meta de ahorro · ${name}`,
        detail: existing ? `${fmt(existing.amount, existing.currency || base)} → ${fmt(op.monto, base)}` : `Objetivo ${fmt(op.monto, base)}`,
      });
      continue;
    }

    if (op.tipo === 'aporte_meta') {
      const goal = op.nombre ? findGoal(op.nombre) : goals.length === 1 ? goals[0] : null;
      if (!goal) return fail(`indica una meta existente: ${goals.map((g) => g.name).join(', ') || 'no hay metas'}.`);
      if (!positive(op.monto)) return fail('el aporte debe ser mayor que cero.');
      const saved = goal.contributions.reduce((s, c) => s + c.amount, 0);
      ops.push({
        kind: 'contribution', planId: goal.id, amount: op.monto, title: `Aporte a ${goal.name}`,
        detail: `${fmt(op.monto, goal.currency || base)} · quedará en ${fmt(saved + op.monto, goal.currency || base)} de ${fmt(goal.amount, goal.currency || base)}`,
      });
      continue;
    }

    if (op.tipo === 'extracto') {
      const card = op.cuenta ? findAccount(db, op.cuenta, (a) => a.type === 'credito') : cards.length === 1 ? cards[0] : null;
      if (!card) return fail(`indica la tarjeta. Tarjetas: ${listNames(cards)}.`);
      if (!validDate(op.fechaCorte) || op.fechaCorte > today) return fail('la fecha de corte debe haber ocurrido (YYYY-MM-DD).');
      if (!validDate(op.fechaLimite) || op.fechaLimite <= op.fechaCorte) return fail('la fecha límite debe ser posterior al corte.');
      if (!(op.monto >= 0) || op.monto > maxMoney) return fail('indica el total facturado.');
      const minimum = op.pagoMinimo >= 0 ? op.pagoMinimo : null;
      if (minimum !== null && minimum > op.monto) return fail('el pago mínimo no puede superar el total.');
      const charges = op.cargos > 0 ? op.cargos : 0;
      if (charges > op.monto) return fail('los cargos no pueden superar el total.');
      ops.push({
        kind: 'statement', accountId: card.id, cutDate: op.fechaCorte, dueDate: op.fechaLimite, total: op.monto, minimum, charges,
        title: `Extracto de ${card.name}`,
        detail: [`Corte ${show(op.fechaCorte)}`, `vence ${show(op.fechaLimite)}`, `total ${fmt(op.monto, card.currency)}`,
          minimum !== null ? `mínimo ${fmt(minimum, card.currency)}` : '', charges ? `cargos ${fmt(charges, card.currency)}` : ''].filter(Boolean).join(' · '),
      });
      continue;
    }

    // editar_movimiento / eliminar_movimiento
    const tx = (db.transactions || []).find((t) => t.id === op.movimientoId);
    if (!tx) return fail('no encontré ese movimiento; búscalo con buscar_movimientos y usa su id.');
    if (tx.statementCharge) return fail('es el cargo de un extracto; para cambiarlo se edita el extracto (tipo extracto).');
    const label = `${tx.description} · ${fmt(tx.amount, tx.currency)} · ${show(tx.date)}`;
    if (op.tipo === 'eliminar_movimiento') {
      if ((db.transactions || []).some((t) => t.refundOf === tx.id)) return fail('tiene devoluciones vinculadas; primero hay que eliminarlas.');
      ops.push({ kind: 'txDelete', id: tx.id, title: 'Eliminar movimiento', detail: label });
      continue;
    }
    if (tx.refundOf) return fail('una devolución no se edita; se elimina y se registra de nuevo.');
    const changes = {};
    const shown = [];
    if (description && description !== tx.description) { changes.description = description; shown.push(`descripción «${description}»`); }
    if (op.monto > 0 && op.monto !== tx.amount) {
      if (!positive(op.monto)) return fail('monto inválido.');
      changes.amount = op.monto; shown.push(`monto ${fmt(op.monto, tx.currency)}`);
    }
    if (op.categoria) {
      const category = pickCategory(op.categoria, tx.type);
      if (!category) return fail(`la categoría «${op.categoria}» no existe.`);
      if (category !== tx.category) { changes.category = category; shown.push(`categoría ${category}`); }
    }
    if (op.fecha && op.fecha !== tx.date) {
      if (!validDate(op.fecha) || op.fecha > today) return fail('fecha inválida o futura.');
      changes.date = op.fecha; shown.push(`fecha ${show(op.fecha)}`);
    }
    if (op.cuenta) {
      const account = findAccount(db, op.cuenta);
      if (!account) return fail(`no existe la cuenta «${op.cuenta}».`);
      if (account.id !== tx.accountId) { changes.accountId = account.id; shown.push(`cuenta ${account.name}`); }
    }
    if (op.cuotas > 0 && Math.round(op.cuotas) !== (tx.installments || 1)) { changes.installments = Math.round(op.cuotas); shown.push(`${changes.installments} cuotas`); }
    if (!shown.length) return fail('no indica ningún cambio respecto al movimiento actual.');
    ops.push({ kind: 'txUpdate', id: tx.id, changes, title: `Corregir «${tx.description}»`, detail: `${label} → ${shown.join(', ')}` });
  }
  return { ops };
}
