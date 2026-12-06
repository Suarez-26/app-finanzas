// Servidor de la app de finanzas: API JSON + archivos estáticos + webhooks.
// Sin framework: solo módulos nativos de Node (>= 20).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { localStore } from './lib/storage.js';
import { createFirebaseBackend, createSupabaseBackend } from './lib/backends.js';
import {
  SECURITY_HEADERS, httpError, safeEqual, readBody, readJson,
  resolveClientIp, createRateLimiter, validateRequestOrigin, validateApiCsrf,
} from './lib/security.js';
import { FALLBACK_RATES, convertSync, formatMoney, createRatesService } from './lib/rates.js';
import { exportCsv as buildCsvExport, buildCsvImportPlan } from './lib/csv.js';
import {
  createDedupCache, verifyWebhookChallenge, verifyWebhookSignature,
  extractWhatsappMessages, sendWhatsappReply,
} from './lib/whatsapp.js';
import { createChatDraftStore } from './lib/chat-drafts.js';
import { loadDemoData } from './lib/demo.js';
// public/plan-periods.js se conserva intacto en public/ como módulo compartido entre cliente y servidor.
import { PLAN_PERIODS, periodBounds } from './public/plan-periods.js';
import { creditStatus, debtAtCut } from './lib/credit.js';
import { applyNotificationAccountFallback, createIngestDedupCache, matchRecurringPayment } from './lib/ingest-notifications.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* .env es opcional */ }

const { parseText, parseRecurringPayment, categorize, isoDate, norm, BANK_PACKAGES, EXPENSE_CATEGORIES, INCOME_CATEGORIES } = await import('./lib/parser.js');
const { parseWithAI, askAI, aiProviderName, summarizeChat, MAX_MEMORY_ITEMS, validMemory } = await import('./lib/ai.js');
const { stageOperations } = await import('./lib/assistant-ops.js');

const PORT = Number(process.env.PORT) || 3000;
const renderOrigin = process.env.RENDER_EXTERNAL_URL;
const configuredOrigin = process.env.APP_ORIGIN || renderOrigin;
const trustProxy = Boolean(renderOrigin || process.env.TRUST_PROXY === '1');
const HOST = process.env.HOST || (renderOrigin ? '0.0.0.0' : '127.0.0.1');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC = path.join(ROOT, 'public');
const backend = process.env.DATA_BACKEND || 'local';
if (!['local', 'firebase', 'supabase'].includes(backend)) throw new Error('DATA_BACKEND inválido: usa local, supabase o firebase');
// Con un backend en la nube hay inicio de sesión de la persona propietaria; en local, el servidor solo escucha en este equipo
const cloud = backend !== 'local';
const loopback = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const appOrigin = new URL(configuredOrigin || `http://localhost:${PORT}`);
if (appOrigin.href !== appOrigin.origin + '/') throw new Error('APP_ORIGIN debe contener solo el esquema, host y puerto');
if (!loopback && (!cloud || appOrigin.protocol !== 'https:')) throw new Error('El acceso por red requiere Supabase (o Firebase) y APP_ORIGIN con HTTPS');
if (appOrigin.protocol !== 'https:' && (!loopback || !['localhost', '127.0.0.1', '[::1]'].includes(appOrigin.hostname))) throw new Error('APP_ORIGIN debe usar HTTPS fuera de localhost');
if (!cloud && appOrigin.protocol === 'https:') throw new Error('El acceso mediante proxy HTTPS requiere Supabase o Firebase');
let ownerSession;
let store = localStore(DB_FILE);
if (cloud) {
  const options = { secure: appOrigin.protocol === 'https:', httpError, renderOrigin };
  ({ store, ownerSession } = backend === 'supabase' ? createSupabaseBackend(process.env, options) : await createFirebaseBackend(process.env, options));
}

// ---------- Almacenamiento ----------

const uid = () => crypto.randomBytes(8).toString('hex');
const DEFAULT_WIDGETS = ['resumen', 'cuentas', 'categorias', 'tendencia', 'presupuestos', 'recientes', 'recurrentes'];
const ACCOUNT_TYPES = ['efectivo', 'banco', 'billetera', 'tarjeta', 'bolsillo', 'credito'];
const defaultEfectivo = (currency = 'COP') => ({
  id: 'efectivo', name: 'Efectivo', type: 'efectivo', currency, balance: 0, createdAt: new Date().toISOString(),
});

function freshDb() {
  return {
    settings: { baseCurrency: 'COP', theme: 'auto', token: crypto.randomBytes(18).toString('base64url'), widgets: DEFAULT_WIDGETS, defaultAccountId: 'efectivo', customCategories: { expense: [], income: [] } },
    accounts: [defaultEfectivo('COP')],
    transfers: [],
    transactions: [],
    notificationReviews: [],
    budgets: {},
    plans: [],
    recurring: [],
    lists: [],
    rates: null,
    assistant: emptyAssistant(),
  };
}

/** Conversación guardada del asistente, su resumen, la memoria que la persona le pidió y el consumo por mes. */
function emptyAssistant() {
  return { threadId: 'initial', messages: [], summary: '', summarized: 0, memory: [], usage: {} };
}

function normalizeAssistant(saved) {
  const base = emptyAssistant();
  if (!saved || typeof saved !== 'object') return base;
  const messages = Array.isArray(saved.messages) ? saved.messages.filter((m) => m && typeof m.text === 'string') : [];
  return {
    messages,
    focus: saved.focus || null,
    threadId: saved.threadId || 'initial',
    lastCardFocus: saved.lastCardFocus || null,
    summary: typeof saved.summary === 'string' ? saved.summary : '',
    summarized: Number.isInteger(saved.summarized) ? Math.min(Math.max(0, saved.summarized), messages.length) : 0,
    memory: Array.isArray(saved.memory) ? saved.memory.filter((m) => m && typeof m.text === 'string' && m.id) : [],
    usage: saved.usage && typeof saved.usage === 'object' ? saved.usage : {},
  };
}

function hydrate(saved) {
  const initial = freshDb();
  if (!saved || !Array.isArray(saved.transactions) || !Array.isArray(saved.recurring) ||
      !Array.isArray(saved.lists) || !saved.settings || !saved.budgets) throw new Error('El archivo de datos no tiene el formato de Finanzas');
  const hadAccounts = Array.isArray(saved.accounts) && saved.accounts.length > 0;
  const accounts = hadAccounts ? saved.accounts : [defaultEfectivo(saved.settings.baseCurrency || 'COP')];
  const transfers = Array.isArray(saved.transfers) ? saved.transfers : [];
  const settings = {
    ...initial.settings,
    ...saved.settings,
    customCategories: {
      expense: Array.isArray(saved.settings?.customCategories?.expense) ? saved.settings.customCategories.expense : [],
      income: Array.isArray(saved.settings?.customCategories?.income) ? saved.settings.customCategories.income : [],
    },
  };
  if (!Array.isArray(saved.accounts) && Array.isArray(saved.settings?.widgets) && !settings.widgets.includes('cuentas')) {
    const idx = settings.widgets.indexOf('resumen');
    settings.widgets = [...settings.widgets];
    settings.widgets.splice(idx >= 0 ? idx + 1 : 0, 0, 'cuentas');
  }
  if (!accounts.some((a) => a.id === settings.defaultAccountId && a.type !== 'credito')) {
    settings.defaultAccountId = accounts.find((a) => a.id === 'efectivo' && a.type !== 'credito')?.id
      || accounts.find((a) => a.type !== 'credito')?.id || null;
  }
  const recurring = saved.recurring.map((rule) => normalizeRecurringSchedule(rule, saved.transactions));
  return { ...initial, ...saved, settings, accounts, transfers, recurring, plans: Array.isArray(saved.plans) ? saved.plans : [],
    notificationReviews: Array.isArray(saved.notificationReviews) ? saved.notificationReviews : [],
    assistant: normalizeAssistant(saved.assistant) };
}

const existing = await store.load();
const importFile = process.env.FINANZAS_RESTORE_FILE;
if (importFile && existing) throw new Error('La restauración solo se permite si el destino está vacío. Quita FINANZAS_RESTORE_FILE para iniciar.');
const imported = importFile ? JSON.parse(fs.readFileSync(importFile, 'utf8')) : null;
let db = existing ? hydrate(existing) : imported ? hydrate(imported.format === 'finanzas-backup-v1' ? imported.data : imported) : freshDb();
if (!existing) await store.save(db);

let dirty = false;
function save() { dirty = true; }
let pending = Promise.resolve();
function operation(fn, afterSave) {
  const task = pending.then(async () => {
    if (!store.needsLoad && store.checkFresh) await store.checkFresh();
    if (store.needsLoad) {
      const loaded = await store.load();
      db = loaded ? hydrate(loaded) : freshDb();
    }
    const before = structuredClone(db);
    dirty = false;
    try {
      const result = await fn();
      if (dirty) await store.save(db);
      afterSave?.(result);
      return result;
    } catch (e) {
      db = before;
      if (e.etagConflict) {
        const latest = await store.load();
        if (latest) db = hydrate(latest);
      }
      throw e;
    }
  });
  pending = task.catch(() => {});
  return task;
}

// ---------- Monedas ----------

const ratesService = createRatesService({
  getRatesState: () => db.rates,
  setRatesState: (next) => { db.rates = next; save(); },
  needsLoad: () => Boolean(store.needsLoad),
  runOperation: operation,
  httpError,
});
const ensureRates = (opts) => ratesService.ensureRates(opts);
const getRates = () => ratesService.getRates();
const convert = (amount, from, to) => ratesService.convert(amount, from, to);
const fmt = (n, cur = db.settings.baseCurrency) => formatMoney(n, cur);

// ---------- Dominio ----------

const MAX_MONEY = Number.MAX_SAFE_INTEGER / 100;
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

function resolveTransferDefaults(item, defaultAccountId) {
  const toAccountId = item.toAccountId || (!item.toAccountId && item.toAccountName ? '__new__' : '');
  const fromAccountId = item.fromAccountId || (toAccountId !== defaultAccountId ? (defaultAccountId || '') : '');
  return { fromAccountId, toAccountId };
}
function planAmount(value) {
  const amount = Math.round(Number(value) * 100) / 100;
  if (!(amount > 0 && amount <= MAX_MONEY)) throw httpError(400, 'Escribe un monto válido mayor que cero');
  return amount;
}

