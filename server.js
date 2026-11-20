// Servidor de la app de finanzas: API JSON + archivos estáticos + webhooks.
// Sin framework: solo módulos nativos de Node (>= 20).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { localStore, realtimeStore } from './lib/storage.js';
import { createOwnerSession } from './lib/session.js';
import { PLAN_PERIODS, periodBounds } from './public/plan-periods.js';
import { creditStatus } from './lib/credit.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* .env es opcional */ }

const { parseText, categorize, isoDate, norm, EXPENSE_CATEGORIES, INCOME_CATEGORIES } = await import('./lib/parser.js');
const { parseWithAI, askAI, aiProviderName } = await import('./lib/ai.js');

const PORT = Number(process.env.PORT) || 3000;
const renderOrigin = process.env.RENDER_EXTERNAL_URL;
const configuredOrigin = process.env.APP_ORIGIN || renderOrigin;
const HOST = process.env.HOST || (renderOrigin ? '0.0.0.0' : '127.0.0.1');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC = path.join(ROOT, 'public');
const firebase = process.env.DATA_BACKEND === 'firebase';
if (process.env.DATA_BACKEND && !['local', 'firebase'].includes(process.env.DATA_BACKEND)) throw new Error('DATA_BACKEND inválido');
const loopback = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const appOrigin = new URL(configuredOrigin || `http://localhost:${PORT}`);
if (appOrigin.href !== appOrigin.origin + '/') throw new Error('APP_ORIGIN debe contener solo el esquema, host y puerto');
if (!loopback && (!firebase || appOrigin.protocol !== 'https:')) throw new Error('El acceso por red requiere Firebase y APP_ORIGIN con HTTPS');
if (appOrigin.protocol !== 'https:' && (!loopback || !['localhost', '127.0.0.1', '[::1]'].includes(appOrigin.hostname))) throw new Error('APP_ORIGIN debe usar HTTPS fuera de localhost');
if (!firebase && appOrigin.protocol === 'https:') throw new Error('El acceso mediante proxy HTTPS requiere el modo Firebase');
const ownerUid = process.env.FIREBASE_OWNER_UID;
const webKey = process.env.FIREBASE_WEB_API_KEY;
let ownerSession;
let store = localStore(DB_FILE);
if (firebase) {
  const { FIREBASE_PROJECT_ID, FIREBASE_DATABASE_URL } = process.env;
  if (!FIREBASE_PROJECT_ID || !FIREBASE_DATABASE_URL || !ownerUid || !webKey) throw new Error('Completa las cuatro variables FIREBASE_* indicadas en .env.example');
  const database = new URL(FIREBASE_DATABASE_URL);
  if (database.protocol !== 'https:' || !/\.(firebaseio\.com|firebasedatabase\.app)$/.test(database.hostname) || database.username || database.password || database.port || database.pathname !== '/' || database.search || database.hash) throw new Error('FIREBASE_DATABASE_URL debe ser la URL raíz oficial de Realtime Database');
  const { initializeApp, applicationDefault, cert } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const credentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (credentialPath?.trimStart().startsWith('{')) {
    throw new Error('GOOGLE_APPLICATION_CREDENTIALS debe contener la ruta al archivo de credenciales');
  }
  let credentialJson = serviceAccount;
  if (credentialPath) {
    try {
      credentialJson = fs.readFileSync(credentialPath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('No se encontró el archivo de GOOGLE_APPLICATION_CREDENTIALS. Revisa el nombre en Secret Files y la ruta.');
      throw new Error('No se pudo leer el archivo de GOOGLE_APPLICATION_CREDENTIALS.');
    }
  }
  let credential;
  if (credentialPath || serviceAccount) {
    const source = credentialPath ? 'El archivo de GOOGLE_APPLICATION_CREDENTIALS' : 'FIREBASE_SERVICE_ACCOUNT_JSON';
    try {
      const account = JSON.parse(credentialJson.replace(/^\uFEFF/, ''));
      const usesAdc = credentialPath && ['authorized_user', 'external_account', 'external_account_authorized_user', 'impersonated_service_account'].includes(account.type);
      credential = usesAdc ? applicationDefault() : cert(account);
    } catch {
      throw new Error(`${source} debe contener un JSON de credenciales válido y completo.`);
    }
  } else if (renderOrigin) {
    throw new Error('Configura el archivo secreto de Firebase y GOOGLE_APPLICATION_CREDENTIALS en Render.');
  } else {
    credential = applicationDefault();
  }
  const auth = getAuth(initializeApp({ projectId: FIREBASE_PROJECT_ID, credential }));
  ownerSession = createOwnerSession({ auth, ownerUid, webKey, secure: appOrigin.protocol === 'https:', httpError });
  store = realtimeStore(new URL('/finanzas/v1.json', database), async () => {
    try {
      return (await credential.getAccessToken()).access_token;
    } catch (error) {
      const reason = error.response?.data?.error;
      if (reason === 'invalid_grant' || reason === 'invalid_client') {
        throw new Error('Google rechazó la credencial de Firebase. Verifica que la clave sea nueva y esté activa y que la cuenta de servicio esté habilitada.');
      }
      throw new Error('No se pudo autenticar la cuenta de servicio de Firebase. Revisa la credencial configurada.');
    }
  });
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
    budgets: {},
    plans: [],
    recurring: [],
    lists: [],
    rates: null,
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
  return { ...initial, ...saved, settings, accounts, transfers, plans: Array.isArray(saved.plans) ? saved.plans : [] };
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
function operation(fn) {
  const task = pending.then(async () => {
    if (store.needsLoad) db = hydrate(await store.load());
    const before = structuredClone(db);
    dirty = false;
    try {
      const result = await fn();
      if (dirty) await store.save(db);
      return result;
    } catch (e) {
      db = before;
      if (e.status === 409) {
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

// Tasas de respaldo aproximadas (por 1 USD); se usan solo si no hay conexión.
const FALLBACK_RATES = { USD: 1, COP: 4000, EUR: 0.92, MXN: 18, PEN: 3.7, BRL: 5.5, GBP: 0.78, ARS: 1000, CLP: 950 };
const ZERO_DECIMAL = new Set(['COP', 'CLP', 'ARS', 'JPY', 'PYG']);

async function getRates() {
  const fresh = db.rates && db.rates.live && Date.now() - db.rates.fetchedAt < 12 * 3600e3;
  if (fresh) return db.rates;
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    if (j.result !== 'success') throw new Error('respuesta inválida');
    db.rates = { rates: j.rates, fetchedAt: Date.now(), live: true };
    save();
  } catch {
    if (!db.rates) db.rates = { rates: FALLBACK_RATES, fetchedAt: Date.now(), live: false };
  }
  return db.rates;
}

async function convert(amount, from, to) {
  if (from === to) return amount;
  const { rates } = await getRates();
  if (!rates[from] || !rates[to]) throw httpError(400, `No tenemos la tasa de ${rates[from] ? to : from}. Elige otra moneda.`);
  return (amount / rates[from]) * rates[to];
}

function convertSync(amount, from, to) {
  if (from === to) return amount;
  const rates = db.rates?.rates || FALLBACK_RATES;
  if (!rates[from] || !rates[to]) return amount;
  return Math.round(((amount / rates[from]) * rates[to]) * 100) / 100;
}

const fmt = (n, cur = db.settings.baseCurrency) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: cur, maximumFractionDigits: ZERO_DECIMAL.has(cur) ? 0 : 2 }).format(n);

// ---------- Dominio ----------

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
function planAmount(value) {
  const amount = Math.round(Number(value) * 100) / 100;
  if (!(amount > 0 && amount <= Number.MAX_SAFE_INTEGER / 100)) throw httpError(400, 'Escribe un monto válido mayor que cero');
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

function allCategories() {
  const custom = db.settings.customCategories || {};
  return {
    expense: [...EXPENSE_CATEGORIES, ...(Array.isArray(custom.expense) ? custom.expense : [])],
    income: [...INCOME_CATEGORIES, ...(Array.isArray(custom.income) ? custom.income : [])],
  };
}

function creditMoney(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER / 100) throw httpError(400, `${label} no es válido`);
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
  if (previous && (cutDay !== previous.cutDay || payDay !== previous.payDay)) {
    const [year, month, day] = isoDate(new Date()).split('-').map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    const through = year * 12 + month - 1 - Number(day < Math.min(previous.cutDay, lastDay));
    if (!pastTerms.length || through > pastTerms.at(-1).through) pastTerms.push({ through, cutDay: previous.cutDay, payDay: previous.payDay });
  }
  return { limit, cutDay, payDay, remindDays, pastTerms, history: previous?.history || [], statement: previous?.statement || null };
}

/** Últimos 4 dígitos opcionales de una tarjeta, para reconocerla en las notificaciones del banco. */
function cardDigits(value) {
  const digits = String(value ?? '').trim();
  if (digits && !/^\d{4}$/.test(digits)) throw httpError(400, 'Escribe los últimos 4 dígitos de la tarjeta');
  return digits;
}

function accountView(account, date = isoDate(new Date())) {
  return { ...account, balanceBase: convertSync(account.balance, account.currency, db.settings.baseCurrency),
    ...(account.type === 'credito' ? { creditStatus: creditStatus(account, db.transfers, date, db.transactions) } : {}) };
}

function canConfigureAsCredit(account) {
  const { id, type, balance } = account;
  return ['banco', 'tarjeta'].includes(type) && balance === 0 && id !== db.settings.defaultAccountId
    && !db.transactions.some((t) => t.accountId === id)
    && !db.transfers.some((t) => t.fromAccountId === id || t.toAccountId === id)
    && !db.recurring.some((r) => r.accountId === id);
}

async function buildTx(input, source = 'manual', previous) {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'Escribe un monto mayor que 0.');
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
  const sameAmount = previous?.amount === amount && previous.currency === currency;
  let amountAccount = null;
  if (acc) {
    amountAccount = sameAmount && previous.accountId === acc.id && Number.isFinite(previous.amountAccount)
      ? previous.amountAccount : Math.round((await convert(amount, currency, acc.currency)) * 100) / 100;
  }
  return {
    id: uid(),
    type,
    amount,
    currency,
    amountBase: sameAmount && Number.isFinite(previous.amountBase)
      ? previous.amountBase : Math.round((await convert(amount, currency, db.settings.baseCurrency)) * 100) / 100,
    accountId: acc ? acc.id : null,
    installments,
    amountAccount,
    description: description || category,
    note: typeof input.note === 'string' ? input.note.trim().slice(0, 500) : '',
    category,
    date: validDate(input.date) ? input.date : isoDate(new Date()),
    tags: cleanTags(input.tags),
    source: input.source || source,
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

function makeRefund(purchaseId, input, ledger = db.transactions) {
  const tx = ledger.find((item) => item.id === purchaseId);
  if (!tx || tx.type !== 'expense' || tx.refundOf || !db.accounts.some((a) => a.id === tx.accountId && a.type === 'credito')) {
    throw httpError(400, 'Elige una compra de esta tarjeta para la devolución');
  }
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
async function createTransfer(b) {
  if (b.fromAccountId === '__external__') return createExternalPayment(b);
  const from = db.accounts.find((a) => a.id === (b.fromAccountId || (b.creditAction === 'payment' ? null : db.settings.defaultAccountId)));
  let to = db.accounts.find((a) => a.id === b.toAccountId);
  const newName = b.toAccountId === '__new__' ? String(b.toAccountName || '').trim().slice(0, 40) : '';
  if (!to && newName && from) {
    to = db.accounts.find((a) => norm(a.name) === norm(newName));
    if (!to) {
      to = { id: uid(), name: newName, type: 'bolsillo', currency: from.currency, balance: 0, createdAt: new Date().toISOString() };
      db.accounts.push(to);
    }
  }
  if (!from || !to) throw httpError(400, 'Para transferir indica una cuenta de origen y una de destino que existan');
  if (from.id === to.id) throw httpError(400, 'Elige dos cuentas diferentes');
  if (from.type === 'credito') throw httpError(400, 'El origen debe ser una cuenta con saldo, no una tarjeta de crédito');
  if (b.creditAction === 'payment' && to.type !== 'credito') throw httpError(400, 'Selecciona la tarjeta de crédito que vas a abonar');
  const rawAmount = Number(b.amount);
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) throw httpError(400, 'Escribe un monto mayor que 0.');
  const srcCurrency = String(b.currency || from.currency).toUpperCase();
  const tr = {
    id: uid(),
    fromAccountId: from.id,
    toAccountId: to.id,
    amount: Math.round((await convert(rawAmount, srcCurrency, from.currency)) * 100) / 100,
    fromCurrency: from.currency,
    toAmount: Math.round((await convert(rawAmount, srcCurrency, to.currency)) * 100) / 100,
    toCurrency: to.currency,
    ...(to.type === 'credito' ? { kind: 'creditPayment' } : {}),
    description: String(b.description || (to.type === 'credito' ? `Abono a ${to.name}` : `Transferencia de ${from.name} a ${to.name}`)).trim().slice(0, 120),
    date: validDate(b.date) ? b.date : isoDate(new Date()),
    createdAt: new Date().toISOString(),
  };
  applyTransferBalances(tr, 1);
  db.transfers.push(tr);
  return tr;
}

/** Guarda gastos, ingresos y transferencias de una sola vez: si algo falla, no se guarda nada. */
async function addTransactions(items, source) {
  const built = [];
  for (const it of items) {
    if (it?.type === 'transfer') { built.push(await createTransfer(it)); continue; }
    const tx = await buildTx(it, source);
    db.transactions.push(tx);
    applyTxAccount(tx, 1);
    built.push(tx);
  }
  save();
  return built;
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

/** Genera los movimientos recurrentes vencidos hasta hoy. */
async function runRecurring(rules = db.recurring) {
  const today = isoDate(new Date());
  let created = 0;
  for (const r of rules) {
    // Older records did not store their original day; recover it from the first occurrence.
    if (!r.anchorDate) {
      r.anchorDate = db.transactions.filter((t) => t.recurringId === r.id && validDate(t.date))
        .reduce((first, t) => t.date < first ? t.date : first, r.nextDate);
      if (r.frequency === 'monthly' || r.frequency === 'yearly') {
        const [y, nextMonth] = r.nextDate.split('-').map(Number);
        const m = r.frequency === 'yearly' ? Number(r.anchorDate.slice(5, 7)) : nextMonth;
        r.nextDate = isoDate(new Date(y, m - 1, Math.min(Number(r.anchorDate.slice(8)), new Date(y, m, 0).getDate())));
      }
      save();
    }
    let guard = 0;
    while (r.active && r.nextDate <= today && guard++ < 400) {
      const tx = await buildTx({ ...r, date: r.nextDate }, 'recurrente');
      tx.recurringId = r.id;
      db.transactions.push(tx);
      applyTxAccount(tx, 1);
      r.nextDate = advance(r.nextDate, r.frequency, r.anchorDate);
      created++;
    }
  }
  if (created) save();
  return created;
}

const chatDrafts = new Map();
const CHAT_DRAFT_TTL = 15 * 60 * 1000;

function stageChatDraft(proposal, snapshot, today) {
  const date = isoDate(today);
  const baseCurrency = snapshot.settings.baseCurrency;
  const draft = { action: proposal.action, baseCurrency };
  const positive = (amount) => typeof amount === 'number' && Number.isFinite(amount) && amount > 0 && amount <= Number.MAX_SAFE_INTEGER / 100;
  if (draft.action === 'budget') {
    if (!Array.isArray(proposal.budgets) || !proposal.budgets.length || proposal.budgets.length > EXPENSE_CATEGORIES.length) return null;
    const categories = new Set();
    draft.budgets = [];
    for (const row of proposal.budgets) {
      if (!EXPENSE_CATEGORIES.includes(row?.category) || !positive(row.amount) || categories.has(row.category)) return null;
      categories.add(row.category);
      draft.budgets.push({ category: row.category, amount: row.amount, previous: snapshot.budgets[row.category] ?? null });
    }
  } else {
    if (!Array.isArray(proposal.items) || !proposal.items.length || proposal.items.length > 10) return null;
    if (draft.action === 'recurring' && proposal.items.length !== 1) return null;
    draft.items = [];
    for (const row of proposal.items) {
      const description = typeof row?.description === 'string' ? row.description.trim().slice(0, 120) : '';
      const currency = typeof row?.currency === 'string' ? row.currency.trim().toUpperCase() || baseCurrency : baseCurrency;
      if (!description || !positive(row.amount) || !Object.hasOwn(FALLBACK_RATES, currency)) return null;
      const category = EXPENSE_CATEGORIES.includes(row.category) ? row.category : categorize(description, 'expense');
      const defaultId = row.accountId || row.account ? null : snapshot.settings.defaultAccountId;
      const acc = resolveAccount(row, snapshot.accounts, defaultId);
      if ((!acc && (row.accountId || row.account)) || (row.creditAction === 'purchase' && acc?.type !== 'credito')) return null;
      const accountFields = acc ? { accountId: acc.id, account: acc.name } : {};
      if (draft.action === 'recurring') {
        if (!['daily', 'weekly', 'monthly', 'yearly'].includes(row.frequency) || !validDate(row.date) || row.date < date) return null;
        draft.items.push({ description, amount: row.amount, currency, category, date: row.date, frequency: row.frequency, recordToday: row.date === date, ...accountFields });
      } else {
        if (row.date && !validDate(row.date)) return null;
        const installments = row.installments ?? 1;
        if (!Number.isInteger(installments) || installments < 1 || installments > 120 || (installments > 1 && acc?.type !== 'credito')) return null;
        draft.items.push({ description, amount: row.amount, currency, category, date: row.date || date, ...accountFields,
          ...(acc?.type === 'credito' ? { creditAction: 'purchase', installments } : {}) });
      }
    }
  }
  for (const [id, entry] of chatDrafts) {
    if (!entry.busy && entry.expires <= Date.now()) chatDrafts.delete(id);
  }
  if (chatDrafts.size >= 100) return null;
  const id = crypto.randomBytes(20).toString('hex');
  chatDrafts.set(id, { draft, expires: Date.now() + CHAT_DRAFT_TTL, busy: false });
  return { id, ...draft };
}

async function decideChatDraft(id, decision) {
  const entry = chatDrafts.get(id);
  if (!entry || entry.expires <= Date.now()) throw httpError(404, 'La propuesta ya no está disponible. Pide una nueva si aún la necesitas.');
  if (entry.busy) throw httpError(409, 'La propuesta se está guardando. Espera el resultado.');
  if (decision === 'discard') {
    chatDrafts.delete(id);
    return;
  }
  entry.busy = true;
  try {
    await operation(async () => {
      const { draft } = entry;
      if (entry.expires <= Date.now()) throw httpError(404, 'La propuesta venció. Pide una nueva.');
      if (db.settings.baseCurrency !== draft.baseCurrency) throw httpError(409, 'Cambió la moneda principal. Pide una propuesta nueva.');
      if (draft.action === 'budget') {
        const stale = draft.budgets.some(row => {
          const current = db.budgets[row.category] ?? null;
          return current !== row.previous && current !== row.amount;
        });
        if (stale) throw httpError(409, 'Cambió uno de esos presupuestos. Pide una propuesta nueva.');
        for (const row of draft.budgets) db.budgets[row.category] = row.amount;
      } else if (draft.action === 'recurring') {
        if (db.recurring.some(r => r.id === id)) return;
        const item = draft.items[0];
        const today = isoDate(new Date());
        if (item.date < today || item.recordToday !== (item.date === today)) throw httpError(409, 'Cambió el día de registro. Pide una propuesta nueva.');
        const rule = {
          id, description: item.description, amount: item.amount, currency: item.currency, category: item.category,
          type: 'expense', tags: [], frequency: item.frequency, nextDate: item.date, anchorDate: item.date, active: true,
          accountId: item.accountId || db.settings.defaultAccountId,
        };
        db.recurring.push(rule);
        await runRecurring([rule]);
      } else {
        for (const [index, item] of draft.items.entries()) {
          const txId = id + String(index);
          if (db.transactions.some(t => t.id === txId)) continue;
          const tx = await buildTx({ ...item, type: 'expense' }, 'chat');
          db.transactions.push({ ...tx, id: txId });
          applyTxAccount(tx, 1);
        }
      }
      save();
    });
    chatDrafts.delete(id);
  } finally {
    entry.busy = false;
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

/** Punto común para WhatsApp, notificaciones de Android y Apple Shortcuts. */
async function ingest(text, source) {
  const mode = source === 'notificacion' ? 'bank' : 'text';
  const { items } = await parseWithAI(text, { baseCurrency: db.settings.baseCurrency, mode, accounts: db.accounts });
  if (!items.length) return { saved: [], message: 'No encontré un monto. Prueba con «almuerzo 20 mil».' };
  // El aviso de un abono a la tarjeta viene del banco que lo debitó; sin cuenta reconocida se usa la predeterminada,
  // igual que con las compras con débito
  if (mode === 'bank') for (const it of items) if (it.creditAction === 'payment' && !it.fromAccountId) it.fromAccountId = db.settings.defaultAccountId;
  if (items.some((it) => it.creditAction && !(it.creditAction === 'purchase' ? it.accountId : it.toAccountId))) {
    const names = db.accounts.filter((a) => a.type === 'credito').map((a) => a.name);
    throw httpError(400, !names.length ? 'Primero agrega una tarjeta de crédito en Bolsillo.'
      : mode === 'bank' ? 'No reconocí la tarjeta. Agrega sus últimos 4 dígitos en Bolsillo → Editar tarjeta.'
        : `No sé qué tarjeta usar. Nómbrala en el mensaje: ${names.join(', ')}.`);
  }
  const saved = await addTransactions(items, source);
  const cards = [...new Set(saved.map((tx) => tx.accountId))].map((id) => db.accounts.find((a) => a.id === id && a.type === 'credito')).filter(Boolean);
  const warnings = cards.map((card) => ({ card, over: creditStatus(card, db.transfers, isoDate(new Date())).overLimit }))
    .filter(({ over }) => over > 0).map(({ card, over }) => `Aviso: ${card.name} supera el cupo por ${fmt(over, card.currency)}.`);
  return { saved, message: [`Registrado (${saved.length}):`, ...saved.map(summaryLine), ...warnings].join('\n') };
}

// ---------- CSV ----------

const CSV_COLUMNS = ['fecha', 'tipo', 'descripcion', 'categoria', 'monto', 'moneda', 'monto_base', 'etiquetas', 'origen', 'cuenta', 'cuotas', 'id_movimiento', 'compra_original'];
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

function exportCsv() {
  const rows = [...db.transactions].sort((a, b) => b.date.localeCompare(a.date)).map((t) =>
    [t.date, t.type === 'income' ? 'ingreso' : 'gasto', t.description, t.category, t.amount, t.currency, t.amountBase, t.tags.join(' '), t.source,
      db.accounts.find((a) => a.id === t.accountId)?.name ?? '', t.installments || '', t.id, t.refundOf || ''].map(csvCell).join(','));
  return '﻿' + [CSV_COLUMNS.join(','), ...rows].join('\r\n');
}

function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const HEADER_ALIASES = {
  date: ['fecha', 'date', 'dia'],
  description: ['descripcion', 'description', 'concepto', 'detalle', 'nombre', 'comercio'],
  amount: ['monto', 'amount', 'valor', 'importe', 'cantidad', 'total'],
  type: ['tipo', 'type'],
  category: ['categoria', 'category'],
  currency: ['moneda', 'currency', 'divisa'],
  tags: ['etiquetas', 'tags', 'etiqueta'],
  account: ['cuenta', 'account'],
  installments: ['cuotas'], exportId: ['id_movimiento'], refundOf: ['compra_original'],
};

function parseCsvAmount(s) {
  const neg = /^\s*[-(]/.test(s);
  const clean = s.replace(/[^\d.,]/g, '');
  if (!clean) return NaN;
  let n;
  if (/^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/.test(clean)) {
    const dec = clean.match(/[.,](\d{1,2})$/);
    n = Number((dec ? clean.slice(0, dec.index) : clean).replace(/[.,]/g, '') + (dec ? '.' + dec[1] : ''));
  } else n = Number(clean.replace(',', '.'));
  return neg ? -n : n;
}

function parseCsvDate(s) {
  s = s.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

const movementKey = (t) => JSON.stringify([t.date, t.type, t.amount, t.currency, norm(t.description).trim().replace(/\s+/g, ' ')]);

async function importCsv(text, preview = false) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw httpError(400, 'El archivo CSV está vacío. Revisa que tenga una fila por movimiento.');
  const header = rows[0].map((h) => norm(h.trim()).replace(/[^a-z_]/g, ''));
  const col = {};
  for (const [field, names] of Object.entries(HEADER_ALIASES)) col[field] = header.findIndex((h) => names.includes(h));
  if (col.amount < 0) throw httpError(400, 'El CSV necesita una columna de monto (monto, valor, importe o amount)');
  const data = rows.slice(1);
  const ownExport = header.includes('monto_base') && header.includes('origen');
  const parseAmount = (value) => ownExport && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ? Number(value) : parseCsvAmount(value);
  const signed = data.some((r) => parseAmount((r[col.amount] || '').trim()) < 0);
  const items = [];
  let skipped = 0;
  for (const r of data) {
    const get = (f) => (col[f] >= 0 ? (r[col[f]] || '').trim() : '');
    const raw = parseAmount(get('amount'));
    if (!Number.isFinite(raw) || raw === 0) { skipped++; continue; }
    const t = norm(get('type'));
    const type = t ? (/ingreso|income|abono|credito/.test(t) ? 'income' : 'expense') : signed ? (raw < 0 ? 'expense' : 'income') : 'expense';
    const date = parseCsvDate(get('date'));
    if (get('date') && !validDate(date)) { skipped++; continue; }
    items.push({
      type, amount: Math.abs(raw), currency: get('currency') || undefined, description: get('description'),
      installments: get('installments') || 1, exportId: get('exportId'), refundOf: ownExport && get('refundOf'),
      category: get('category'), date: date || undefined, tags: get('tags'),
      ...(get('account') ? { account: get('account') } : {}),
    });
  }
  const counts = new Map();
  const count = (key) => counts.set(key, (counts.get(key) || 0) + 1);
  for (const tx of db.transactions) {
    count(movementKey(tx));
    if (tx.csvUndatedKey) count(tx.csvUndatedKey);
  }
  const additions = [];
  const linked = new Map();
  const referenced = new Set(items.filter((item) => item.refundOf).map((item) => item.refundOf));
  const matched = new Set();
  const ledger = [...db.transactions];
  let duplicates = 0;
  for (const item of items.filter((row) => !row.refundOf)) {
    const tx = await buildTx(item, 'csv');
    const key = item.date ? movementKey(tx) : 'sin-fecha:' + crypto.createHash('sha256').update(movementKey({ ...tx, date: null })).digest('hex');
    const remaining = counts.get(key) || 0;
    if (remaining) {
      if (referenced.has(item.exportId)) {
        const matches = db.transactions.filter((entry) => !matched.has(entry.id) && movementKey(entry) === key);
        const match = matches.find((entry) => entry.id === item.exportId) || matches[0];
        if (match) { linked.set(item.exportId, match.id); matched.add(match.id); }
      }
      counts.set(key, remaining - 1); duplicates++; continue;
    }
    if (!item.date) tx.csvUndatedKey = key;
    additions.push(tx);
    ledger.push(tx);
    if (item.exportId) linked.set(item.exportId, tx.id);
  }
  for (const item of items.filter((row) => row.refundOf)) {
    const purchaseId = linked.get(item.refundOf) || item.refundOf;
    const match = db.transactions.find((tx) => !matched.has(tx.id) && tx.refundOf === purchaseId && tx.amount === -item.amount && tx.date === item.date);
    if (match) { matched.add(match.id); duplicates++; continue; }
    if (!ledger.some((entry) => entry.id === purchaseId)) { skipped++; continue; }
    const refund = makeRefund(purchaseId, item, ledger);
    additions.push(refund);
    ledger.push(refund);
  }
  if (!preview && additions.length) {
    db.transactions.push(...additions);
    for (const tx of additions) applyTxAccount(tx, 1);
    save();
  }
  return { imported: preview ? 0 : additions.length, pending: additions.length, skipped, duplicates };
}

// ---------- Datos de ejemplo ----------

async function loadDemo() {
  if (db.transactions.length || db.accounts.some((a) => a.type === 'credito') || Object.keys(db.budgets).length
    || db.plans.length || db.recurring.length || db.lists.length) {
    throw httpError(409, 'Los datos de ejemplo solo se cargan cuando no hay datos registrados');
  }
  const today = new Date();
  const day = (offset) => isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset));
  const k = { COP: 1, USD: 1 / 4000, EUR: 1 / 4300, MXN: 1 / 220 }[db.settings.baseCurrency] ?? 1 / 4000;
  const cur = db.settings.baseCurrency;
  const roundAmt = (v) => Math.max(1, Math.round(v * k * 100) / 100);
  const bancolombia = { id: uid(), name: 'Bancolombia', type: 'banco', currency: cur, balance: roundAmt(2500000), createdAt: new Date().toISOString() };
  const nequi = { id: uid(), name: 'Nequi', type: 'billetera', currency: cur, balance: roundAmt(450000), createdAt: new Date().toISOString() };
  const efectivo = db.accounts.find((a) => a.id === 'efectivo') || db.accounts[0];
  if (efectivo) efectivo.balance = roundAmt(250000);
  if (!db.accounts.some((a) => a.name === 'Bancolombia')) db.accounts.push(bancolombia);
  if (!db.accounts.some((a) => a.name === 'Nequi')) db.accounts.push(nequi);

  const items = [];
  const add = (offset, type, amount, description, category, tags = [], accountId = efectivo?.id) =>
    items.push({ type, amount: roundAmt(amount), description, category, date: day(offset), tags, accountId });
  for (let m = 0; m < 6; m++) {
    const o = m * 30;
    add(o + 10, 'income', 4200000 + (m % 2) * 150000, 'Salario', 'Salario', [], bancolombia.id);
    if (m % 2 === 0) add(o + 4, 'income', 650000, 'Proyecto de diseño', 'Freelance', ['cliente'], bancolombia.id);
    add(o + 9, 'expense', 1300000, 'Arriendo', 'Vivienda', [], bancolombia.id);
    add(o + 8, 'expense', 185000 + m * 6000, 'Servicios públicos', 'Servicios', [], bancolombia.id);
    add(o + 7, 'expense', 420000 - m * 15000, 'Mercado del mes', 'Mercado', [], bancolombia.id);
    add(o + 6, 'expense', 89000, 'Internet', 'Servicios', [], nequi.id);
    add(o + 5, 'expense', 26900, 'Netflix', 'Entretenimiento', ['suscripcion'], nequi.id);
    add(o + 3, 'expense', 95000 + m * 9000, 'Gasolina', 'Transporte', [], nequi.id);
    add(o + 2, 'expense', 64000, 'Cena con amigos', 'Comida', ['salidas'], nequi.id);
    add(o + 1, 'expense', 18500, 'Almuerzo', 'Comida', [], efectivo?.id);
    add(o + 12, 'expense', 140000 - m * 10000, 'Ropa', 'Compras', [], bancolombia.id);
    add(o + 14, 'expense', 52000, 'Farmacia', 'Salud', [], nequi.id);
    add(o + 16, 'expense', 23000, 'Taxi', 'Transporte', [], efectivo?.id);
  }
  await addTransactions(items, 'demo');
  // El historial de ejemplo no debe distorsionar los saldos: quedan en valores realistas
  if (efectivo) efectivo.balance = roundAmt(250000);
  bancolombia.balance = roundAmt(2500000);
  nequi.balance = roundAmt(450000);
  db.budgets = { ...db.budgets, Comida: Math.round(450000 * k), Mercado: Math.round(500000 * k), Transporte: Math.round(250000 * k), Entretenimiento: Math.round(120000 * k) };
  if (!db.recurring.length) {
    db.recurring.push({ id: uid(), type: 'expense', amount: roundAmt(26900), currency: cur, description: 'Netflix', category: 'Entretenimiento', frequency: 'monthly', nextDate: advance(day(5), 'monthly'), tags: ['suscripcion'], accountId: nequi.id, active: true });
  }
  if (!db.lists.length) {
    db.lists.push({
      id: uid(), code: crypto.randomBytes(5).toString('hex'), name: 'Viaje a la costa', members: ['Yo', 'Ana', 'Luis'], createdAt: new Date().toISOString(),
      expenses: [
        { id: uid(), description: 'Hospedaje', amount: Math.round(900000 * k), paidBy: 'Yo', participants: ['Yo', 'Ana', 'Luis'], date: day(3) },
        { id: uid(), description: 'Gasolina y peajes', amount: Math.round(240000 * k), paidBy: 'Ana', participants: ['Yo', 'Ana', 'Luis'], date: day(3) },
        { id: uid(), description: 'Cena', amount: Math.round(180000 * k), paidBy: 'Luis', participants: ['Yo', 'Luis'], date: day(2) },
      ].map((expense) => ({ ...expense, createdAt: today.toISOString() })),
    });
  }
  save();
}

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
  res.writeHead(status, { 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(payload);
}

function readBody(req, limit = 8e6) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(httpError(413, 'Cuerpo demasiado grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw httpError(400, 'JSON inválido'); }
}

const safeEqual = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function publicState() {
  const today = isoDate(new Date());
  return {
    settings: db.settings,
    accounts: db.accounts.map((a) => accountView(a, today)),
    transfers: db.transfers.map((tr) => ({ ...tr, amountBase: tr.toCurrency === db.settings.baseCurrency
      ? tr.toAmount : convertSync(tr.amount, tr.fromCurrency, db.settings.baseCurrency) })),
    transactions: db.transactions,
    budgets: db.budgets,
    plans: db.plans,
    recurring: db.recurring,
    lists: db.lists.map(({ code, name, members, expenses }) => ({ code, name, members: members.length, total: expenses.filter((e) => !e.settlement).reduce((s, e) => s + e.amount, 0) })),
    categories: allCategories(),
    customCategories: db.settings.customCategories || { expense: [], income: [] },
    cloud: firebase,
    ai: Boolean(aiProviderName()),
    aiProvider: aiProviderName(),
    rates: db.rates ? { live: db.rates.live, fetchedAt: db.rates.fetchedAt } : null,
    currencies: Object.keys(FALLBACK_RATES),
    whatsapp: !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID && process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_ALLOWED_NUMBERS),
  };
}

const findList = (code) => { const l = db.lists.find((x) => x.code === code); if (!l) throw httpError(404, 'No encontramos esa lista. Revisa el enlace o pide uno nuevo.'); return l; };

// Deshacer recupera el registro original, incluida la hora que asignó el servidor.
const deletedMovements = new Map();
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
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'Escribe un monto mayor que 0.');
  if (!list.members.includes(b.paidBy)) throw httpError(400, 'Quien pagó debe ser miembro de la lista');
  const participants = (b.participants || []).filter((p) => list.members.includes(p));
  if (!participants.length) throw httpError(400, 'Elige al menos un participante');
  const now = new Date();
  return { id: uid(), description: String(b.description || 'Gasto').trim().slice(0, 80), amount, paidBy: b.paidBy, participants,
    settlement: !!b.settlement, date: validDate(b.date) ? b.date : isoDate(now), createdAt: now.toISOString() };
}

async function api(req, res, url) {
  const p = url.pathname;
  const M = req.method;
  let m;

  if (p === '/api/state' && M === 'GET') { await runRecurring(); return send(res, 200, publicState()); }

  if (p === '/api/parse' && M === 'POST') {
    const { text } = await readJson(req);
    if (!String(text || '').trim()) throw httpError(400, 'Escribe o dicta un movimiento');
    const out = await parseWithAI(String(text).slice(0, 4000), { baseCurrency: db.settings.baseCurrency, accounts: db.accounts, categories: allCategories() });
    out.items = out.items.map((i) => i.creditAction ? { ...i, currency: i.currency || db.settings.baseCurrency } : i.type === 'transfer'
      ? {
          ...i,
          currency: i.currency || db.settings.baseCurrency,
          fromAccountId: i.fromAccountId || db.settings.defaultAccountId,
          toAccountId: i.toAccountId || (i.toAccountName ? '__new__' : (db.accounts.find((a) => a.id !== (i.fromAccountId || db.settings.defaultAccountId))?.id || '')),
        }
      : { ...i, currency: i.currency || db.settings.baseCurrency, accountId: i.accountId || db.settings.defaultAccountId });
    return send(res, 200, out);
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
    const balance = credit ? -creditMoney(b.initialDebt ?? 0, 'La deuda inicial')
      : b.balance === '' || b.balance === undefined ? 0 : Number(b.balance);
    if (!Number.isFinite(balance)) throw httpError(400, 'Escribe el saldo solo con números, por ejemplo 150000.');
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
    const { cutDate, dueDate, total, minimum, externalPaid } = await readJson(req);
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
    if (prior && prior.cutDate !== cutDate) {
      for (const tr of db.transfers) if (tr.toAccountId === acc.id && tr.legacyCutDate === prior.cutDate) tr.legacyCutDate = cutDate;
    }
    const statements = saved.filter((st) => st !== prior);
    statements.push({ cutDate, dueDate, total: due, minimum: min, externalPaid: other });
    statements.sort((a, b) => a.cutDate.localeCompare(b.cutDate));
    acc.credit.statement = statements.pop();
    acc.credit.history = statements;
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
        const balance = Number(b.balance);
        if (!Number.isFinite(balance)) throw httpError(400, 'Escribe el saldo solo con números, por ejemplo 150000.');
        acc.balance = Math.round(balance * 100) / 100;
      }
      if (b.isDefault && acc.type !== 'credito') db.settings.defaultAccountId = acc.id;
      save();
      return send(res, 200, accountView(acc));
    }
    if (M === 'DELETE') {
      if (db.accounts.length <= 1) throw httpError(409, 'Bolsillo necesita al menos una cuenta. Crea otra antes de eliminar esta.');
      // Una tarjeta sin deuda se puede eliminar: sus compras quedan sin cuenta y sus abonos muestran «Cuenta eliminada»
      if (acc.type === 'credito' && acc.balance < 0) throw httpError(409, 'Paga la deuda de la tarjeta antes de eliminarla');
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
    const i = db.transactions.findIndex((t) => t.id === m[1]);
    if (i < 0) throw httpError(404, 'Ese movimiento ya no existe. Recarga Bolsillo para ver la lista al día.');
    const refunds = db.transactions.filter((tx) => tx.refundOf === m[1]);
    if (refunds.length && M === 'DELETE') {
      throw httpError(409, 'Para eliminar la compra, elimina primero sus devoluciones vinculadas');
    }
    if (M === 'PUT' && db.transactions[i].refundOf) throw httpError(409, 'Para corregir la devolución, elimínala y regístrala de nuevo');
    if (M === 'PUT') {
      const old = db.transactions[i];
      // Un movimiento que no tenía cuenta sigue sin cuenta salvo que la edición la indique
      const tx = await buildTx({ accountId: null, ...old, ...(await readJson(req)) }, old.source, old);
      if (refunds.length && (tx.amount !== old.amount || tx.accountId !== old.accountId || tx.currency !== old.currency
        || refunds.some((refund) => tx.date > refund.date))) {
        throw httpError(409, 'Revisa las devoluciones vinculadas antes de cambiar los importes, la tarjeta o la fecha de esta compra');
      }
      for (const refund of refunds) {
        refund.description = `Devolución · ${tx.description}`;
        refund.category = tx.category;
      }
      applyTxAccount(old, -1);
      applyTxAccount(tx, 1);
      db.transactions[i] = { ...old, ...tx, id: old.id, source: old.source };
      save();
      return send(res, 200, db.transactions[i]);
    }
    if (M === 'DELETE') {
      const [old] = db.transactions.splice(i, 1);
      applyTxAccount(old, -1);
      save();
      return send(res, 200, undoDeletion('transactions', old));
    }
  }

  if (p === '/api/budgets' && M === 'PUT') {
    const b = await readJson(req);
    db.budgets = {};
    for (const c of allCategories().expense) { const v = Number(b[c]); if (Number.isFinite(v) && v > 0) db.budgets[c] = v; }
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
      if (total + value > Number.MAX_SAFE_INTEGER / 100) throw httpError(400, 'El aporte supera el monto permitido');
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
    const b = await readJson(req);
    const base = await buildTx(b);
    if (!['daily', 'weekly', 'monthly', 'yearly'].includes(b.frequency)) throw httpError(400, 'Elige cada cuánto se repite: diario, semanal, mensual o anual.');
    if (b.nextDate && !validDate(b.nextDate)) throw httpError(400, 'Elige una fecha de inicio válida.');
    const start = b.nextDate || isoDate(new Date());
    const r = { id: uid(), type: base.type, amount: base.amount, currency: base.currency, description: base.description, category: base.category, tags: base.tags, accountId: base.accountId || db.settings.defaultAccountId, frequency: b.frequency, nextDate: start, anchorDate: start, active: true };
    db.recurring.push(r);
    save();
    await runRecurring();
    return send(res, 201, r);
  }
  if ((m = p.match(/^\/api\/recurring\/(\w+)$/))) {
    const i = db.recurring.findIndex((r) => r.id === m[1]);
    if (i < 0) throw httpError(404, 'Ese recurrente ya no existe. Recarga Bolsillo para ver la lista al día.');
    if (M === 'PUT') { const b = await readJson(req); if (typeof b.active === 'boolean') db.recurring[i].active = b.active; save(); return send(res, 200, db.recurring[i]); }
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
    if (M === 'GET') return send(res, 200, { ...list, baseCurrency: db.settings.baseCurrency, cloud: firebase });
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
    if (b.baseCurrency && b.baseCurrency !== db.settings.baseCurrency) {
      const cur = String(b.baseCurrency).toUpperCase();
      const { rates } = await getRates();
      if (!rates[cur]) throw httpError(400, 'Esa moneda no está disponible. Elige otra de la lista.');
      db.settings.baseCurrency = cur;
      for (const t of db.transactions) t.amountBase = Math.round((await convert(t.amount, t.currency, cur)) * 100) / 100;
      for (const plan of db.plans) if (plan.kind === 'limit') {
        plan.amount = Math.max(0.01, Math.round((await convert(plan.amount, plan.currency, cur)) * 100) / 100);
        plan.currency = cur;
      }
    }
    save();
    return send(res, 200, db.settings);
  }

  if (p === '/api/convert' && M === 'GET') {
    const amount = Number(url.searchParams.get('amount'));
    const from = (url.searchParams.get('from') || '').toUpperCase();
    const to = (url.searchParams.get('to') || db.settings.baseCurrency).toUpperCase();
    if (!Number.isFinite(amount)) throw httpError(400, 'Escribe un monto mayor que 0.');
    return send(res, 200, { amount, from, to, result: await convert(amount, from, to), live: db.rates?.live ?? false });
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
    const settings = { ...db.settings, defaultAccountId: 'efectivo' };
    db = { ...freshDb(), settings };
    db.accounts[0].currency = settings.baseCurrency;
    save();
    return send(res, 200, { ok: true });
  }

  // Entrada para automatizaciones (Android, Apple Shortcuts, scripts). Requiere token.
  if (p === '/api/ingest' && M === 'POST') {
    const buf = await readBody(req, 1e5);
    let b = {};
    const raw = buf.toString('utf8');
    try { b = JSON.parse(raw); } catch { b = { text: raw }; }
    const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1];
    if (!token || !safeEqual(token, db.settings.token)) throw httpError(401, 'Token inválido');
    const source = ['notificacion', 'atajo', 'whatsapp'].includes(b.source) ? b.source : 'atajo';
    const text = [b.title, b.text].filter(Boolean).join(': ').slice(0, 2000);
    if (!text.trim()) throw httpError(400, 'Falta el campo text');
    const out = await ingest(text, source);
    return send(res, 200, { ok: true, count: out.saved.length, message: out.message, items: out.saved });
  }

  throw httpError(404, 'Ruta no encontrada');
}

// ---------- WhatsApp (Meta Cloud API) ----------

async function whatsappReply(to, body) {
  const { WHATSAPP_TOKEN, WHATSAPP_PHONE_ID } = process.env;
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_ID) return;
  try {
    await fetch(`https://graph.facebook.com/v21.0/${WHATSAPP_PHONE_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: body.slice(0, 4000) } }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) { console.warn('[whatsapp] no se pudo responder:', e.message); }
}

async function whatsapp(req, res, url) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  const allowed = (process.env.WHATSAPP_ALLOWED_NUMBERS || '').split(',').map((s) => s.replace(/\D/g, '')).filter(Boolean);
  if (!secret || !allowed.length) throw httpError(404, 'WhatsApp no configurado');
  if (req.method === 'GET') {
    // Verificación del webhook: Meta envía hub.verify_token y espera hub.challenge de vuelta
    const ok = url.searchParams.get('hub.mode') === 'subscribe' && safeEqual(url.searchParams.get('hub.verify_token') || '', db.settings.token);
    return send(res, ok ? 200 : 403, ok ? url.searchParams.get('hub.challenge') || '' : 'Token de verificación inválido');
  }
  const raw = await readBody(req, 1e6);
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  if (!safeEqual(req.headers['x-hub-signature-256'] || '', expected)) return send(res, 401, 'Firma inválida');
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { throw httpError(400, 'JSON inválido'); }
  const replies = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      for (const msg of change.value?.messages || []) {
        if (msg.type !== 'text' || !msg.text?.body) continue;
        if (!allowed.includes(String(msg.from))) continue;
        const text = msg.text.body.trim();
        try {
          if (text.startsWith('?')) {
            const { answer } = await askAI(text.slice(1).trim() || 'resumen', db, fmt);
            replies.push([msg.from, answer]);
          } else {
            if (msg.id && (db.transactions.some((t) => t.whatsappId === msg.id) || db.transfers.some((t) => t.whatsappId === msg.id))) continue;
            const out = await ingest(text, 'whatsapp');
            if (msg.id) for (const tx of out.saved) tx.whatsappId = msg.id;
            replies.push([msg.from, out.message]);
          }
        } catch (e) { replies.push([msg.from, e.status === 400 ? e.message : 'No pude registrar el mensaje.']); }
      }
    }
  }
  send(res, 200, 'ok');
  return replies;
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Prohibido');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'No encontrado');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

async function sessionRoute(req, res, pathname) {
  if (!firebase) throw httpError(404, 'Ruta no encontrada');
  if (req.headers['x-finanzas-request'] !== '1') throw httpError(403, 'Solicitud no permitida');
  if (pathname === '/api/session/logout') return send(res, 200, { ok: true }, { 'Set-Cookie': ownerSession.clear() });
  const { email, password } = await readJson(req);
  const cookies = await ownerSession.login(email, password);
  return send(res, 200, { ok: true }, { 'Set-Cookie': cookies });
}

const server = http.createServer({ requestTimeout: 30000 }, async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true });
    const allowedHost = [appOrigin.host];
    if (loopback && !configuredOrigin) allowedHost.push(`127.0.0.1:${PORT}`, `[::1]:${PORT}`);
    if (!allowedHost.includes(req.headers.host?.toLowerCase())) throw httpError(400, 'Host no permitido');
    const url = new URL(req.url, appOrigin);
    if (url.pathname.startsWith('/api/')) {
      const origin = req.headers.origin;
      const localOrigin = loopback && !configuredOrigin && [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`, `http://[::1]:${PORT}`].includes(origin);
      if (origin && origin !== appOrigin.origin && !localOrigin) throw httpError(403, 'Origen no permitido');
      if (req.method === 'POST' && ['/api/session/login', '/api/session/logout'].includes(url.pathname)) return await sessionRoute(req, res, url.pathname);
      if (firebase && !(url.pathname === '/api/ingest' && req.method === 'POST')) {
        const cookies = await ownerSession.authenticate(req.headers.cookie);
        if (cookies) res.setHeader('Set-Cookie', cookies);
      }
      if (url.pathname === '/api/ask' && req.method === 'POST') {
        const { question, history } = await readJson(req);
        if (typeof question !== 'string' || !question.trim()) throw httpError(400, 'Escribe una pregunta');
        const snapshot = await operation(() => structuredClone(db));
        const money = (amount, currency = snapshot.settings.baseCurrency) => fmt(amount, currency);
        const today = new Date();
        const controller = new AbortController();
        const disconnect = () => controller.abort();
        res.once('close', disconnect);
        let result;
        try {
          if (res.destroyed) return;
          result = await askAI(question.trim().slice(0, 1000), snapshot, money, today, history, {
            proposals: true, signal: controller.signal,
          });
        } catch (error) {
          if (controller.signal.aborted) return;
          throw error;
        } finally {
          res.removeListener('close', disconnect);
        }
        if (res.destroyed) return;
        const { proposal, ...answer } = result;
        if (proposal) {
          const draft = stageChatDraft(proposal, snapshot, today);
          if (draft) return send(res, 200, { ...answer, answer: 'Revisa la propuesta antes de confirmar.', draft });
          answer.answer = 'No pude preparar una propuesta válida. Revisa la categoría, el monto y la moneda. Para recurrentes indica una frecuencia y una fecha inicial desde hoy.';
        }
        return send(res, 200, answer);
      }
      const decision = url.pathname.match(/^\/api\/ask\/proposals\/([a-f0-9]{40})\/(confirm|discard)$/);
      if (decision && req.method === 'POST') {
        if (req.headers['x-finanzas-request'] !== '1') throw httpError(403, 'Solicitud no permitida');
        await decideChatDraft(decision[1], decision[2]);
        return send(res, 200, { ok: true });
      }
      res.deferResponse = true;
      await operation(() => api(req, res, url));
      return res.deferredResponse?.();
    }
    if (url.pathname === '/webhook/whatsapp' && ['GET', 'POST'].includes(req.method)) {
      res.deferResponse = true;
      const replies = await operation(() => whatsapp(req, res, url));
      res.deferredResponse?.();
      if (replies) void Promise.allSettled(replies.map(([to, body]) => whatsappReply(to, body)));
      return;
    }
    if (req.method !== 'GET') return send(res, 405, 'Método no permitido');
    return serveStatic(req, res, url);
  } catch (e) {
    res.deferResponse = false;
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Error interno del servidor' });
  }
});

setInterval(() => operation(runRecurring).catch((e) => console.error('[recurrentes]', e.message)), 3600e3).unref();

server.listen(PORT, HOST, () => {
  console.log(`App de finanzas en http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`IA: ${aiProviderName() || 'modo local (consulta AI_PROVIDER en .env.example)'}`);
});