function buildPlan(input, previous) {
  const kind = previous?.kind || input.kind;
  const amount = planAmount(input.amount);
  const common = { id: previous?.id || uid(), kind, amount, currency: previous?.currency || db.settings.baseCurrency };
  if (kind === 'goal') {
    const name = String(input.name || '').trim().slice(0, 60);
    if (!name) throw httpError(400, 'Escribe un nombre para la meta');
    return { ...common, name, contributions: previous?.contributions || [] };
  }
  if (kind !== 'limit' || !allCategories().expense.includes(input.category)) throw httpError(400, 'Selecciona una categoría de gasto');
  if (!Object.hasOwn(PLAN_PERIODS, input.period) || !validDate(input.start)) throw httpError(400, 'Selecciona un período válido');
  const range = input.period === 'custom' ? { start: input.start, end: input.end } : periodBounds(input.period, input.start);
  if (!validDate(range.end) || range.end < range.start) throw httpError(400, 'La fecha final debe ser igual o posterior a la inicial');
  return { ...common, category: input.category, period: input.period, ...range, repeat: input.repeat === true };
}
const cleanTags = (tags) => [...new Set((Array.isArray(tags) ? tags : String(tags || '').split(/[\s,]+/))
  .map((t) => String(t).replace(/^#/, '').trim().toLowerCase()).filter(Boolean))].slice(0, 10);

/**
 * Cuenta de un movimiento. Un accountId vacío o nulo significa «sin cuenta», y uno que ya no existe
 * tampoco se reemplaza: la predeterminada solo se usa cuando no se indicó ninguna cuenta.
 * Con defaultId = null nunca se asigna la predeterminada.
 */
function resolveAccount(input, accounts = db.accounts, defaultId = db.settings.defaultAccountId) {
  if (!Array.isArray(accounts) || !accounts.length) return null;
  if (input && Object.hasOwn(input, 'accountId') && input.accountId !== undefined) {
    return accounts.find((a) => a.id === input.accountId) || null;
  }
  if (input?.account) {
    const target = norm(String(input.account));
    const byName = accounts.find((a) => norm(a.name) === target);
    if (byName) return byName;
  }
  if (defaultId === null) return null;
  return accounts.find((a) => a.id === defaultId && a.type !== 'credito') || accounts.find((a) => a.type !== 'credito') || null;
}

function applyTxAccount(tx, sign = 1) {
  if (!tx?.accountId || !Number.isFinite(tx.amountAccount)) return;
  const acc = db.accounts.find((a) => a.id === tx.accountId);
  if (!acc) return;
  const delta = (tx.type === 'income' ? 1 : -1) * tx.amountAccount * sign;
  acc.balance = Math.round((acc.balance + delta) * 100) / 100;
}

function allCategories(target = db) {
  const custom = target.settings?.customCategories || {};
  return {
    expense: [...EXPENSE_CATEGORIES, ...(Array.isArray(custom.expense) ? custom.expense : [])],
    income: [...INCOME_CATEGORIES, ...(Array.isArray(custom.income) ? custom.income : [])],
  };
}

function creditMoney(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_MONEY) throw httpError(400, `${label} no es válido`);
  return Math.round(amount * 100) / 100;
}

function creditConfig(input, previous) {
  const limit = creditMoney(input.limit ?? previous?.limit, 'El cupo');
  const cutDay = Number(input.cutDay ?? previous?.cutDay);
  const payDay = Number(input.payDay ?? previous?.payDay);
  const remindDays = Number(input.remindDays ?? previous?.remindDays ?? 3);
  if (limit <= 0) throw httpError(400, 'Escribe un cupo mayor que cero');
  if (![cutDay, payDay].every((day) => Number.isInteger(day) && day >= 1 && day <= 31)) {
    throw httpError(400, 'Los días de corte y pago deben estar entre 1 y 31');
  }
  if (!Number.isInteger(remindDays) || remindDays < 0 || remindDays > 30) throw httpError(400, 'El aviso debe programarse entre 0 y 30 días antes');
  const pastTerms = [...(previous?.pastTerms || [])];
  const today = isoDate(new Date());
  const cutIn = (monthIndex, day) => {
    const [y, m] = [Math.floor(monthIndex / 12), monthIndex % 12];
    return isoDate(new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())));
  };
  let before = previous && { cutDay: previous.cutDay, payDay: previous.payDay };
  // Si los días vigentes aún no produjeron ningún corte, fueron una edición provisional (p. ej. un error corregido el mismo día):
  // se descarta y el cambio se mide contra los días que de verdad rigieron el último corte
  if (before && pastTerms.length && cutIn(pastTerms.at(-1).through + 1, before.cutDay) > today) {
    const { cutDay: oldCut, payDay: oldPay } = pastTerms.pop();
    before = { cutDay: oldCut, payDay: oldPay };
  }
  if (before && (cutDay !== before.cutDay || payDay !== before.payDay)) {
    // El ciclo en curso conserva los días anteriores si su corte (con los días viejos o los nuevos) ya ocurrió:
    // así nunca aparece un corte que en realidad no pasó. El cambio rige desde el siguiente corte.
    const [year, month, day] = today.split('-').map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    const pending = (cut) => day < Math.min(cut, lastDay);
    const through = year * 12 + month - 1 - Number(pending(before.cutDay) && pending(cutDay));
    if (!pastTerms.length || through > pastTerms.at(-1).through) pastTerms.push({ through, cutDay: before.cutDay, payDay: before.payDay });
  }
  return { limit, cutDay, payDay, remindDays, pastTerms, openedAt: previous?.openedAt || (previous ? undefined : today),
    history: previous?.history || [], statement: previous?.statement || null };
}

/** Últimos 4 dígitos opcionales de una tarjeta, para reconocerla en las notificaciones del banco. */
function cardDigits(value) {
  const digits = String(value ?? '').trim();
  if (digits && !/^\d{4}$/.test(digits)) throw httpError(400, 'Escribe los últimos 4 dígitos de la tarjeta');
  return digits;
}

function accountView(account, date = isoDate(new Date())) {
  return { ...account, balanceBase: convertSync(account.balance, account.currency, db.settings.baseCurrency, db.rates),
    ...(account.type === 'credito' ? { creditStatus: creditStatus(account, db.transfers, date, db.transactions) } : {}) };
}

function canConfigureAsCredit(account) {
  const { id, type, balance } = account;
  return ['banco', 'tarjeta'].includes(type) && balance === 0 && id !== db.settings.defaultAccountId
    && !db.transactions.some((t) => t.accountId === id)
    && !db.transfers.some((t) => t.fromAccountId === id || t.toAccountId === id)
    && !db.recurring.some((r) => r.accountId === id);
}

// Orígenes válidos de un movimiento: el cliente no puede guardar cualquier valor en este campo
const TX_SOURCES = new Set(['manual', 'voz', 'csv', 'chat', 'recurrente', 'extracto', 'calendario', 'whatsapp', 'atajo', 'notificacion', 'widget', 'demo']);

async function buildTx(input, source = 'manual', previous) {
  const badAmountType = typeof input.amount === 'boolean' || (typeof input.amount === 'object' && input.amount !== null);
  const amount = badAmountType ? NaN : Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY) throw httpError(400, 'Escribe un monto válido mayor que 0.');
  const type = input.type === 'income' ? 'income' : 'expense';
  const currency = String(input.currency || db.settings.baseCurrency).toUpperCase();
  const description = String(input.description || '').trim().slice(0, 120);
  const cats = allCategories()[type];
  const category = cats.includes(input.category) ? input.category : categorize(description, type);
  // Las filas de un CSV solo llevan cuenta si el archivo la nombra
  const acc = source === 'csv' ? resolveAccount(input, db.accounts, null) : resolveAccount(input);
  if (input.creditAction === 'purchase' && acc?.type !== 'credito') throw httpError(400, 'Selecciona la tarjeta de crédito de la compra');
  if (acc?.type === 'credito' && type === 'income') throw httpError(400, 'Para pagar la tarjeta, registra un abono desde otra cuenta');
  const installments = Number(input.installments ?? 1);
  if (!Number.isInteger(installments) || installments < 1 || installments > 120 || (installments > 1 && acc?.type !== 'credito')) {
    throw httpError(400, 'Elige de 1 a 120 cuotas para una compra con tarjeta de crédito');
  }
  const date = validDate(input.date) ? input.date : isoDate(new Date());
  // La deuda de la tarjeta se mueve apenas se registra: una compra con fecha futura quedaría cobrada antes de existir
  if (acc?.type === 'credito' && date > isoDate(new Date())) throw httpError(400, 'La compra con tarjeta no puede tener fecha futura');
  const sameAmount = previous?.amount === amount && previous.currency === currency;
  let amountAccount = null;
  if (acc) {
    amountAccount = sameAmount && previous.accountId === acc.id && Number.isFinite(previous.amountAccount)
      ? previous.amountAccount : Math.round((await convert(amount, currency, acc.currency)) * 100) / 100;
    if (!Number.isFinite(amountAccount) || amountAccount > MAX_MONEY) throw httpError(400, 'El monto supera el máximo permitido');
  }
  const amountBase = sameAmount && Number.isFinite(previous.amountBase)
    ? previous.amountBase : Math.round((await convert(amount, currency, db.settings.baseCurrency)) * 100) / 100;
  if (!Number.isFinite(amountBase) || amountBase > MAX_MONEY) throw httpError(400, 'El monto supera el máximo permitido');
  return {
    id: uid(),
    type,
    amount,
    currency,
    amountBase,
    accountId: acc ? acc.id : null,
    installments,
    amountAccount,
    description: description || category,
    note: typeof input.note === 'string' ? input.note.trim().slice(0, 500) : '',
    category,
    date,
    tags: cleanTags(input.tags),
    source: TX_SOURCES.has(input.source) ? input.source : TX_SOURCES.has(source) ? source : 'manual',
    createdAt: previous ? previous.createdAt : new Date().toISOString(),
  };
}

function applyTransferBalances(tr, sign) {
  const from = db.accounts.find((a) => a.id === tr.fromAccountId);
  const to = db.accounts.find((a) => a.id === tr.toAccountId);
  if (from) from.balance = Math.round((from.balance - sign * tr.amount) * 100) / 100;
  if (to && !tr.includedInInitialDebt) to.balance = Math.round((to.balance + sign * tr.toAmount) * 100) / 100;
  const statement = tr.legacyCutDate && [to?.credit?.statement, ...(to?.credit?.history || [])].find((st) => st?.cutDate === tr.legacyCutDate);
  if (statement) {
    if (sign > 0 && statement.externalPaid < tr.toAmount) throw httpError(409, 'El saldo antiguo del extracto cambió');
    statement.externalPaid = Math.round((statement.externalPaid - sign * tr.toAmount) * 100) / 100;
  }
}

const STATEMENT_CHARGE_LOCKED = 'Este cargo viene del extracto de la tarjeta. Para cambiarlo o quitarlo, edita el extracto.';

function makeRefund(purchaseId, input, ledger = db.transactions) {
  const tx = ledger.find((item) => item.id === purchaseId);
  if (!tx || tx.type !== 'expense' || tx.refundOf || !db.accounts.some((a) => a.id === tx.accountId && a.type === 'credito')) {
    throw httpError(400, 'Elige una compra de esta tarjeta para la devolución');
  }
  if (tx.statementCharge) throw httpError(409, STATEMENT_CHARGE_LOCKED);
  const refunds = ledger.filter((item) => item.refundOf === tx.id);
  const left = (field) => Math.round((tx[field] + refunds.reduce((sum, r) => sum + r[field], 0)) * 100) / 100;
  const amount = creditMoney(input.amount, 'La devolución');
  const remaining = left('amount');
  if (!amount || amount > remaining) throw httpError(400, 'El monto supera el valor de la compra que queda por devolver');
  if (!validDate(input.date) || input.date < tx.date || input.date > isoDate(new Date())) throw httpError(400, 'Verifica la fecha de la devolución');
  const portion = (field) => -Math.round(left(field) * amount / remaining * 100) / 100;
  return { id: uid(), type: 'expense', refundOf: tx.id, description: `Devolución · ${tx.description}`, note: '', tags: [],
    accountId: tx.accountId, currency: tx.currency, category: tx.category, amount: -amount, amountAccount: portion('amountAccount'),
    amountBase: portion('amountBase'), date: input.date, createdAt: new Date().toISOString(), source: 'manual' };
}

/** Guarda o corrige el extracto de una tarjeta (lo usan la hoja del extracto y el asistente). No llama a save(). */
async function saveStatement(acc, input) {
  const { cutDate, dueDate, total, minimum, externalPaid, charges } = input || {};
  const now = isoDate(new Date());
  if (!validDate(cutDate) || cutDate > now || !validDate(dueDate) || dueDate <= cutDate) {
    throw httpError(400, 'El corte debe haber ocurrido y el vencimiento debe ser posterior al corte');
  }
  if (total == null || total === '') throw httpError(400, 'Escribe el total del extracto');
  const due = creditMoney(total, 'El total');
  const min = minimum == null || minimum === '' ? null : creditMoney(minimum, 'El pago mínimo');
  const saved = [...(acc.credit.history || []), acc.credit.statement].filter(Boolean);
  const prior = saved.find((st) => st.cutDate.slice(0, 7) === cutDate.slice(0, 7));
  const other = prior?.externalPaid || 0;
  if (externalPaid != null && creditMoney(externalPaid, 'El abono externo') !== other) {
    throw httpError(400, 'Usa Registrar abono y elige Cuenta externa para indicar la fecha del pago');
  }
  if (min !== null && min > due) throw httpError(400, 'El pago mínimo no puede superar el total');
  const fees = charges == null || charges === '' ? 0 : creditMoney(charges, 'Los intereses y cargos');
  if (fees > due) throw httpError(400, 'Los intereses y cargos no pueden superar el total del extracto');
  // Intereses, cuota de manejo y otros cargos del banco son gasto real: se registran como un movimiento de la tarjeta
  // con fecha del corte, para que la deuda coincida con el extracto y pagarlo no deje un saldo a favor inexistente.
  const oldCharge = db.transactions.find((t) => t.accountId === acc.id && t.statementCharge && t.statementCharge === (prior?.cutDate || cutDate));
  // Datos anteriores a este bloqueo: no se borra un cargo que tenga devoluciones, porque quedarían huérfanas
  if (oldCharge && db.transactions.some((t) => t.refundOf === oldCharge.id)) {
    throw httpError(409, 'El cargo de intereses de este extracto tiene devoluciones. Elimínalas antes de editar el extracto.');
  }
  const recorded = debtAtCut(acc, db.transfers, db.transactions, cutDate) - (oldCharge && oldCharge.date <= cutDate ? oldCharge.amountAccount : 0);
  const openedAt = acc.credit.openedAt || acc.createdAt?.slice(0, 10) || '';
  const gap = Math.round((due - fees - recorded) * 100) / 100;
  // Desde que la tarjeta está en Bolsillo su historia es completa: un total mayor que la deuda registrada
  // significa compras o cargos sin registrar. Para cortes anteriores a la apertura solo se avisa en la tarjeta.
  if (gap > 0 && cutDate >= openedAt) {
    throw httpError(400, `El total supera en ${fmt(gap, acc.currency)} la deuda registrada a ese corte (${fmt(Math.max(0, recorded), acc.currency)}). `
      + 'Registra las compras que faltan o escribe esa diferencia en Intereses y otros cargos.');
  }
  const snapshot = { transactions: structuredClone(db.transactions), balance: acc.balance };
  try {
    if (oldCharge) {
      applyTxAccount(oldCharge, -1);
      db.transactions = db.transactions.filter((t) => t !== oldCharge);
    }
    if (fees > 0) {
      const tx = await buildTx({ amount: fees, currency: acc.currency, accountId: acc.id, category: 'Finanzas', date: cutDate,
        description: `Intereses y cargos · ${acc.name}` }, 'extracto');
      tx.statementCharge = cutDate;
      db.transactions.push(tx);
      applyTxAccount(tx, 1);
    }
  } catch (e) {
    db.transactions = snapshot.transactions;
    acc.balance = snapshot.balance;
    throw e;
  }
  if (prior && prior.cutDate !== cutDate) {
    for (const tr of db.transfers) if (tr.toAccountId === acc.id && tr.legacyCutDate === prior.cutDate) tr.legacyCutDate = cutDate;
  }
  const statements = saved.filter((st) => st !== prior);
  statements.push({ cutDate, dueDate, total: due, minimum: min, externalPaid: other, ...(fees ? { charges: fees } : {}) });
  statements.sort((a, b) => a.cutDate.localeCompare(b.cutDate));
  acc.credit.statement = statements.pop();
  acc.credit.history = statements;
}

function createExternalPayment(b) {
  const card = db.accounts.find((a) => a.id === b.toAccountId && a.type === 'credito');
  if (!card || b.creditAction !== 'payment') throw httpError(400, 'Selecciona una tarjeta para el abono externo');
  if (!validDate(b.date) || b.date > isoDate(new Date())) throw httpError(400, 'Elige la fecha en que hiciste el abono');
  const amount = creditMoney(b.amount, 'El abono');
  if (!amount || (b.currency && b.currency !== card.currency)) throw httpError(400, 'Escribe el monto del abono en la moneda de la tarjeta');
  const includedInInitialDebt = b.includedInInitialDebt === true;
  const legacyCutDate = b.legacyCutDate || null;
  if (b.requestId) {
    if (!/^[0-9a-f]{32}$/.test(b.requestId)) throw httpError(400, 'Identificador de abono inválido');
    const existing = db.transfers.find((tr) => tr.id === b.requestId);
    if (existing) {
      if (existing.external && existing.toAccountId === card.id && existing.date === b.date && existing.amount === amount
        && existing.includedInInitialDebt === includedInInitialDebt && existing.legacyCutDate === legacyCutDate) return existing;
      throw httpError(409, 'Ya se guardó otro abono con este identificador');
    }
  }
  const statement = [card.credit.statement, ...(card.credit.history || [])].find((st) => st?.cutDate === legacyCutDate);
  if (legacyCutDate && (statement?.cutDate !== legacyCutDate || !(statement.externalPaid >= amount) || b.date <= legacyCutDate)) {
    throw httpError(409, 'Verifica el corte, la fecha y el monto del abono antiguo pendiente de fechar');
  }
  const tr = { id: b.requestId || uid(), kind: 'creditPayment', external: true, includedInInitialDebt, legacyCutDate,
    fromAccountId: null, toAccountId: card.id, amount, toAmount: amount, fromCurrency: card.currency, toCurrency: card.currency,
    date: b.date, description: `Abono externo a ${card.name}`, createdAt: new Date().toISOString() };
  applyTransferBalances(tr, 1);
  db.transfers.push(tr);
  return tr;
}

/** Mueve saldo entre dos cuentas. Con toAccountId «__new__» crea primero el bolsillo de destino. */
async function createTransfer(b, source = 'manual') {
  if (b.fromAccountId === '__external__') return createExternalPayment(b);
  const defaultFrom = (b.creditAction === 'payment' || b.toAccountId === db.settings.defaultAccountId) ? null : db.settings.defaultAccountId;
  const from = db.accounts.find((a) => a.id === (b.fromAccountId || defaultFrom));
  let to = db.accounts.find((a) => a.id === b.toAccountId);
  let createdTo = null;
  const newName = b.toAccountId === '__new__' ? String(b.toAccountName || '').trim().slice(0, 40) : '';
  if (!to && newName && from) {
    to = db.accounts.find((a) => norm(a.name) === norm(newName));
    if (!to) {
      createdTo = { id: uid(), name: newName, type: 'bolsillo', currency: from.currency, balance: 0, createdAt: new Date().toISOString() };
      to = createdTo;
    }
  }
  if (!from || !to) throw httpError(400, 'Para transferir indica una cuenta de origen y una de destino que existan');
  if (from.id === to.id) throw httpError(400, 'Elige dos cuentas diferentes');
  if (from.type === 'credito') throw httpError(400, 'El origen debe ser una cuenta con saldo, no una tarjeta de crédito');
  if (b.creditAction === 'payment' && to.type !== 'credito') throw httpError(400, 'Selecciona la tarjeta de crédito que vas a abonar');
  const badAmountType = typeof b.amount === 'boolean' || (typeof b.amount === 'object' && b.amount !== null);
  const rawAmount = badAmountType ? NaN : Number(b.amount);
  if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > MAX_MONEY) throw httpError(400, 'Escribe un monto válido mayor que 0.');
  const srcCurrency = String(b.currency || from.currency).toUpperCase();
  const amount = Math.round((await convert(rawAmount, srcCurrency, from.currency)) * 100) / 100;
  const toAmount = Math.round((await convert(rawAmount, srcCurrency, to.currency)) * 100) / 100;
  if (amount <= 0 || toAmount <= 0) throw httpError(400, 'El monto es demasiado pequeño para convertirlo a la moneda destino');
  if (!Number.isFinite(amount) || !Number.isFinite(toAmount) || amount > MAX_MONEY || toAmount > MAX_MONEY) {
    throw httpError(400, 'El monto supera el máximo permitido');
  }
  const date = validDate(b.date) ? b.date : isoDate(new Date());
  if (to.type === 'credito') {
    // Un abono baja la deuda de inmediato: no puede ser futuro ni salir de dinero que la cuenta no tiene.
    // Las notificaciones del banco ya confirman el débito, así que se registran aunque el saldo en Bolsillo esté desactualizado.
    if (date > isoDate(new Date())) throw httpError(400, 'Elige la fecha en que hiciste el abono');
    if (source !== 'notificacion' && amount > from.balance) {
      throw httpError(400, `${from.name} tiene ${fmt(Math.max(0, from.balance), from.currency)}. Registra primero el ingreso o elige otra cuenta para abonar ${fmt(amount, from.currency)}.`);
    }
  }
  const tr = {
    id: uid(),
    fromAccountId: from.id,
    toAccountId: to.id,
    amount,
    fromCurrency: from.currency,
    toAmount,
    toCurrency: to.currency,
    ...(to.type === 'credito' ? { kind: 'creditPayment' } : {}),
    description: String(b.description || (to.type === 'credito' ? `Abono a ${to.name}` : `Transferencia de ${from.name} a ${to.name}`)).trim().slice(0, 120),
    date,
    createdAt: new Date().toISOString(),
  };
  if (createdTo) db.accounts.push(createdTo);
  applyTransferBalances(tr, 1);
  db.transfers.push(tr);
  return tr;
}

/** Guarda gastos, ingresos y transferencias de una sola vez: si algo falla, no se guarda nada. */
async function addTransactions(items, source) {
  const snap = {
    accounts: structuredClone(db.accounts),
    transfers: structuredClone(db.transfers),
    transactions: structuredClone(db.transactions),
    recurring: structuredClone(db.recurring),
  };
  try {
    const built = [];
    for (const it of items) {
      if (it?.recurringId) {
        const { transaction } = await recordRecurringPayment(it.recurringId, {
          dueDate: it.recurringDueDate, date: it.date, amount: it.amount, currency: it.currency,
          installments: it.installments,
          ...(it.recurringAccountId !== undefined ? { accountId: it.recurringAccountId } : {}),
        });
        built.push(transaction);
        continue;
      }
      if (it?.type === 'transfer') { built.push(await createTransfer(it, source)); continue; }
      const tx = await buildTx(it, source);
      db.transactions.push(tx);
      applyTxAccount(tx, 1);
      built.push(tx);
    }
    save();
    return built;
  } catch (e) {
    db.accounts = snap.accounts;
    db.transfers = snap.transfers;
    db.transactions = snap.transactions;
    db.recurring = snap.recurring;
    throw e;
  }
}

function advance(date, frequency, anchor = date) {
  const [y, m, d] = date.split('-').map(Number);
  if (frequency === 'daily') return isoDate(new Date(y, m - 1, d + 1));
  if (frequency === 'weekly') return isoDate(new Date(y, m - 1, d + 7));
  const targetYear = frequency === 'yearly' ? y + 1 : y;
  const targetMonth = frequency === 'yearly' ? m - 1 : m;
  const last = new Date(targetYear, targetMonth + 1, 0).getDate();
  return isoDate(new Date(targetYear, targetMonth, Math.min(Number(anchor.slice(8)), last)));
}

function normalizeRecurringSchedule(rule, transactions) {
  if (rule.anchorDate || !validDate(rule.nextDate)) return rule;
  const anchorDate = transactions.reduce((first, t) => t.recurringId === rule.id && validDate(t.date) && t.date < first ? t.date : first, rule.nextDate);
  if (rule.frequency !== 'monthly' && rule.frequency !== 'yearly') return { ...rule, anchorDate };
  const [year, nextMonth] = rule.nextDate.split('-').map(Number);
  const month = rule.frequency === 'yearly' ? Number(anchorDate.slice(5, 7)) : nextMonth;
  const day = Math.min(Number(anchorDate.slice(8)), new Date(year, month, 0).getDate());
  return { ...rule, anchorDate, nextDate: isoDate(new Date(year, month - 1, day)) };
}

async function buildRecurring(input, previous) {
  const fields = { ...previous, ...input };
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(fields.frequency)) throw httpError(400, 'Elige cada cuánto se repite: diario, semanal, mensual o anual.');
  const nextDate = fields.nextDate ?? isoDate(new Date());
  if (!validDate(nextDate)) throw httpError(400, 'Elige una próxima fecha válida.');
  if (fields.accountId && !db.accounts.some((a) => a.id === fields.accountId)) throw httpError(400, 'Elige una cuenta disponible.');
  if (!Object.hasOwn(FALLBACK_RATES, String(fields.currency || db.settings.baseCurrency).toUpperCase())) throw httpError(400, 'Elige una moneda disponible.');
  if (previous && nextDate !== previous.nextDate && db.transactions.some((t) => t.recurringId === previous.id && (t.recurringDueDate || t.date) === nextDate)) {
    throw httpError(409, 'Ya hay un movimiento para esa fecha programada.');
  }
  const tx = await buildTx({ ...fields, date: undefined });
  const sameSchedule = previous && nextDate === previous.nextDate && fields.frequency === previous.frequency;
  return {
    id: previous?.id ?? uid(), type: tx.type, amount: tx.amount, currency: tx.currency, description: tx.description,
    category: tx.category, tags: tx.tags, accountId: tx.accountId, frequency: fields.frequency, nextDate,
    anchorDate: sameSchedule ? previous.anchorDate : nextDate, active: typeof input.active === 'boolean' ? input.active : previous?.active ?? true,
  };
}

/** accountId (opcional) es la cuenta que de verdad pagó, por ejemplo la que informa una notificación; sin ella se usa la del recurrente. */
async function markRecurringPaid(rule, { dueDate, date = isoDate(new Date()), amount = rule.amount, currency = rule.currency, accountId, installments = 1 }) {
  if (!validDate(dueDate)) throw httpError(400, 'Indica la fecha programada.');
  const previous = db.transactions.find((t) => t.recurringId === rule.id && (t.recurringDueDate || t.date) === dueDate);
  if (previous) return { rule, transaction: previous };
  if (!rule.active) throw httpError(409, 'Reanuda el recurrente antes de registrarlo.');
  if (dueDate !== rule.nextDate) throw httpError(409, 'Cambió la próxima fecha. Actualiza el recurrente antes de registrar el pago.');
  const today = isoDate(new Date());
  if (dueDate > today) throw httpError(409, 'Puedes registrar el pago a partir de la fecha programada.');
  if (!validDate(date) || date > today) throw httpError(400, 'Elige una fecha de pago válida, hasta hoy.');
  if (!Object.hasOwn(FALLBACK_RATES, currency)) throw httpError(400, 'Elige una moneda disponible.');
  const tx = await buildTx({ ...rule, amount, currency, date, installments, ...(accountId !== undefined ? { accountId } : {}) }, 'recurrente');
  tx.recurringId = rule.id;
  tx.recurringDueDate = dueDate;
  db.transactions.push(tx);
  applyTxAccount(tx, 1);
  rule.nextDate = advance(dueDate, rule.frequency, rule.anchorDate || dueDate);
  save();
  return { rule, transaction: tx };
}

function recordRecurringPayment(id, payment) {
  const rule = db.recurring.find((r) => r.id === id);
  if (!rule) throw httpError(404, 'Ese recurrente ya no existe.');
  return markRecurringPaid(rule, payment);
}

const chatDrafts = createChatDraftStore({ ttlMs: 15 * 60 * 1000, maxEntries: 100 });

function stageChatDraft(proposal, snapshot, today, categories = allCategories(snapshot)) {
  return chatDrafts.stage(proposal, snapshot, today, {
    categories,
    categorize,
    resolveAccount,
    validDate,
    isoDate,
    maxMoney: MAX_MONEY,
  });
}

/** Límite mensual que se renueva para una categoría (el que crea el asistente). */
function monthlyLimit(category, period = 'month') {
  return db.plans.find((p) => p.kind === 'limit' && p.category === category && p.period === period && p.repeat);
}

/** Crea o actualiza un límite que se renueva en Plan; si existía en el formato antiguo, lo reemplaza. */
function setLimit(category, amount, period) {
  const existing = monthlyLimit(category, period);
  if (existing) {
    Object.assign(existing, { amount: planAmount(amount) });
  } else {
    db.plans.push(buildPlan({ kind: 'limit', category, amount, period, start: isoDate(new Date()), repeat: true }));
  }
  if (period === 'month') delete db.budgets[category];
}

/** Guarda la programación de un recurrente propuesto en el chat. */
function addRecurringRule(id, item) {
  if (db.recurring.some((r) => r.id === id)) return;
  const rule = {
    id, description: item.description, amount: item.amount, currency: item.currency, category: item.category || categorize(item.description, item.type || 'expense'),
    type: item.type || 'expense', tags: [], frequency: item.frequency, nextDate: item.date, anchorDate: item.date, active: true,
    accountId: item.accountId ?? null,
  };
  db.recurring.push(rule);
}

/**
 * Aplica los cambios que el asistente propuso y la persona confirmó. Todo o nada: si un cambio falla
 * (por ejemplo, porque los datos cambiaron desde la propuesta), se deshacen los anteriores.
 */
async function applyOperations(draft, id) {
  const keys = ['accounts', 'transfers', 'transactions', 'plans', 'recurring', 'budgets'];
  const snapshot = Object.fromEntries(keys.map((key) => [key, structuredClone(db[key])]));
  try {
    for (const [index, op] of draft.ops.entries()) {
      const opId = id.slice(0, 30) + String(index).padStart(2, '0');
      try {
        if (op.kind === 'recurringPayment') {
          const { transaction } = await recordRecurringPayment(op.recurringId, {
            dueDate: op.recurringDueDate, date: op.date, amount: op.amount, currency: op.currency,
          });
          op.id = transaction.id;
        } else if (op.kind === 'expense' || op.kind === 'income') {
          const tx = await buildTx({ type: op.kind, amount: op.amount, currency: op.currency, description: op.description,
            category: op.category || undefined, date: op.date, accountId: op.accountId, installments: op.installments }, 'chat');
          tx.id = opId;
          db.transactions.push(tx);
          applyTxAccount(tx, 1);
        } else if (op.kind === 'transfer') {
          await createTransfer({ fromAccountId: op.fromAccountId, toAccountId: op.toAccountId, toAccountName: op.toAccountName,
            amount: op.amount, currency: op.currency, date: op.date, description: op.description || undefined }, 'chat');
        } else if (op.kind === 'cardPayment') {
          await createTransfer({ fromAccountId: op.fromAccountId, toAccountId: op.toAccountId, amount: op.amount, currency: op.currency,
            date: op.date, creditAction: 'payment' }, 'chat');
        } else if (op.kind === 'recurring') {
          addRecurringRule(opId, op);
        } else if (op.kind === 'limit') {
          const current = monthlyLimit(op.category, op.period)?.amount ?? (op.period === 'month' ? db.budgets[op.category] ?? null : null);
          if (current !== op.previous && current !== op.amount) throw httpError(409, `Cambió el límite de ${op.category}. Pide una propuesta nueva.`);
          setLimit(op.category, op.amount, op.period);
        } else if (op.kind === 'goal') {
          const existing = op.planId ? db.plans.find((p) => p.id === op.planId && p.kind === 'goal') : null;
          if (op.planId && !existing) throw httpError(409, 'Esa meta ya no existe.');
          if (existing) existing.amount = planAmount(op.amount);
          else db.plans.push(buildPlan({ kind: 'goal', name: op.name, amount: op.amount }));
        } else if (op.kind === 'contribution') {
          const goal = db.plans.find((p) => p.id === op.planId && p.kind === 'goal');
          if (!goal) throw httpError(409, 'Esa meta ya no existe.');
          const value = planAmount(op.amount);
          if (goal.contributions.reduce((s, c) => s + c.amount, 0) + value > MAX_MONEY) throw httpError(400, 'El aporte supera el monto permitido');
          const now = new Date();
          goal.contributions.push({ amount: value, date: isoDate(now), createdAt: now.toISOString() });
        } else if (op.kind === 'statement') {
          const card = db.accounts.find((a) => a.id === op.accountId && a.type === 'credito');
          if (!card) throw httpError(409, 'Esa tarjeta ya no existe.');
          await saveStatement(card, { cutDate: op.cutDate, dueDate: op.dueDate, total: op.total, minimum: op.minimum, charges: op.charges });
        } else if (op.kind === 'txUpdate') {
          await updateTransaction(op.id, op.changes);
        } else if (op.kind === 'txDelete') {
          removeTransaction(op.id);
        } else {
          throw httpError(400, 'Cambio desconocido');
        }
      } catch (error) {
        error.message = `${op.title}: ${error.message}`;
        throw error;
      }
    }
    save();
  } catch (error) {
    for (const key of keys) db[key] = snapshot[key];
    throw error;
  }
}

// ---------- Conversación guardada del asistente ----------

const CHAT_KEEP = 60;     // mensajes que se conservan para mostrar
const CHAT_WINDOW = 16;   // mensajes recientes que recibe el modelo; los anteriores van resumidos
const DRAFT_STATUS = { saved: 'confirmada y guardada', discarded: 'descartada', expired: 'vencida' };
let summarizing = false;

function setDraftStatus(draftId, status) {
  const message = db.assistant.messages.find((m) => m.draft?.id === draftId);
  if (!message) return false;
  message.draftStatus = status;
  return true;
}

/** Mensajes recientes para el modelo; una propuesta se resume con su estado para entender «sí, guárdalo». */
function assistantHistory(assistant) {
  return assistant.messages.slice(assistant.summarized).slice(-CHAT_WINDOW).map((m) => {
    if (!m.draft) return { role: m.role, text: m.text };
    const status = DRAFT_STATUS[m.draftStatus] || (chatDrafts.has(m.draft.id) ? 'pendiente de que la persona pulse Confirmar' : DRAFT_STATUS.expired);
    const changes = (m.draft.ops || m.draft.items || m.draft.budgets || []).map((op) => {
      const label = op.title || op.description || op.category;
      if (op.chooseCard) return label + ' (tarjeta por elegir)';
      return op.creditAction === 'purchase' && op.account ? label + ' (' + op.account + ')' : label;
    }).join('; ');
    return { role: m.role, text: `${m.text}\n[Propuesta ${status}: ${changes}]` };
  });
}

function assistantView() {
  const month = isoDate(new Date()).slice(0, 7);
  const { messages, memory, usage, summary } = db.assistant;
  return {
    messages: messages.map((m) => (m.draft && !m.draftStatus && !chatDrafts.has(m.draft.id) ? { ...m, draftStatus: 'expired' } : m)),
    memory, usage: usage[month] || null, summarized: Boolean(summary), provider: aiProviderName(),
  };
}

/** Guarda la pregunta y la respuesta, aplica lo que el asistente recordó u olvidó y suma el consumo del mes. */
function recordExchange(question, payload, result) {
  const assistant = db.assistant;
  if (payload.focus) {
    if (assistant.focus?.cardId && assistant.focus.status !== 'pending') assistant.lastCardFocus = assistant.focus;
    assistant.focus = payload.focus;
    if (payload.focus.cardId && payload.focus.status !== 'pending') assistant.lastCardFocus = payload.focus;
  }
  const at = new Date().toISOString();
  const notes = [];
  for (const id of result.memory?.remove || []) {
    const item = assistant.memory.find((m) => m.id === id);
    if (item) { notes.push(`Olvidé: ${item.text}`); assistant.memory = assistant.memory.filter((m) => m.id !== id); }
  }
  for (const item of result.memory?.add || []) {
    if (assistant.memory.length >= MAX_MEMORY_ITEMS) break;
    assistant.memory.push({ ...item, at });
    notes.push(`Recordé: ${item.text}`);
  }
  assistant.messages.push({ id: uid(), role: 'user', text: question, at });
  assistant.messages.push({ id: uid(), role: 'assistant', text: payload.answer, at, engine: payload.engine,
    ...(payload.focus ? { focus: payload.focus } : {}), ...(payload.suggestions ? { suggestions: payload.suggestions } : {}),
    ...(payload.warning ? { warning: payload.warning } : {}), ...(payload.draft ? { draft: payload.draft } : {}), ...(notes.length ? { memoryNotes: notes } : {}) });
  const overflow = assistant.messages.length - CHAT_KEEP;
  if (overflow > 0) {
    assistant.messages.splice(0, overflow);
    assistant.summarized = Math.max(0, assistant.summarized - overflow);
  }
  if (result.usage) {
    const month = at.slice(0, 7);
    const row = assistant.usage[month] ||= { preguntas: 0, tokensEntrada: 0, tokensSalida: 0, segundos: 0 };
    row.preguntas++;
    row.tokensEntrada += result.usage.inputTokens;
    row.tokensSalida += result.usage.outputTokens;
    row.segundos = Math.round((row.segundos + result.usage.ms / 1000) * 10) / 10;
    for (const key of Object.keys(assistant.usage).sort().slice(0, -12)) delete assistant.usage[key];
  }
  save();
  return notes;
}

/** Cuando se acumulan muchos mensajes sin resumir, la parte antigua se resume en segundo plano. */
async function summarizeOldMessages() {
  const assistant = db.assistant;
  if (summarizing || assistant.messages.length - assistant.summarized <= CHAT_WINDOW + 8) return;
  summarizing = true;
  try {
    const upto = assistant.messages.length - CHAT_WINDOW;
    const chunk = assistant.messages.slice(assistant.summarized, upto).map(({ role, text }) => ({ role, text }));
    const boundary = assistant.messages[upto - 1].id;
    const text = await summarizeChat(assistant.summary, chunk);
    if (!text) return;
    await operation(() => {
      const index = db.assistant.messages.findIndex((m) => m.id === boundary);
      if (index < 0) return;
      db.assistant.summary = text;
      db.assistant.summarized = index + 1;
      save();
    });
  } catch (error) {
    console.warn('[ia] no se pudo resumir la conversación:', error.message);
  } finally {
    summarizing = false;
  }
}

function applyCardChoices(draft, choices, amounts) {
  const rows = draft.items || draft.ops || [];
  for (const [index, row] of rows.entries()) {
    if (row.kind === 'choice') {
      const option = row.options.find((o) => o.id === choices?.[index]);
      if (!option) throw httpError(400, row.title);
      const raw = { ...row.raw, [row.field]: option.id };
      if (row.editAmount && amounts && Object.hasOwn(amounts, index)) {
        raw.monto = amounts[index];
        if (!Number.isFinite(raw.monto) || raw.monto <= 0) throw httpError(400, 'Escribe un monto válido.');
      }
      const result = stageOperations([raw], { db, today: isoDate(new Date()), categories: allCategories(), fmt, maxMoney: MAX_MONEY, validDate });
      if (!result.ops || result.ops[0].kind === 'choice') throw httpError(409, result.error || 'Revisa la selección.');
      rows[index] = result.ops[0];
      continue;
    }
    if (!row.chooseCard) continue;
    const card = db.accounts.find((a) => a.type === 'credito' && a.id === choices?.[index]);
    if (!card) throw httpError(400, 'Elige una tarjeta de crédito disponible para cada compra.');
    row.accountId = card.id;
    row.account = card.name;
    if (row.useCardCurrency) row.currency = card.currency;
    if (row.kind) row.detail = [fmt(row.amount, row.currency), row.category, card.name, row.date, row.installments + ' cuota(s)'].filter(Boolean).join(' · ');
    delete row.useCardCurrency;
    delete row.chooseCard;
  }
}

async function decideChatDraft(id, decision, choices, amounts) {
  if (decision === 'discard') {
    chatDrafts.discard(id);
    await operation(() => {
      if (db.assistant.focus?.draftId === id) db.assistant.focus = db.assistant.lastCardFocus;
      if (setDraftStatus(id, 'discarded')) save();
    });
    return;
  }
  const entry = chatDrafts.beginConfirm(id);
  let committed = false;
  try {
    const confirmed = await operation(async () => {
      if (!chatDrafts.has(id) || entry.expires <= Date.now()) throw httpError(404, 'La propuesta venció. Pide una nueva.');
      const draft = structuredClone(entry.draft);
      if (db.settings.baseCurrency !== draft.baseCurrency) throw httpError(409, 'Cambió la moneda principal. Pide una propuesta nueva.');
      applyCardChoices(draft, choices, amounts);
      if (draft.action === 'budget') {
        const expCats = allCategories().expense;
        if (draft.budgets.some(row => !expCats.includes(row.category))) {
          throw httpError(409, 'Cambió una de esas categorías. Pide una propuesta nueva.');
        }
        const stale = draft.budgets.some(row => {
          const plan = monthlyLimit(row.category);
          const current = plan ? plan.amount : Object.hasOwn(db.budgets, row.category) ? db.budgets[row.category] : null;
          return current !== row.previous && current !== row.amount;
        });
        if (stale) throw httpError(409, 'Cambió uno de esos presupuestos. Pide una propuesta nueva.');
        // Los límites quedan en Plan (el formato antiguo de presupuestos se migra al tocarlo)
        for (const row of draft.budgets) setLimit(row.category, row.amount, 'month');
      } else if (draft.action === 'operations') {
        await applyOperations(draft, id);
      } else if (draft.action === 'recurring') {
        addRecurringRule(id, draft.items[0]);
      } else {
        for (const [index, item] of draft.items.entries()) {
          const txId = id + String(index);
          if (db.transactions.some(t => t.id === txId)) continue;
          const tx = await buildTx({ ...item, type: 'expense' }, 'chat');
          db.transactions.push({ ...tx, id: txId });
          applyTxAccount(tx, 1);
        }
      }
      // La conversación guardada recuerda que esta propuesta ya se confirmó
      const resolved = { ...draft, id };
      const message = db.assistant.messages.find((m) => m.draft?.id === id);
      if (message) {
        message.draft = resolved;
        const last = (draft.items || draft.ops || []).at(-1);
        if (last) {
          const card = db.accounts.find((a) => a.type === 'credito' && [last.accountId, last.toAccountId].includes(a.id));
          const tx = db.transactions.find((t) => t.id === last.id || t.id === id + ((draft.items?.length || 1) - 1) || t.id === id.slice(0, 30) + String((draft.ops?.length || 1) - 1).padStart(2, '0'));
          message.focus = { draftId: id, status: 'saved', cardId: card?.id || null, transactionId: tx?.id || null,
            planId: last.planId || null, accountId: last.fromAccountId || last.accountId || null, date: last.date || null };
          if (db.assistant.focus?.cardId) db.assistant.lastCardFocus = db.assistant.focus;
          db.assistant.focus = message.focus;
          if (message.focus.cardId) db.assistant.lastCardFocus = message.focus;
        }
      }
      setDraftStatus(id, 'saved');
      save();
      return resolved;
    });
    committed = true;
    return confirmed;
  } finally {
    chatDrafts.endConfirm(id, committed);
  }
}

function summaryLine(tx) {
  if (tx.toAccountId) {
    const name = (id) => db.accounts.find((a) => a.id === id)?.name || 'cuenta';
    return `${tx.kind === 'creditPayment' ? 'Abono' : 'Transferencia'} ${fmt(tx.amount, tx.fromCurrency)} ${tx.external ? 'Cuenta externa' : name(tx.fromAccountId)} → ${name(tx.toAccountId)} (${tx.date})`;
  }
  const sign = tx.type === 'income' ? '+' : '-';
  return `${sign}${fmt(tx.amount, tx.currency)} ${tx.description} (${tx.category}, ${tx.date})`;
}

/** Indica si una notificación de Android con este identificador ya produjo movimientos guardados. */
function notificationIngested(state, notificationId) {
  if (!notificationId) return false;
  return state.transactions.some((t) => t.notificationId === notificationId)
    || state.transfers.some((t) => t.notificationId === notificationId)
    || state.notificationReviews.some((entry) => entry.notificationId === notificationId);
}

function needsNotificationCard(item) {
  return (item.creditAction === 'purchase' && !item.accountId) || (item.creditAction === 'payment' && !item.toAccountId);
}

// Campos que solo puede fijar la interfaz con sesión o el propio servidor. Un texto de WhatsApp, Atajos o una
// notificación (y lo que la IA devuelva al leerlo) nunca marca recurrentes pagados, abonos externos ni el origen.
// El servidor sí vincula un aviso bancario con un recurrente pendiente (matchRecurringPayment), pero lo decide él
// comparando con los recurrentes guardados, nunca a partir de un identificador que venga en el texto.
const AUTOMATION_BLOCKED_FIELDS = ['recurringId', 'recurringDueDate', 'recurringAccountId', 'includedInInitialDebt', 'legacyCutDate', 'source',
  'requestId', 'notificationId', 'whatsappId', 'refundOf', 'statementCharge', 'note'];

/** Convierte en pago de su recurrente cada movimiento de una notificación que coincide con uno pendiente. */
function attachRecurringPayments(items, text, state) {
  const today = isoDate(new Date());
  const used = new Set();
  for (const it of items) {
    const rule = matchRecurringPayment(it, { text, recurring: state.recurring, today, baseCurrency: state.settings.baseCurrency, exclude: used });
    if (!rule) continue;
    used.add(rule.id);
    Object.assign(it, {
      recurringId: rule.id,
      recurringDueDate: rule.nextDate,
      recurringDescription: rule.description,
      // El pago se guarda con la descripción y la categoría del recurrente; la vista previa muestra lo mismo
      description: rule.description,
      category: rule.category || it.category,
      // La cuenta del aviso es la que pagó; sin una reconocida se usa la del recurrente
      ...(it.accountId ? { recurringAccountId: it.accountId } : {}),
      currency: it.currency || rule.currency,
      date: validDate(it.date) && it.date <= today ? it.date : today,
    });
  }
  return items;
}

/**
 * Normaliza y valida lo que se registraría desde una automatización, sin escribir nada.
 * La usan el guardado real y el probador de notificaciones, para que la vista previa diga lo mismo que el registro.
 * Con text (avisos bancarios), además reconoce los pagos de recurrentes pendientes.
 */
function prepareIngestItems(rawItems, mode, state = db, { text = '' } = {}) {
  const items = rawItems.map((raw) => {
    const it = { ...raw };
    for (const field of AUTOMATION_BLOCKED_FIELDS) delete it[field];
    if (it.fromAccountId === '__external__') delete it.fromAccountId;
    return it;
  });
  // El aviso de un abono a la tarjeta viene del banco que lo debitó; sin cuenta reconocida se usa la predeterminada,
  // igual que con las compras con débito
  for (const it of items) {
    // Un ingreso nunca entra a una tarjeta de crédito: se registra en la cuenta predeterminada en vez de rechazar el aviso
    if (mode === 'bank' && it.type === 'income' && state.accounts.some((a) => a.id === it.accountId && a.type === 'credito')) {
      delete it.accountId;
      delete it.account;
    }
    if (it.creditAction === 'payment' && mode === 'bank' && !it.fromAccountId) {
      it.fromAccountId = state.settings.defaultAccountId;
    } else if (it.type === 'transfer' && !it.creditAction) {
      Object.assign(it, resolveTransferDefaults(it, state.settings.defaultAccountId));
    }
  }
  if (items.some((it) => it.creditAction && !(it.creditAction === 'purchase' ? it.accountId : it.toAccountId))) {
    const names = state.accounts.filter((a) => a.type === 'credito').map((a) => a.name);
    throw httpError(400, !names.length ? 'Primero agrega una tarjeta de crédito en Bolsillo.'
      : mode === 'bank' ? 'No reconocí la tarjeta. Agrega sus últimos 4 dígitos en Bolsillo → Editar tarjeta.'
        : `No sé qué tarjeta usar. Nómbrala en el mensaje: ${names.join(', ')}.`);
  }
  return mode === 'bank' && text ? attachRecurringPayments(items, text, state) : items;
}

async function commitIngest(rawItems, source, mode, { text = '' } = {}) {
  if (!rawItems.length) return { saved: [], message: 'No encontré un monto. Prueba con «almuerzo 20 mil».' };
  const items = prepareIngestItems(rawItems, mode, db, { text });
  const saved = await addTransactions(items, source);
  const cards = [...new Set(saved.map((tx) => tx.accountId))].map((id) => db.accounts.find((a) => a.id === id && a.type === 'credito')).filter(Boolean);
  const warnings = cards.map((card) => ({ card, over: creditStatus(card, db.transfers, isoDate(new Date())).overLimit }))
    .filter(({ over }) => over > 0).map(({ card, over }) => `Aviso: ${card.name} supera el cupo por ${fmt(over, card.currency)}.`);
  const line = (tx) => (tx.recurringId ? 'Recurrente pagado: ' : '') + summaryLine(tx);
  return { saved, message: [`Registrado (${saved.length}):`, ...saved.map(line), ...warnings].join('\n') };
}


// ---------- CSV y datos de ejemplo ----------

const exportCsv = () => buildCsvExport(db);

async function importCsv(text, preview = false) {
  const plan = await buildCsvImportPlan(text, db, { buildTx, makeRefund, validDate, httpError });
  if (!preview && plan.additions.length) {
    db.transactions.push(...plan.additions);
    for (const tx of plan.additions) applyTxAccount(tx, 1);
    save();
  }
  return { imported: preview ? 0 : plan.additions.length, pending: plan.pending, skipped: plan.skipped, duplicates: plan.duplicates };
}

const loadDemo = () => loadDemoData(db, { uid, isoDate, norm, advance, convert, addTransactions, save, httpError });

// ---------- HTTP ----------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  const payload = isObj ? JSON.stringify(body) : body;
  if (res.deferResponse) {
    res.deferredResponse = () => writeResponse(res, status, payload, headers, isObj);
    return;
  }
  writeResponse(res, status, payload, headers, isObj);
}

function writeResponse(res, status, payload, headers, isObj) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(payload);
}

function publicSettings() {
  const { token: _t, ...rest } = db.settings;
  return rest;
}

function publicState() {
  const today = isoDate(new Date());
  return {
    settings: publicSettings(),
    accounts: db.accounts.map((a) => accountView(a, today)),
    transfers: db.transfers.map((tr) => ({ ...tr, amountBase: tr.toCurrency === db.settings.baseCurrency
      ? tr.toAmount : convertSync(tr.amount, tr.fromCurrency, db.settings.baseCurrency, db.rates) })),
    transactions: db.transactions,
    notificationReviews: db.notificationReviews.filter((entry) => entry.item).map(({ id, item }) => ({ id, item })),
    budgets: db.budgets,
    plans: db.plans,
    recurring: db.recurring,
    lists: db.lists.map(({ code, name, members, expenses }) => ({ code, name, members: members.length, total: expenses.filter((e) => !e.settlement).reduce((s, e) => s + e.amount, 0) })),
    categories: allCategories(),
    customCategories: db.settings.customCategories || { expense: [], income: [] },
    cloud,
    storage: store.stats(),
    ai: Boolean(aiProviderName()),
    aiProvider: aiProviderName(),
    rates: db.rates ? { live: db.rates.live, fetchedAt: db.rates.fetchedAt } : null,
    currencies: Object.keys(FALLBACK_RATES),
    bankApps: Object.entries(BANK_PACKAGES).map(([packageName, bank]) => ({ packageName, bank })),
    whatsapp: !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID && process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_ALLOWED_NUMBERS),
  };
}

const findList = (code) => { const l = db.lists.find((x) => x.code === code); if (!l) throw httpError(404, 'No encontramos esa lista. Revisa el enlace o pide uno nuevo.'); return l; };

// Deshacer recupera el registro original, incluida la hora que asignó el servidor.
const deletedMovements = new Map();
/** Corrige un movimiento respetando sus devoluciones y el cargo de un extracto. No llama a save(). */
async function updateTransaction(id, input) {
  const i = db.transactions.findIndex((t) => t.id === id);
  if (i < 0) throw httpError(404, 'Ese movimiento ya no existe. Recarga Bolsillo para ver la lista al día.');
  const old = db.transactions[i];
  // El cargo de intereses pertenece al extracto: cambiarlo aquí lo desincronizaría del total guardado
  if (old.statementCharge) throw httpError(409, STATEMENT_CHARGE_LOCKED);
  if (old.refundOf) throw httpError(409, 'Para corregir la devolución, elimínala y regístrala de nuevo');
  const refunds = db.transactions.filter((tx) => tx.refundOf === id);
  // Un movimiento que no tenía cuenta sigue sin cuenta salvo que la edición la indique
  const tx = await buildTx({ accountId: null, ...old, ...input }, old.source, old);
  if (refunds.length && (tx.amount !== old.amount || tx.accountId !== old.accountId || tx.currency !== old.currency
    || tx.installments !== (old.installments || 1) || refunds.some((refund) => tx.date > refund.date))) {
    throw httpError(409, 'Revisa las devoluciones vinculadas antes de cambiar los importes, las cuotas, la tarjeta o la fecha de esta compra');
  }
  for (const refund of refunds) {
    refund.description = `Devolución · ${tx.description}`;
    refund.category = tx.category;
  }
  applyTxAccount(old, -1);
  applyTxAccount(tx, 1);
  db.transactions[i] = { ...old, ...tx, id: old.id, source: old.source };
  return db.transactions[i];
}

/** Elimina un movimiento y revierte su efecto en la cuenta. No llama a save(). */
function removeTransaction(id) {
  const i = db.transactions.findIndex((t) => t.id === id);
  if (i < 0) throw httpError(404, 'Ese movimiento ya no existe. Recarga Bolsillo para ver la lista al día.');
  if (db.transactions[i].statementCharge) throw httpError(409, STATEMENT_CHARGE_LOCKED);
  if (db.transactions.some((tx) => tx.refundOf === id)) throw httpError(409, 'Para eliminar la compra, elimina primero sus devoluciones vinculadas');
  const [old] = db.transactions.splice(i, 1);
  applyTxAccount(old, -1);
  if (old.recurringDueDate) {
    const rule = db.recurring.find((r) => r.id === old.recurringId);
    if (rule && rule.nextDate === advance(old.recurringDueDate, rule.frequency, rule.anchorDate || old.recurringDueDate)) {
      rule.nextDate = old.recurringDueDate;
    }
  }
  return old;
}

function undoDeletion(collection, record) {
  const token = uid();
  const key = collection + '/' + record.id;
  deletedMovements.set(key, { token, record, baseCurrency: db.settings.baseCurrency });
  setTimeout(() => {
    if (deletedMovements.get(key)?.token === token) deletedMovements.delete(key);
  }, 10 * 60_000).unref();
  return { ok: true, undoToken: token };
}

function listExpense(list, b) {
  const badAmountType = typeof b.amount === 'boolean' || (typeof b.amount === 'object' && b.amount !== null);
  const amount = badAmountType ? NaN : Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY) throw httpError(400, 'Escribe un monto válido mayor que 0.');
  if (!list.members.includes(b.paidBy)) throw httpError(400, 'Quien pagó debe ser miembro de la lista');
  if (!Array.isArray(b.participants)) throw httpError(400, 'Elige los participantes del gasto');
  const participants = [...new Set(b.participants)].filter((p) => list.members.includes(p));
  if (!participants.length) throw httpError(400, 'Elige al menos un participante');
  const now = new Date();
  return { id: uid(), description: String(b.description || 'Gasto').trim().slice(0, 80), amount, paidBy: b.paidBy, participants,
    settlement: !!b.settlement, date: validDate(b.date) ? b.date : isoDate(now), createdAt: now.toISOString() };
}

async function api(req, res, url) {
  const p = url.pathname;
  const M = req.method;
  let m;

  if (p === '/api/state' && M === 'GET') return send(res, 200, publicState());
  if (p === '/api/settings/token' && M === 'GET') return send(res, 200, { token: db.settings.token });

  if ((m = p.match(/^\/api\/notification-reviews\/([a-f0-9]+)$/)) && ['POST', 'DELETE'].includes(M)) {
    const index = db.notificationReviews.findIndex((entry) => entry.id === m[1] && entry.item);
    if (index < 0) throw httpError(404, 'Este aviso ya fue revisado.');
    const entry = db.notificationReviews[index];
    if (M === 'DELETE') {
      // Conserva solo el identificador para que un reintento offline no reabra el aviso.
      if (entry.notificationId) db.notificationReviews[index] = { notificationId: entry.notificationId };
      else db.notificationReviews.splice(index, 1);
    } else {
      const { cardId } = await readJson(req);
      const card = db.accounts.find((a) => a.id === cardId && a.type === 'credito');
      if (!card) throw httpError(400, 'Selecciona una tarjeta de crédito.');
      const item = { ...entry.item };
      if (item.creditAction === 'payment') item.toAccountId = card.id;
      else item.accountId = card.id;
      const result = await commitIngest([item], 'notificacion', 'bank', { text: item.description });
      if (entry.notificationId) result.saved[0].notificationId = entry.notificationId;
      db.notificationReviews.splice(index, 1);
    }
    save();
    return send(res, 200, { ok: true });
  }

  // Conversación del asistente: se conserva al recargar y se puede empezar de nuevo sin perder la memoria
  if (p === '/api/assistant' && M === 'GET') return send(res, 200, assistantView());
  if (p === '/api/assistant/messages' && M === 'DELETE') {
    chatDrafts.clear();
    Object.assign(db.assistant, { threadId: uid(), messages: [], summary: '', summarized: 0, focus: null, lastCardFocus: null });
    save();
    return send(res, 200, assistantView());
  }
  if ((m = p.match(/^\/api\/assistant\/memory\/([a-f0-9]+)$/)) && ['DELETE', 'PUT'].includes(M)) {
    if (M === 'PUT') {
      const { text } = await readJson(req);
      if (!validMemory(text)) throw httpError(400, 'Escribe entre 3 y 200 caracteres, sin datos sensibles.');
      const item = db.assistant.memory.find((entry) => entry.id === m[1]);
      if (!item) throw httpError(404, 'Esa preferencia ya no existe.');
      item.text = text.trim();
    } else db.assistant.memory = db.assistant.memory.filter((item) => item.id !== m[1]);
    save();
    return send(res, 200, assistantView());
  }

  if (p === '/api/categories' && M === 'POST') {
    const b = await readJson(req);
    const type = b.type === 'income' ? 'income' : 'expense';
    const name = String(b.name || '').trim().slice(0, 40);
    if (!name) throw httpError(400, 'Escribe el nombre de la categoría');
    const existing = allCategories()[type];
    if (existing.some((c) => norm(c) === norm(name))) throw httpError(409, 'Ya tienes una categoría con ese nombre. Usa otro.');
    db.settings.customCategories ??= { expense: [], income: [] };
    db.settings.customCategories[type].push(name);
    const icon = typeof b.icon === 'string' ? b.icon.trim().slice(0, 40) : '';
    const color = typeof b.color === 'string' && /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '';
    if (icon || color) {
      if (!Array.isArray(db.settings.categoryAppearance)) db.settings.categoryAppearance = [];
      db.settings.categoryAppearance.push({ type, name, icon, color });
    }
    save();
    return send(res, 201, { categories: allCategories(), customCategories: db.settings.customCategories, categoryAppearance: db.settings.categoryAppearance || [] });
  }
  if (p === '/api/categories' && M === 'DELETE') {
    const b = await readJson(req);
    const type = b.type === 'income' ? 'income' : 'expense';
    const name = String(b.name || '').trim();
    const list = db.settings.customCategories?.[type] || [];
    const idx = list.findIndex((c) => c === name);
    if (idx < 0) throw httpError(404, 'Esa categoría ya no existe. Recarga Bolsillo para ver tus categorías.');
    list.splice(idx, 1);
    if (Array.isArray(db.settings.categoryAppearance)) {
      db.settings.categoryAppearance = db.settings.categoryAppearance.filter((entry) => entry.type !== type || entry.name !== name);
    }
    // Lo que usaba la categoría pasa a la genérica y su límite deja de aplicarse
    const fallback = type === 'income' ? 'Otros ingresos' : 'Otros';
    for (const t of db.transactions) if (t.type === type && t.category === name) t.category = fallback;
    for (const r of db.recurring) if ((r.type === 'income' ? 'income' : 'expense') === type && r.category === name) r.category = fallback;
    if (type === 'expense') {
      delete db.budgets[name];
      db.plans = db.plans.filter((plan) => plan.kind !== 'limit' || plan.category !== name);
    }
    save();
    return send(res, 200, { categories: allCategories(), customCategories: db.settings.customCategories });
  }

  if (p === '/api/accounts' && M === 'GET') return send(res, 200, db.accounts.map((a) => accountView(a)));
  if ((p === '/api/accounts' || p === '/api/credit-cards') && M === 'POST') {
    const b = await readJson(req);
    const name = String(b.name || '').trim().slice(0, 40);
    if (!name) throw httpError(400, 'Ponle un nombre a la cuenta');
    if (db.accounts.some((a) => norm(a.name) === norm(name))) throw httpError(409, 'Ya tienes una cuenta con ese nombre. Usa otro.');
    const type = p === '/api/credit-cards' ? 'credito' : ACCOUNT_TYPES.includes(b.type) ? b.type : 'banco';
    const currency = String(b.currency || db.settings.baseCurrency).toUpperCase();
    const { rates } = await getRates();
    if (!rates[currency]) throw httpError(400, 'Esa moneda no está disponible. Elige otra de la lista.');
    const credit = type === 'credito' ? creditConfig(b) : null;
    const badBalType = typeof b.balance === 'boolean' || (b.balance !== null && typeof b.balance === 'object');
    const balance = credit ? -creditMoney(b.initialDebt ?? 0, 'La deuda inicial')
      : (b.balance === '' || b.balance === undefined || b.balance === null) ? 0 : badBalType ? NaN : Number(b.balance);
    if (!Number.isFinite(balance) || Math.abs(balance) > MAX_MONEY) throw httpError(400, 'Escribe el saldo solo con números, por ejemplo 150000.');
    const acc = { id: uid(), name, type, currency, balance: Math.round(balance * 100) / 100, createdAt: new Date().toISOString(),
      ...(credit ? { issuer: String(b.issuer || '').trim().slice(0, 40), last4: cardDigits(b.last4), credit } : {}) };
    db.accounts.push(acc);
    if (b.isDefault && !credit) db.settings.defaultAccountId = acc.id;
    save();
    return send(res, 201, accountView(acc));
  }
  if ((m = p.match(/^\/api\/accounts\/(\w+)\/statement$/)) && M === 'PUT') {
    const acc = db.accounts.find((a) => a.id === m[1] && a.type === 'credito');
    if (!acc) throw httpError(404, 'Esa tarjeta ya no existe. Recarga Bolsillo para ver tus tarjetas al día.');
    await saveStatement(acc, await readJson(req));
    const now = isoDate(new Date());
    save();
    return send(res, 200, accountView(acc, now));
  }
  const creditRoute = M === 'PUT' ? p.match(/^\/api\/credit-cards\/(\w+)$/) : null;
  if ((m = creditRoute || p.match(/^\/api\/accounts\/(\w+)$/))) {
    const i = db.accounts.findIndex((a) => a.id === m[1]);
    if (i < 0) throw httpError(404, 'Esa cuenta ya no existe. Recarga Bolsillo para ver tus cuentas al día.');
    const acc = db.accounts[i];
    if (M === 'PUT') {
      const b = await readJson(req);
      if (b.name !== undefined) {
        const name = String(b.name).trim().slice(0, 40);
        if (!name) throw httpError(400, 'El nombre no puede estar vacío');
        if (db.accounts.some((a) => a.id !== acc.id && norm(a.name) === norm(name))) throw httpError(409, 'Ya tienes una cuenta con ese nombre. Usa otro.');
        acc.name = name;
      }
      const type = creditRoute ? 'credito' : b.type;
      const converting = Boolean(creditRoute && acc.type !== 'credito');
      if (converting && !canConfigureAsCredit(acc)) {
        throw httpError(409, 'Solo puedes convertir una cuenta sin saldo, historial ni recurrentes, que no sea la predeterminada');
      }
      if (ACCOUNT_TYPES.includes(type)) {
        if (!creditRoute && (acc.type === 'credito') !== (type === 'credito')) throw httpError(400, 'Configura la tarjeta desde Más → Ajustes → Cuentas y tarjetas.');
        acc.type = type;
      }
      if (acc.type === 'credito') {
        acc.credit = creditConfig(b, acc.credit);
        if (b.issuer !== undefined) acc.issuer = String(b.issuer).trim().slice(0, 40);
        if (b.last4 !== undefined) acc.last4 = cardDigits(b.last4);
        if (converting) acc.balance = -creditMoney(b.initialDebt ?? 0, 'La deuda inicial');
      } else if (b.balance !== undefined) {
        const badBalType = typeof b.balance === 'boolean' || (b.balance !== null && typeof b.balance === 'object');
        const balance = badBalType || b.balance === null ? NaN : Number(b.balance);
        if (!Number.isFinite(balance) || Math.abs(balance) > MAX_MONEY) throw httpError(400, 'Escribe el saldo solo con números, por ejemplo 150000.');
        acc.balance = Math.round(balance * 100) / 100;
      }
      if (b.isDefault === true && acc.type !== 'credito') {
        db.settings.defaultAccountId = acc.id;
      } else if (b.isDefault === false && db.settings.defaultAccountId === acc.id) {
        const replacement = db.accounts.find((a) => a.id !== acc.id && a.type !== 'credito');
        if (!replacement) throw httpError(409, 'Crea otra cuenta o marca otra como predeterminada primero');
        db.settings.defaultAccountId = replacement.id;
      }
      save();
      return send(res, 200, accountView(acc));
    }
    if (M === 'DELETE') {
      if (db.accounts.length <= 1) throw httpError(409, 'Bolsillo necesita al menos una cuenta. Crea otra antes de eliminar esta.');
      // Una tarjeta sin saldo pendiente se puede eliminar: sus compras quedan sin cuenta y sus abonos muestran «Cuenta eliminada»
      if (acc.type === 'credito' && acc.balance < 0) throw httpError(409, 'Paga la deuda de la tarjeta antes de eliminarla');
      if (acc.type === 'credito' && acc.balance > 0) throw httpError(409, 'Esta tarjeta tiene saldo a favor. Úsalo o ajústalo antes de eliminarla.');
      db.accounts.splice(i, 1);
      if (db.settings.defaultAccountId === acc.id) db.settings.defaultAccountId = db.accounts.find((a) => a.type !== 'credito')?.id || null;
      // Sus movimientos y recurrentes se conservan sin cuenta, para que una edición posterior no los cobre a otra
      for (const t of db.transactions) if (t.accountId === acc.id) { t.accountId = null; t.amountAccount = null; }
      for (const r of db.recurring) if (r.accountId === acc.id) r.accountId = null;
      save();
      return send(res, 200, { ok: true });
    }
  }

  if ((m = p.match(/^\/api\/(transactions|transfers)\/(\w+)\/restore$/)) && M === 'POST') {
    const { undoToken } = await readJson(req);
    const deleted = deletedMovements.get(m[1] + '/' + m[2]);
    if (!deleted || deleted.token !== undoToken) throw httpError(404, 'Ya no se puede deshacer esta eliminación');
    const collection = db[m[1]];
    if (collection.some((item) => item.id === m[2])) return send(res, 200, { ok: true });
    const record = { ...deleted.record };
    if (m[1] === 'transfers') {
      if (!db.accounts.some((a) => a.id === record.toAccountId) || (!record.external && !db.accounts.some((a) => a.id === record.fromAccountId))) {
        throw httpError(409, 'Una de las cuentas de este movimiento ya no existe');
      }
      applyTransferBalances(record, 1);
    } else {
      if (record.recurringDueDate) {
        if (db.transactions.some((t) => t.recurringId === record.recurringId && (t.recurringDueDate || t.date) === record.recurringDueDate)) {
          throw httpError(409, 'Ese pago recurrente ya volvió a registrarse.');
        }
        const rule = db.recurring.find((r) => r.id === record.recurringId);
        if (rule?.nextDate === record.recurringDueDate) {
          rule.nextDate = advance(record.recurringDueDate, rule.frequency, rule.anchorDate || record.recurringDueDate);
        }
      }
      // Si el extracto ya volvió a crear su cargo, restaurar el anterior lo cobraría dos veces
      if (record.statementCharge && db.transactions.some((t) => t.accountId === record.accountId && t.statementCharge === record.statementCharge)) {
        throw httpError(409, 'El extracto ya tiene su cargo de intereses. Edita el extracto para cambiarlo.');
      }
      if (record.refundOf) {
        const refund = makeRefund(record.refundOf, { amount: -record.amount, date: record.date });
        Object.assign(record, { accountId: refund.accountId, category: refund.category, amountAccount: refund.amountAccount, amountBase: refund.amountBase });
      }
      if (record.accountId && !db.accounts.some((a) => a.id === record.accountId)) {
        record.accountId = null;
        record.amountAccount = null;
      }
      if (db.settings.baseCurrency !== deleted.baseCurrency) record.amountBase = Math.round((await convert(record.amount, record.currency, db.settings.baseCurrency)) * 100) / 100;
      applyTxAccount(record, 1);
    }
    collection.push(record);
    save();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/transfers' && M === 'POST') {
    const tr = await createTransfer(await readJson(req));
    save();
    return send(res, 201, tr);
  }
  if ((m = p.match(/^\/api\/transfers\/(\w+)$/)) && M === 'DELETE') {
    const i = db.transfers.findIndex((t) => t.id === m[1]);
    if (i < 0) throw httpError(404, 'Esa transferencia ya no existe. Recarga Bolsillo para ver la lista al día.');
    const [tr] = db.transfers.splice(i, 1);
    applyTransferBalances(tr, -1);
    save();
    return send(res, 200, undoDeletion('transfers', tr));
  }

  if ((m = p.match(/^\/api\/transactions\/(\w+)\/refunds$/)) && M === 'POST') {
    const input = await readJson(req);
    if (input.requestId) {
      if (!/^[0-9a-f]{32}$/.test(input.requestId)) throw httpError(400, 'Identificador de devolución inválido');
      const existing = db.transactions.find((item) => item.id === input.requestId);
      if (existing) {
        if (existing.refundOf === m[1] && existing.amount === -Number(input.amount) && existing.date === input.date) return send(res, 200, existing);
        throw httpError(409, 'Ya se guardó otro movimiento con este identificador');
      }
    }
    const refund = makeRefund(m[1], input);
    if (input.requestId) refund.id = input.requestId;
    db.transactions.push(refund);
    applyTxAccount(refund);
    save();
    return send(res, 201, refund);
  }
  if (p === '/api/transactions' && M === 'POST') {
    const b = await readJson(req);
    const saved = await addTransactions(Array.isArray(b.items) ? b.items : [b], b.source);
    return send(res, 201, { saved });
  }
  if ((m = p.match(/^\/api\/transactions\/(\w+)$/))) {
    if (M === 'PUT') {
      const updated = await updateTransaction(m[1], await readJson(req));
      save();
      return send(res, 200, updated);
    }
    if (M === 'DELETE') {
      const old = removeTransaction(m[1]);
      save();
      return send(res, 200, undoDeletion('transactions', old));
    }
  }

  if (p === '/api/budgets' && M === 'PUT') {
    const b = await readJson(req);
    db.budgets = {};
    for (const c of allCategories().expense) {
      const raw = b[c];
      if (raw === undefined || raw === null || raw === '') continue;
      const badType = typeof raw === 'boolean' || typeof raw === 'object';
      const v = badType ? NaN : Number(raw);
      if (v === Infinity || v > MAX_MONEY) throw httpError(400, 'El presupuesto supera el monto máximo permitido.');
      if (!Number.isFinite(v)) continue;
      if (v > 0) db.budgets[c] = v;
    }
    save();
    return send(res, 200, db.budgets);
  }

  if (p === '/api/plans' && M === 'POST') {
    const b = await readJson(req);
    if (b.legacyCategory && !Object.hasOwn(db.budgets, b.legacyCategory)) throw httpError(404, 'Límite anterior no encontrado');
    const plan = buildPlan(b);
    if (b.legacyCategory && plan.kind !== 'limit') throw httpError(400, 'Selecciona un límite de gasto');
    if (b.legacyCategory) delete db.budgets[b.legacyCategory];
    db.plans.push(plan);
    save();
    return send(res, 201, plan);
  }
  if (p === '/api/plans/legacy' && M === 'DELETE') {
    const { category } = await readJson(req);
    if (!Object.hasOwn(db.budgets, category)) throw httpError(404, 'Límite anterior no encontrado');
    delete db.budgets[category];
    save();
    return send(res, 200, { ok: true });
  }
  if ((m = p.match(/^\/api\/plans\/([a-f0-9]+)(\/contributions)?$/))) {
    const index = db.plans.findIndex((plan) => plan.id === m[1]);
    if (index < 0) throw httpError(404, 'Ese plan ya no existe. Recarga Bolsillo para ver tus planes al día.');
    const plan = db.plans[index];
    if (m[2] && M === 'POST') {
      if (plan.kind !== 'goal') throw httpError(400, 'Solo puedes registrar aportes en una meta');
      const { amount } = await readJson(req);
      const value = planAmount(amount);
      const total = plan.contributions.reduce((sum, entry) => sum + entry.amount, 0);
      if (total + value > MAX_MONEY) throw httpError(400, 'El aporte supera el monto permitido');
      const now = new Date();
      plan.contributions.push({ amount: value, date: isoDate(now), createdAt: now.toISOString() });
      save();
      return send(res, 201, plan);
    }
    if (!m[2] && M === 'PUT') {
      const updated = buildPlan(await readJson(req), plan);
      db.plans[index] = updated;
      save();
      return send(res, 200, updated);
    }
    if (!m[2] && M === 'DELETE') {
      db.plans.splice(index, 1);
      save();
      return send(res, 200, { ok: true });
    }
  }

  if (p === '/api/recurring' && M === 'POST') {
    const r = await buildRecurring(await readJson(req));
    db.recurring.push(r);
    save();
    return send(res, 201, r);
  }
  if ((m = p.match(/^\/api\/recurring\/(\w+)(\/payments)?$/))) {
    const i = db.recurring.findIndex((r) => r.id === m[1]);
    if (i < 0) throw httpError(404, 'Ese recurrente ya no existe. Recarga Bolsillo para ver la lista al día.');
    if (m[2]) {
      if (M === 'POST') return send(res, 200, await markRecurringPaid(db.recurring[i], await readJson(req)));
      throw httpError(405, 'Método no permitido');
    }
    if (M === 'PUT') {
      const body = await readJson(req);
      if (Object.hasOwn(body, 'expectedNextDate') && body.expectedNextDate !== db.recurring[i].nextDate) {
        throw httpError(409, 'Cambió la próxima fecha. Abre de nuevo el recurrente para editarlo.');
      }
      if (Object.keys(body).length === 1 && typeof body.active === 'boolean') db.recurring[i].active = body.active;
      else db.recurring[i] = await buildRecurring(body, db.recurring[i]);
      save();
      return send(res, 200, db.recurring[i]);
    }
    if (M === 'DELETE') { db.recurring.splice(i, 1); save(); return send(res, 200, { ok: true }); }
  }

  // Listas compartidas: se accede por código, así el enlace se puede compartir.
  if (p === '/api/lists' && M === 'POST') {
    const b = await readJson(req);
    const members = [...new Set((b.members || []).map((x) => String(x).trim().slice(0, 30)).filter(Boolean))];
    if (!String(b.name || '').trim()) throw httpError(400, 'Ponle un nombre a la lista');
    if (members.length < 2) throw httpError(400, 'Agrega al menos dos personas');
    const list = { id: uid(), code: crypto.randomBytes(5).toString('hex'), name: String(b.name).trim().slice(0, 60), members, expenses: [], createdAt: new Date().toISOString() };
    db.lists.push(list);
    save();
    return send(res, 201, list);
  }
  if ((m = p.match(/^\/api\/lists\/(\w+)$/))) {
    const list = findList(m[1]);
    if (M === 'GET') return send(res, 200, { ...list, baseCurrency: db.settings.baseCurrency, cloud });
    if (M === 'DELETE') { db.lists = db.lists.filter((l) => l !== list); save(); return send(res, 200, { ok: true }); }
  }
  if ((m = p.match(/^\/api\/lists\/(\w+)\/members$/)) && M === 'POST') {
    const list = findList(m[1]);
    const name = String((await readJson(req)).name || '').trim().slice(0, 30);
    if (!name || list.members.includes(name)) throw httpError(400, 'Escribe un nombre que no tenga otra persona de la lista.');
    list.members.push(name);
    save();
    return send(res, 201, list);
  }
  if ((m = p.match(/^\/api\/lists\/(\w+)\/expenses$/)) && M === 'POST') {
    const list = findList(m[1]);
    list.expenses.push(listExpense(list, await readJson(req)));
    save();
    return send(res, 201, list);
  }
  if ((m = p.match(/^\/api\/lists\/(\w+)\/expenses\/(\w+)$/)) && M === 'DELETE') {
    const list = findList(m[1]);
    list.expenses = list.expenses.filter((e) => e.id !== m[2]);
    save();
    return send(res, 200, list);
  }

  if (p === '/api/settings' && M === 'PUT') {
    const b = await readJson(req);
    if (['auto', 'light', 'dark'].includes(b.theme)) db.settings.theme = b.theme;
    if (typeof b.userName === 'string') db.settings.userName = b.userName.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (Array.isArray(b.widgets)) db.settings.widgets = b.widgets.filter((w) => DEFAULT_WIDGETS.includes(w));
    if (b.defaultAccountId && db.accounts.some((a) => a.id === b.defaultAccountId && a.type !== 'credito')) db.settings.defaultAccountId = b.defaultAccountId;
    if (b.regenerateToken) db.settings.token = crypto.randomBytes(18).toString('base64url');
    const nextCur = b.baseCurrency ? String(b.baseCurrency).toUpperCase() : '';
    if (nextCur && nextCur !== db.settings.baseCurrency) {
      const prevCurrency = db.settings.baseCurrency;
      const { rates } = await getRates();
      if (!rates[nextCur]) throw httpError(400, 'Esa moneda no está disponible. Elige otra de la lista.');
      db.settings.baseCurrency = nextCur;
      for (const t of db.transactions) t.amountBase = Math.round((await convert(t.amount, t.currency, nextCur)) * 100) / 100;
      for (const [cat, amount] of Object.entries(db.budgets)) {
        if (Number.isFinite(amount) && amount > 0) {
          db.budgets[cat] = Math.max(0.01, Math.round((await convert(amount, prevCurrency, nextCur)) * 100) / 100);
        }
      }
      for (const plan of db.plans) {
        const fromCur = plan.currency || prevCurrency;
        plan.amount = Math.max(0.01, Math.round((await convert(plan.amount, fromCur, nextCur)) * 100) / 100);
        if (Array.isArray(plan.contributions)) {
          for (const entry of plan.contributions) {
            entry.amount = Math.max(0.01, Math.round((await convert(entry.amount, fromCur, nextCur)) * 100) / 100);
          }
        }
        plan.currency = nextCur;
      }
      for (const list of db.lists) {
        for (const entry of list.expenses || []) {
          if (Number.isFinite(entry.amount) && entry.amount > 0) {
            entry.amount = Math.max(0.01, Math.round((await convert(entry.amount, prevCurrency, nextCur)) * 100) / 100);
          }
        }
      }
    }
    save();
    return send(res, 200, publicSettings());
  }

  if (p === '/api/export.csv' && M === 'GET') {
    return send(res, 200, exportCsv(), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="movimientos-${isoDate(new Date())}.csv"` });
  }
  if (p === '/api/backup.json' && M === 'GET') {
    const data = structuredClone(db);
    delete data.settings.token;
    return send(res, 200, { format: 'finanzas-backup-v1', exportedAt: new Date().toISOString(), data },
      { 'Content-Disposition': `attachment; filename="finanzas-${isoDate(new Date())}.json"` });
  }
  if (['/api/import', '/api/import/preview'].includes(p) && M === 'POST') {
    return send(res, 200, await importCsv((await readBody(req)).toString('utf8'), p.endsWith('/preview')));
  }

  if (p === '/api/demo' && M === 'POST') { await loadDemo(); return send(res, 200, { ok: true }); }
  if (p === '/api/reset' && M === 'POST') {
    deletedMovements.clear();
    chatDrafts.clear();
    seenIngestNotifications.clear();
    const settings = { ...db.settings, defaultAccountId: 'efectivo' };
    db = { ...freshDb(), settings };
    db.accounts[0].currency = settings.baseCurrency;
    save();
    return send(res, 200, { ok: true });
  }

  throw httpError(404, 'Ruta no encontrada');
}

// ---------- WhatsApp (Meta Cloud API) ----------

const seenWhatsappIds = createDedupCache({ ttlMs: 24 * 60 * 60 * 1000, maxEntries: 2000 });
const seenIngestNotifications = createIngestDedupCache({ ttlMs: 120_000, maxEntries: 500 });
const rateLimiter = createRateLimiter({ maxEntries: 2000 });

function buildIngestText(title, text) {
  const t = String(title || '').trim();
  const body = String(text || '').trim();
  if (!t) return body.slice(0, 2000);
  if (!body) return t.slice(0, 2000);
  if (norm(body).includes(norm(t))) return body.slice(0, 2000);
  return `${t}: ${body}`.slice(0, 2000);
}

async function whatsapp(req, res, url, clientIp) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  const allowed = (process.env.WHATSAPP_ALLOWED_NUMBERS || '').split(',').map((s) => s.replace(/\D/g, '')).filter(Boolean);
  if (!secret || !allowed.length) throw httpError(404, 'WhatsApp no configurado');
  const phoneId = process.env.WHATSAPP_PHONE_ID?.trim();
  if (req.method === 'GET') {
    const envVerifyToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim();
    const verifyToken = envVerifyToken || await operation(() => db.settings.token);
    const challenge = verifyWebhookChallenge(url.searchParams, verifyToken);
    if (!challenge.ok) {
      rateLimiter.check(`whatsapp-unauth:${clientIp}`, 60, 60_000);
      return send(res, 403, challenge.body);
    }
    rateLimiter.check(`whatsapp-valid:${phoneId || 'default'}`, 120, 60_000);
    return send(res, 200, challenge.body);
  }
  const raw = await readBody(req, 1e6);
  if (!verifyWebhookSignature(raw, req.headers['x-hub-signature-256'], secret)) {
    rateLimiter.check(`whatsapp-unauth:${clientIp}`, 60, 60_000);
    return send(res, 401, 'Firma inválida');
  }
  rateLimiter.check(`whatsapp-valid:${phoneId || 'default'}`, 120, 60_000);
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { throw httpError(400, 'JSON inválido'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw httpError(400, 'JSON inválido');
  const extracted = extractWhatsappMessages(payload, { allowedNumbers: allowed, phoneId, dedupCache: seenWhatsappIds });
  if (!extracted.length) {
    send(res, 200, 'ok');
    return [];
  }
  const writes = extracted.filter((item) => !item.isQuery);
  const queries = extracted.filter((item) => item.isQuery);
  let snapshot = null;
  if (writes.length) {
    if (ratesService.needsPrewarm()) await ensureRates();
    try {
      // La IA analiza cada mensaje fuera del candado de escritura: mientras responde, la app sigue atendiendo
      const parseSnap = await operation(() => structuredClone(db));
      for (const item of writes) {
        try {
          item.parsed = (await parseWithAI(item.text, {
            baseCurrency: parseSnap.settings.baseCurrency, mode: 'text', accounts: parseSnap.accounts, categories: allCategories(parseSnap),
          })).items;
        } catch (e) {
          item.reply = e.status === 400 ? e.message : 'No pude registrar el mensaje.';
        }
      }
      snapshot = await operation(async () => {
        for (const item of writes) {
          if (!item.parsed) continue;
          if (item.id && (db.transactions.some((t) => t.whatsappId === item.id) || db.transfers.some((t) => t.whatsappId === item.id))) continue;
          const msgSnap = structuredClone(db);
          try {
            const out = await commitIngest(item.parsed, 'whatsapp', 'text');
            if (item.id) for (const tx of out.saved) tx.whatsappId = item.id;
            item.reply = out.message;
          } catch (e) {
            db = msgSnap;
            item.reply = e.status === 400 ? e.message : 'No pude registrar el mensaje.';
          }
        }
        return queries.length ? structuredClone(db) : null;
      });
    } catch (e) {
      for (const item of writes) if (item.id) seenWhatsappIds.delete(item.id);
      throw e;
    }
  } else if (queries.length) {
    snapshot = await operation(() => structuredClone(db));
  }
  if (queries.length) {
    const money = (amount, currency = snapshot.settings.baseCurrency) => fmt(amount, currency);
    const categories = allCategories(snapshot);
    for (const item of queries) {
      const qText = item.text.slice(1).trim().slice(0, 1000) || 'resumen';
      try {
        const { answer } = await askAI(qText, snapshot, money, new Date(), [], { categories });
        item.reply = answer;
      } catch (e) {
        item.reply = e.status === 400 ? e.message : 'No pude responder la consulta.';
      }
    }
  }
  send(res, 200, 'ok');
  return extracted.filter((item) => item.reply).map((item) => [item.from, item.reply]);
}

function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'URL inválida'); }
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Prohibido');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'No encontrado');
    const download = rel === '/descargas/Bolsillo.apk';
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': download ? 'application/vnd.android.package-archive' : MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache',
      ...(download ? { 'Content-Disposition': 'attachment; filename="Bolsillo.apk"', 'Content-Length': data.length } : {}) });
    res.end(data);
  });
}

async function sessionRoute(req, res, pathname, clientIp) {
  if (!cloud) throw httpError(404, 'Ruta no encontrada');
  if (req.headers['x-finanzas-request'] !== '1') throw httpError(403, 'Solicitud no permitida');
  if (pathname === '/api/session/logout') {
    const cookies = await ownerSession.logout(req.headers.cookie);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookies });
  }
  rateLimiter.check(`login:${clientIp}`, 10, 15 * 60_000);
  const { email, password } = await readJson(req, 4096);
  const cookies = await ownerSession.login(email, password);
  return send(res, 200, { ok: true }, { 'Set-Cookie': cookies });
}

function needsRatesPrewarm(pathname) {
  return ['/api/accounts', '/api/credit-cards', '/api/transactions', '/api/transfers', '/api/settings', '/api/import', '/api/import/preview', '/api/recurring', '/api/demo'].includes(pathname)
    || /^\/api\/(?:transactions|transfers|notification-reviews)\//.test(pathname) || /^\/api\/recurring\/\w+\/payments$/.test(pathname);
}

const server = http.createServer({ requestTimeout: 30000 }, async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true });
    const allowedHost = [appOrigin.host];
    if (loopback && !configuredOrigin) allowedHost.push(`127.0.0.1:${PORT}`, `[::1]:${PORT}`);
    if (!allowedHost.includes(req.headers.host?.toLowerCase())) throw httpError(400, 'Host no permitido');
    if (typeof req.url !== 'string' || req.url.startsWith('//')) throw httpError(400, 'URL inválida');
    let url;
    try {
      url = new URL(req.url, appOrigin);
      decodeURIComponent(url.pathname);
    } catch {
      throw httpError(400, 'URL inválida');
    }
    if (url.origin !== appOrigin.origin) throw httpError(400, 'URL inválida');
    const clientIp = resolveClientIp(req, { trustProxy });
    if (url.pathname.startsWith('/api/')) {
      validateRequestOrigin(req, { appOrigin, loopback, configuredOrigin, port: PORT });
      validateApiCsrf(req, url.pathname);
      if (req.method === 'POST' && ['/api/session/login', '/api/session/logout'].includes(url.pathname)) {
        return await sessionRoute(req, res, url.pathname, clientIp);
      }
      if (cloud && !(url.pathname === '/api/ingest' && req.method === 'POST')) {
        const cookies = await ownerSession.authenticate(req.headers.cookie);
        if (cookies) res.setHeader('Set-Cookie', cookies);
      }
      if (url.pathname === '/api/ingest' && req.method === 'POST') {
        rateLimiter.check(`ingest:${clientIp}`, 30, 60_000);
        const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
        if (!token) throw httpError(401, 'Token inválido');
        if (store.needsLoad) await operation(() => {});
        if (!safeEqual(token, db.settings.token)) throw httpError(401, 'Token inválido');
        const buf = await readBody(req, 1e5);
        let b = {};
        const raw = buf.toString('utf8');
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) b = parsed;
          else if (typeof parsed === 'string') b = { text: parsed };
          else throw httpError(400, 'JSON inválido');
        } catch (err) {
          if (err.status) throw err;
          b = { text: raw };
        }
        const source = ['notificacion', 'atajo', 'whatsapp'].includes(b.source) ? b.source : 'atajo';
        const title = typeof b.title === 'string' ? b.title.trim().slice(0, 120) : '';
        const rawText = typeof b.text === 'string' ? b.text.trim().slice(0, 1800) : '';
        const appPkg = typeof (b.packageName || b.app) === 'string' ? String(b.packageName || b.app).trim().slice(0, 120) : '';
        const notificationId = typeof (b.notificationId || b.id) === 'string' ? String(b.notificationId || b.id).trim().slice(0, 160) : '';
        const mode = source === 'notificacion' ? 'bank' : 'text';
        const text = mode === 'bank' ? (rawText || title).slice(0, 2000) : buildIngestText(title, rawText);
        if (!text.trim()) throw httpError(400, 'Falta el campo text');
        if (ratesService.needsPrewarm()) await ensureRates();
        const duplicateReply = () => send(res, 200, { ok: true, count: 0, duplicate: true, message: 'Notificación duplicada omitida.', items: [] });
        const snap = await operation(() => structuredClone(db));
        // Un reintento de una notificación ya guardada no vuelve a analizarse (ni a enviarse a la IA)
        if (notificationIngested(snap, notificationId)) return duplicateReply();
        const { items } = await parseWithAI(text, {
          baseCurrency: snap.settings.baseCurrency, mode, title, packageName: appPkg, accounts: snap.accounts, categories: allCategories(snap),
        });
        // Comprobar, guardar y recordar ocurre dentro del mismo candado: dos envíos simultáneos del mismo aviso
        // no pueden pasar ambos el filtro antes de que el primero quede registrado.
        const out = await operation(async () => {
          if (notificationIngested(db, notificationId)) return null;
          let finalItems = items;
          const dedupKey = { baseCurrency: db.settings.baseCurrency, notificationId, app: appPkg };
          if (mode === 'bank') {
            const resolved = applyNotificationAccountFallback(items, { title, app: appPkg, accounts: db.accounts });
            const { fresh, duplicateCount } = seenIngestNotifications.filterDuplicates(resolved, dedupKey);
            if (!fresh.length && duplicateCount > 0) return null;
            finalItems = fresh;
            // El analizador bancario local devuelve una sola compra o abono cuando reconoce la mención de tarjeta.
            if (fresh.length === 1 && needsNotificationCard(fresh[0])) {
              db.notificationReviews.push({ id: uid(), notificationId, item: fresh[0] });
              save();
              return { pendingReview: true, saved: [], message: 'Elige la tarjeta del aviso en Ajustes → Automatizaciones.', remember: fresh, dedupKey };
            }
          }
          const result = await commitIngest(finalItems, source, mode, { text });
          // El identificador queda guardado con el movimiento: sobrevive a reinicios y a reintentos tardíos
          if (notificationId) for (const saved of result.saved) saved.notificationId = notificationId;
          if (mode === 'bank' && result.saved.length) Object.assign(result, { remember: finalItems, dedupKey });
          return result;
        }, (result) => {
          if (result?.remember) seenIngestNotifications.remember(result.remember, result.dedupKey);
        });
        if (!out) return duplicateReply();
        if (out.pendingReview) return send(res, 202, { ok: true, count: 0, pendingReview: true, message: out.message, items: [] });
        return send(res, 200, { ok: true, count: out.saved.length, message: out.message, items: out.saved });
      }
      // Probador de notificaciones: analiza fuera del candado (la IA puede tardar) y valida igual que el registro real, sin guardar
      if (url.pathname === '/api/ingest/test' && req.method === 'POST') {
        rateLimiter.check(`ingest-test:${clientIp}`, 20, 60_000);
        const b = await readJson(req);
        const title = typeof b.title === 'string' ? b.title.trim().slice(0, 120) : '';
        const rawText = typeof b.text === 'string' ? b.text.trim().slice(0, 1800) : '';
        const appPkg = typeof (b.packageName || b.app) === 'string' ? String(b.packageName || b.app).trim().slice(0, 120) : '';
        if (!title && !rawText) throw httpError(400, 'Escribe un título o texto de notificación para probar');
        const text = (rawText || title).slice(0, 2000);
        if (ratesService.needsPrewarm()) await ensureRates();
        const snap = await operation(() => structuredClone(db));
        const out = await parseWithAI(text, {
          baseCurrency: snap.settings.baseCurrency, mode: 'bank', title, packageName: appPkg, accounts: snap.accounts, categories: allCategories(snap),
        });
        const resolved = applyNotificationAccountFallback(out.items, { title, app: appPkg, accounts: snap.accounts });
        let prepared = [];
        let error = '';
        try { prepared = prepareIngestItems(resolved, 'bank', snap, { text }); } catch (e) { error = e.status ? e.message : 'No se podría registrar.'; prepared = resolved; }
        const name = (id) => snap.accounts.find((a) => a.id === id)?.name;
        const items = prepared.map((it) => {
          if (it.creditAction === 'payment') {
            return { ...it, fromAccountName: name(it.fromAccountId) || 'Cuenta predeterminada', toAccountName: name(it.toAccountId) || 'Tarjeta por elegir' };
          }
          if (it.type === 'transfer') {
            return { ...it, fromAccountName: name(it.fromAccountId) || '', toAccountName: name(it.toAccountId) || it.toAccountName || '' };
          }
          const acc = snap.accounts.find((a) => a.id === (it.accountId || (it.creditAction ? '' : snap.settings.defaultAccountId)));
          return {
            ...it,
            accountName: acc?.name || (it.creditAction === 'purchase' ? 'Tarjeta por identificar' : 'Sin cuenta'),
            currency: it.currency || acc?.currency || snap.settings.baseCurrency,
          };
        });
        return send(res, 200, { ok: true, engine: out.engine, ignored: items.length === 0, items,
          ...(resolved.some(needsNotificationCard) ? { pendingReview: true } : error ? { error } : {}) });
      }
      if (url.pathname === '/api/parse' && req.method === 'POST') {
        const { text } = await readJson(req);
        if (!String(text || '').trim()) throw httpError(400, 'Escribe o dicta un movimiento');
        const snapshot = await operation(() => structuredClone(db));
        const input = String(text).slice(0, 4000);
        const recurring = parseRecurringPayment(input, { recurring: snapshot.recurring });
        if (recurring?.error) throw httpError(409, recurring.error);
        if (recurring?.item) return send(res, 200, { items: [recurring.item], engine: 'local' });
        const out = await parseWithAI(input, {
          baseCurrency: snapshot.settings.baseCurrency, accounts: snapshot.accounts, categories: allCategories(snapshot),
        });
        out.items = out.items.map((i) => {
          if (i.creditAction) return { ...i, currency: i.currency || snapshot.settings.baseCurrency };
          if (i.type === 'transfer') {
            const { fromAccountId, toAccountId } = resolveTransferDefaults(i, snapshot.settings.defaultAccountId);
            const fallbackTo = toAccountId || (snapshot.accounts.find((a) => a.id !== (fromAccountId || snapshot.settings.defaultAccountId))?.id || '');
            return {
              ...i,
              currency: i.currency || snapshot.settings.baseCurrency,
              fromAccountId,
              toAccountId: fallbackTo,
            };
          }
          return { ...i, currency: i.currency || snapshot.settings.baseCurrency, accountId: i.accountId || snapshot.settings.defaultAccountId };
        });
        return send(res, 200, out);
      }
      if (url.pathname === '/api/convert' && req.method === 'GET') {
        const rawAmount = url.searchParams.get('amount');
        const amount = rawAmount && rawAmount.trim() ? Number(rawAmount) : NaN;
        if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_MONEY) {
          throw httpError(400, 'Escribe un monto válido mayor que 0.');
        }
        const from = (url.searchParams.get('from') || '').trim().toUpperCase();
        if (!Object.hasOwn(FALLBACK_RATES, from)) throw httpError(400, 'Moneda no soportada');
        const rawTo = url.searchParams.get('to');
        if (rawTo !== null) {
          const explicitTo = rawTo.trim().toUpperCase();
          if (!Object.hasOwn(FALLBACK_RATES, explicitTo)) throw httpError(400, 'Moneda no soportada');
        }
        await ensureRates();
        const to = (rawTo === null ? db.settings.baseCurrency : rawTo).trim().toUpperCase();
        if (!Object.hasOwn(FALLBACK_RATES, to)) throw httpError(400, 'Moneda no soportada');
        return send(res, 200, { amount, from, to, result: await convert(amount, from, to), live: db.rates?.live ?? false });
      }
      if (url.pathname === '/api/ask' && req.method === 'POST') {
        rateLimiter.check(`ask:${clientIp}`, 20, 60_000);
        const { question: rawQuestion, history: clientHistory, stream } = await readJson(req);
        if (typeof rawQuestion !== 'string' || !rawQuestion.trim()) throw httpError(400, 'Escribe una pregunta');
        const question = rawQuestion.trim().slice(0, 1000);
        const snapshot = await operation(() => structuredClone(db));
        for (const field of ['focus', 'lastCardFocus']) {
          const ref = snapshot.assistant[field];
          if (ref?.status === 'pending' && !chatDrafts.has(ref.draftId)) snapshot.assistant[field] = null;
        }
        const categories = allCategories(snapshot);
        const money = (amount, currency = snapshot.settings.baseCurrency) => fmt(amount, currency);
        const today = new Date();
        const controller = new AbortController();
        const disconnect = () => controller.abort();
        res.once('close', disconnect);
        // La conversación guardada manda; el historial del cliente solo se usa si aún no hay nada guardado
        const stored = snapshot.assistant;
        const history = stored.messages.length || stored.threadId !== 'initial' ? assistantHistory(stored) : clientHistory;
        // Con stream, la respuesta llega en líneas JSON: avance de las consultas, texto parcial y el resultado final
        const emit = stream ? (event) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(event) + '\n'); } : null;
        if (stream) {
          res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
          emit({ type: 'status', text: aiProviderName() ? `Consultando a ${aiProviderName()}…` : 'Pensando…' });
        }
        let result;
        // El asistente valida sus propuestas contra la misma copia de los datos; si propone otra vez, la anterior se descarta
        let staged = null;
        const propose = (operations) => {
          const checked = stageOperations(operations, { db: snapshot, today: isoDate(today), categories, fmt, maxMoney: MAX_MONEY, validDate });
          if (checked.error) return checked;
          if (staged) { try { chatDrafts.discard(staged.id); } catch { /* ya no estaba */ } }
          staged = chatDrafts.store({ action: 'operations', baseCurrency: snapshot.settings.baseCurrency, ops: checked.ops });
          return staged ? { draft: staged } : { error: 'Hay demasiadas propuestas pendientes. Pide que confirme o descarte alguna antes.' };
        };
        try {
          if (res.destroyed) return;
          const recurring = parseRecurringPayment(question, { recurring: snapshot.recurring, today });
          if (recurring?.error) result = { answer: recurring.error, engine: 'local' };
          else if (recurring?.item) {
            const item = recurring.item;
            const account = snapshot.accounts.find((a) => a.id === item.accountId);
            staged = chatDrafts.store({
              action: 'operations', baseCurrency: snapshot.settings.baseCurrency, ops: [{
                ...item, kind: 'recurringPayment', title: 'Marcar como pagado · ' + item.description,
                detail: [money(item.amount, item.currency), account?.name || 'Sin cuenta', item.date].join(' · '),
              }],
            });
            result = staged ? { answer: 'Revisa el pago del recurrente antes de confirmar.', engine: 'local', draft: staged }
              : { answer: 'Hay demasiadas propuestas pendientes. Confirma o descarta alguna antes.', engine: 'local' };
          } else {
            result = await askAI(question, snapshot, money, today, history, {
              proposals: true, signal: controller.signal, categories, propose, summary: stored.summary, onEvent: emit,
            });
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          if (!stream) throw error;
          emit({ type: 'error', status: error.status || 500, error: error.status ? error.message : 'No pude responder. Intenta de nuevo.' });
          return res.end();
        } finally {
          res.removeListener('close', disconnect);
        }
        const { proposal, memory, tools, ...payload } = result;
        if (staged && staged.id !== payload.draft?.id && chatDrafts.has(staged.id)) chatDrafts.discard(staged.id);
        // Con herramientas, el borrador ya viene validado y guardado; la respuesta del modelo explica qué revisar
        if (!payload.draft && proposal) {
          const draft = stageChatDraft(proposal, snapshot, today, categories);
          if (draft) Object.assign(payload, { answer: 'Revisa la propuesta antes de confirmar.', draft });
          else payload.answer = 'No pude preparar una propuesta válida. Revisa la categoría, el monto y la moneda. Para recurrentes indica una frecuencia y una fecha inicial desde hoy.';
        }
        // Guardar la conversación no debe impedir que la persona vea la respuesta
        try {
          payload.memoryNotes = await operation(() => {
            if (db.assistant.threadId === stored.threadId) return recordExchange(question, payload, { memory, usage: result.usage });
            if (payload.draft && chatDrafts.has(payload.draft.id)) chatDrafts.discard(payload.draft.id);
            return [];
          });
          if (!payload.memoryNotes.length) delete payload.memoryNotes;
        } catch (error) {
          console.warn('[ia] no se pudo guardar la conversación:', error.message);
        }
        void summarizeOldMessages();
        if (res.destroyed) return;
        if (!stream) return send(res, 200, { ...payload, tools });
        emit({ type: 'done', ...payload, tools });
        return res.end();
      }
      const decision = url.pathname.match(/^\/api\/ask\/proposals\/([a-f0-9]{40})\/(confirm|discard|select)$/);
      if (decision && req.method === 'POST') {
        if (decision[2] === 'select') {
          const { index, choice } = await readJson(req);
          await operation(() => {
            const entry = chatDrafts.beginConfirm(decision[1]);
            try {
              const row = (entry.draft.items || entry.draft.ops || [])[index];
              const field = row?.chooseCard ? 'cardId' : ({ movimientoId: 'transactionId', nombre: 'planId', cuenta: 'accountId' })[row?.field];
              const valid = row?.chooseCard ? db.accounts.some((a) => a.id === choice && a.type === 'credito') : row?.options?.some((o) => o.id === choice);
              if (!Number.isInteger(index) || !field || !valid) throw httpError(400, 'Selección inválida.');
              const msg = db.assistant.messages.find((m) => m.draft?.id === decision[1]);
              if (!msg) throw httpError(404, 'La propuesta ya no está en esta conversación.');
              (msg.choices ||= {})[index] = choice;
              if (db.assistant.focus?.cardId && db.assistant.focus.status !== 'pending') db.assistant.lastCardFocus = db.assistant.focus;
              msg.focus = { draftId: decision[1], status: 'pending', [field]: choice };
              db.assistant.focus = msg.focus;
              save();
            } finally { chatDrafts.endConfirm(decision[1]); }
          });
          return send(res, 200, { ok: true });
        }
        if (ratesService.needsPrewarm()) await ensureRates();
        const { cardChoices, amounts } = await readJson(req);
        const draft = await decideChatDraft(decision[1], decision[2], cardChoices, amounts);
        return send(res, 200, { ok: true, draft });
      }
      if (needsRatesPrewarm(url.pathname) && ratesService.needsPrewarm()) await ensureRates();
      res.deferResponse = true;
      await operation(() => api(req, res, url));
      return res.deferredResponse?.();
    }
    if (url.pathname === '/webhook/whatsapp' && ['GET', 'POST'].includes(req.method)) {
      const replies = await whatsapp(req, res, url, clientIp);
      if (replies?.length) void Promise.allSettled(replies.map(([to, body]) => sendWhatsappReply(to, body)));
      return;
    }
    if (req.method !== 'GET') return send(res, 405, 'Método no permitido');
    return serveStatic(req, res, url);
  } catch (e) {
    res.deferResponse = false;
    if (!e.status) console.error(e);
    if (!res.headersSent && !res.writableEnded) {
      const headers = e.status === 413 ? { ...e.headers, Connection: 'close' } : (e.headers || {});
      send(res, e.status || 500, { error: e.status ? e.message : 'Error interno del servidor' }, headers);
    }
  }
});


server.listen(PORT, HOST, () => {
  console.log(`App de finanzas en http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`IA: ${aiProviderName() || 'modo local (consulta AI_PROVIDER en .env.example)'}`);
});
