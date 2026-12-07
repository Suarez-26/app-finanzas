// Interfaz de Bolsillo. JavaScript sin framework; las librerías viven en /vendor.
import { PLAN_PERIODS, periodBounds, limitOccurrence } from './plan-periods.js';
import { ICONS } from './vendor/icons.js';
import './vendor/number-flow/index.mjs';
import autoAnimate from './vendor/auto-animate.js';
import { T } from './texts.js';
import { notify, askConfirm, showCopySheet, watchConnection, motion, stagger, riseSheet, reducedMotion } from './feedback.js';
import {
  ZERO_DECIMAL,
  esc,
  pad,
  iso,
  today,
  shiftDay,
  shiftMonth,
  monthLabel,
  dayLabel,
  fullDateLabel,
  niceDate,
  money as formatMoney,
  safeMoney as formatSafeMoney,
  compact,
  groupAmount,
  amountNumber,
  formatSavedAmount,
  movementDateRows,
} from './format.js';
import { balances, settlements } from './lists-math.js';
import { previewSummary, previewNoteHtml, previewHtml } from './preview.js';
import { renderTrendChart, renderCategoryDonut, releaseCharts } from './charts.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const emptyFilters = () => ({ q: '', type: '', category: '', month: '', tag: '', accountId: '', recurring: '', from: '', to: '', min: '', max: '' });
const MASKED_TOKEN = '••••••••••••••••••••••••••••••••';
let loadedToken = '';

const params = new URLSearchParams(location.search);
const sharedCode = params.get('lista');

let S = null; // estado del servidor
const desktopSplit = matchMedia('(min-width: 980px)');
const ui = {
  view: 'inicio',
  prevView: 'inicio',
  prevNavIdx: 0,
  txDetailId: null,
  recurringDetailId: null,
  trDetailId: null,
  creditCardId: null,
  creditTab: 'corte',
  inlineSelectedId: null,
  inlineSelectedKind: 'tx',
  txLimit: 80,
  summaryMonth: '',
  summaryMode: 'month',
  hideDetailAmount: false,
  hideSummaryAmounts: false,
  preview: null,
  engine: null,
  filters: emptyFilters(),
  chat: [],
  asking: false,
  chatEngine: null,
  chatLoaded: false,
  chatMemory: [],
  chatUsage: null,
  list: null,
  tips: [],
  listening: false,
  planTab: 'active',
  captureText: '',
};

// Íconos de Lucide con trazo uniforme (ver scripts/vendor.mjs).
const svg = (d, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const UI = ICONS;
const ico = (name) => svg(UI[name] || '');

const ACCOUNT_TYPES = {
  efectivo: ['Efectivo', '#16a34a', 'wallet'],
  banco: ['Banco', '#2563eb', 'bank'],
  billetera: ['Billetera', '#7c3aed', 'wallet'],
  tarjeta: ['Tarjeta', '#ea580c', 'card'],
  credito: ['Tarjeta de crédito', '#7c3aed', 'card'],
  bolsillo: ['Bolsillo', '#0d9488', 'wallet'],
};
const accountById = (id) => S?.accounts?.find((a) => a.id === id) || null;
const accountIcon = (type, size = 'sm') => {
  const [, color, icon] = ACCOUNT_TYPES[type] || ACCOUNT_TYPES.banco;
  return `<span class="cat ${size}" style="--cat:${color}" aria-hidden="true">${ico(icon)}</span>`;
};

// Cada categoría tiene su ícono y su color (los colores solo refuerzan el nombre, nunca lo reemplazan).
const CATS = {
  Comida: ['#ea580c', UI.utensils],
  Mercado: ['#16a34a', UI.cart],
  Transporte: ['#2563eb', UI.car],
  Vivienda: ['#7c3aed', UI.home],
  Servicios: ['#ca8a04', UI.bolt],
  Salud: ['#e11d48', UI.health],
  Entretenimiento: ['#c026d3', UI.movie],
  Compras: ['#db2777', UI.bag],
  Educación: ['#0891b2', UI.book],
  Viajes: ['#0d9488', UI.plane],
  Mascotas: ['#a16207', UI.paw],
  Regalos: ['#dc2626', UI.gift],
  Finanzas: ['#4f46e5', UI.bank],
  Otros: ['#64748b', UI.box],
  Salario: ['#0f766e', UI.briefcase],
  Freelance: ['#0891b2', UI.laptop],
  Ventas: ['#ea580c', UI.tag],
  Inversiones: ['#16a34a', UI.trendUp],
  Reembolsos: ['#7c3aed', UI.undo],
  'Otros ingresos': ['#0f766e', UI.dollar],
};
const categoryIcons = { ...Object.fromEntries(Object.entries(CATS).map(([name, [, path]]) => [name, path])),
  Etiqueta: UI.tag, Billetera: UI.wallet, Tarjeta: UI.card, Calendario: UI.calendar, Recibo: UI.receipt,
  Personas: UI.users, Tendencia: UI.trendUp, Transferencia: UI.repeat, Gráfico: UI.analytics, Estrella: UI.spark };
const categoryColors = { Azul: '#2563eb', Celeste: '#0891b2', Verde: '#059669', Menta: '#0d9488', Morado: '#7c3aed',
  Rosa: '#db2777', Rojo: '#dc2626', Naranja: '#ea580c', Amarillo: '#ca8a04', Gris: '#64748b' };
function categoryLook(cat, type = 'expense') {
  const custom = S?.settings.categoryAppearance;
  const entry = Array.isArray(custom) && custom.find((item) => item?.type === type && item.name === cat);
  const [color, path] = Object.hasOwn(CATS, cat) ? CATS[cat] : CATS.Otros;
  if (!entry) return [color, path];
  return [/^#[0-9a-f]{6}$/i.test(entry.color) ? entry.color : color, Object.hasOwn(categoryIcons, entry.icon) ? categoryIcons[entry.icon] : path];
}
const catIcon = (cat, size = '', type = 'expense') => {
  const [color, d] = categoryLook(cat, type);
  return `<span class="cat ${size}" style="--cat:${color}" aria-hidden="true">${svg(d)}</span>`;
};
const PEOPLE = ['#2563eb', '#f97316', '#7c3aed', '#0d9488', '#db2777', '#ca8a04'];
const avatar = (name, i) => `<span class="avatar" style="--cat:${PEOPLE[i % PEOPLE.length]}" aria-hidden="true">${esc(String(name).trim()[0]?.toUpperCase() || '?')}</span>`;

const SOURCES = { whatsapp: 'WhatsApp', notificacion: 'Notificación', atajo: 'Atajo', csv: 'CSV', recurrente: 'Recurrente', chat: 'Chat' };
const FREQ = { daily: 'Diario', weekly: 'Semanal', monthly: 'Mensual', yearly: 'Anual' };
// Cinco destinos, con Registrar al centro. [vista, ícono, nombre, acción]
const NAV = [
  ['inicio', 'home', 'Inicio'],
  ['movimientos', 'list', 'Movimientos'],
  ['resumen', 'analytics', 'Resumen'],
  ['plan', 'plan', 'Plan'],
  ['mas', 'more', 'Más'],
];
// Vistas que viven dentro de «Más» y la mantienen marcada en la barra
const MORE_VIEWS = new Set(['mas', 'listas', 'ajustes', 'asistente']);

// ---------- Utilidades ----------

const base = () => S?.settings.baseCurrency || ui.list?.baseCurrency || 'COP';
const money = (n, cur = base()) => formatMoney(n, cur);
const sum = (a, f = (t) => t.amountBase) => a.reduce((s, t) => s + f(t), 0);

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'X-Finanzas-Request': '1' } };
  if (opts.body !== undefined) {
    if (typeof opts.body === 'string') { init.body = opts.body; init.headers['Content-Type'] = 'text/plain'; }
    else { init.body = JSON.stringify(opts.body); init.headers['Content-Type'] = 'application/json'; }
  }
  let r;
  try {
    r = await fetch(path, init);
  } catch {
    const error = new Error(navigator.onLine ? T.generic : T.offline);
    error.status = 0;
    throw error;
  }
  if (r.ok && !r.headers.get('content-type')?.includes('application/json')) throw new Error(T.serverStarting);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const error = new Error(data.error || T.generic);
    error.status = r.status;
    if (r.status === 401 && !path.startsWith('/api/session/')) showLogin();
    throw error;
  }
  return data;
}

/** Aviso de éxito por defecto; los errores y advertencias se piden con su tipo. */
const toast = (msg, options) => notify(msg, options);

/** Texto para la persona: los errores de programación no se muestran tal cual; quedan en la consola. */
function userMessage(e) {
  const bug = e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError || e instanceof SyntaxError;
  if (bug) console.error(e);
  return bug || !e?.message ? T.generic : e.message;
}

/** Ejecuta una acción y, si falla, explica qué pasó y ofrece reintentar cuando tiene sentido. */
async function run(fn) {
  try { await fn(); } catch (e) {
    if (e?.status === 401) return;
    const retry = e?.status === 0 || e?.status >= 500;
    // Los errores de programación no se muestran tal cual: se explica qué hacer y se dejan en la consola
    notify(userMessage(e), { type: 'error', action: retry ? { label: T.retry, run: fn } : undefined });
  }
}

// Cifras animadas con NumberFlow: cada cifra recuerda su último valor y gira hasta el nuevo cuando cambia.
const flowMemory = new Map();
function flow(value, { key, currency = base(), sign = '', cls = '' } = {}) {
  const text = `${sign}${safeMoney(sign ? Math.abs(value) : value, currency)}`;
  return `<number-flow class="num ${cls}" data-flow="${esc(key)}" data-value="${value}" data-currency="${esc(currency)}"
    data-sign="${esc(sign)}" aria-label="${esc(text)}">${esc(text)}</number-flow>`;
}
function hydrateFlows(root) {
  root.querySelectorAll('number-flow[data-flow]').forEach((el) => {
    const value = Number(el.dataset.value);
    const currency = el.dataset.currency;
    el.locales = 'es-CO';
    el.format = { style: 'currency', currency, maximumFractionDigits: ZERO_DECIMAL.has(currency) ? 0 : 2 };
    if (el.dataset.sign) el.numberPrefix = el.dataset.sign;
    el.respectMotionPreference = true;
    el.spinTiming = { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)' };
    el.transformTiming = { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)' };
    const shown = el.dataset.sign ? Math.abs(value) : value;
    const key = el.dataset.flow;
    const previous = flowMemory.get(key);
    if (previous !== undefined && previous !== shown) {
      el.animated = false;
      el.update(previous);
      requestAnimationFrame(() => { el.animated = true; el.update(shown); });
    } else el.update(shown);
    flowMemory.set(key, shown);
  });
}

const brandHtml = () => `<div class="brand"><img src="/bolsillo-logo-192.png" alt=""><span>Bols<span class="brand-i">ı</span>llo</span></div>`;

function showLogin() {
  releaseCharts();
  loadedToken = '';
  S = null;
  ui.list = null;
  $('#nav').innerHTML = '';
  document.body.classList.add('logged-out');
  [...document.querySelectorAll('dialog[open]')].reverse().forEach((dialog) => dialog.close());
  $('#main').innerHTML = `<div class="login">${brandHtml()}
    <section class="card login-card"><h1>Hola de nuevo</h1>
    <p class="muted">Entra para ver tus cuentas. Bolsillo recordará tu sesión en este dispositivo.</p>
    <form class="stack" id="login-form" novalidate>
    <label>Correo electrónico<input name="email" type="email" required autocomplete="username" inputmode="email"></label>
    <label>Contraseña<input name="password" type="password" required autocomplete="current-password"></label>
    <p class="field-error" id="login-error" role="alert" hidden></p>
    <button type="submit" class="btn primary block">Entrar</button>
    </form></section></div>`;
  motion($('.login'), { opacity: [0, 1], y: [12, 0] }, { duration: 0.26 });
}

async function reload() {
  S = await api('/api/state');
  applyTheme(S.settings.theme);
  render();
}

function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('tema', theme); } catch { /* sin almacenamiento */ }
}

// Parte visible de cada menú desplegable: muestra la opción elegida y permite recortarla con puntos suspensivos
const SEL = '<button><selectedcontent></selectedcontent></button>';
const opts = (list, sel) => list.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
const categoryOption = (c, type, sel) => `<option value="${esc(c)}" data-category-type="${type}"${c === sel ? ' selected' : ''}>${esc(c)}</option>`;
const catOpts = (type, sel) => {
  const kind = type === 'income' ? 'income' : 'expense';
  return S.categories[kind].map((c) => categoryOption(c, kind, sel)).join('');
};
function formData(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  for (const input of form.querySelectorAll('input[data-grouped-amount][name]:enabled')) {
    data[input.name] = input.value === '' ? '' : amountNumber(input.value);
  }
  return data;
}

const moneyField = (value = '') => `type="text" inputmode="decimal" lang="es-CO" data-grouped-amount autocomplete="off" value="${esc(formatSavedAmount(value))}"`;

function syncGroupedAmount(input) {
  const raw = input.value;
  if (/^-?[\d.]*(?:,\d*)?$/.test(raw)) {
    const formatted = groupAmount(raw);
    if (formatted !== raw) {
      const digits = raw.slice(0, input.selectionStart).replace(/\./g, '').length;
      let caret = 0;
      for (let i = 0; i < digits && caret < formatted.length; i++) {
        if (formatted[caret] === '.') caret++;
        caret++;
      }
      input.value = formatted;
      input.setSelectionRange(caret, caret);
    }
  }
  const amount = amountNumber(input.value);
  const tooPrecise = input.hasAttribute('data-two-decimals') && (input.value.split(',')[1]?.length || 0) > 2;
  const range = input.dataset.amountRange;
  const valid = Number.isFinite(amount) && (range === 'signed' || (range === 'nonnegative' ? amount >= 0 : amount > 0));
  const message = range === 'signed' ? 'Escribe un saldo válido' : range === 'nonnegative' ? 'Escribe un monto de cero o más' : T.amountMissing;
  input.setCustomValidity(!input.value ? '' : tooPrecise ? T.amountDecimals : valid ? '' : message);
  showFieldError(input, input.validationMessage && input.dataset.touched ? input.validationMessage : '');
}

/** Muestra el error junto al campo, con ícono, en lugar de arriba del formulario. */
function showFieldError(input, message) {
  const row = input.closest('.preview-item');
  const field = input.name || input.dataset.f;
  const id = `${row ? 'preview-' + row.dataset.i + '-' : ''}${input.id || field}-error`;
  let box = (row || input.form)?.querySelector(`[data-error-for="${field}"]`);
  if (!box && message) {
    box = document.createElement('p');
    box.className = 'field-error';
    box.id = id;
    box.dataset.errorFor = field;
    box.setAttribute('role', 'alert');
    (input.closest('.tx-form-main, .plan-amount-field, label') || input).after(box);
  }
  if (!box) return;
  box.innerHTML = message ? `${ico('error')}<span>${esc(message)}</span>` : '';
  box.hidden = !message;
  if (message) input.setAttribute('aria-describedby', box.id); else input.removeAttribute('aria-describedby');
  input.toggleAttribute('aria-invalid', Boolean(message));
}

// ---------- Componentes ----------

/** Encabezado de cada pantalla: título grande arriba y acciones de la pantalla a la derecha. */
function head(title, { extra = '', sub = '', cls = '', back = '' } = {}) {
  return `<header class="head ${cls}">
    ${back ? `<button type="button" class="btn icon circle-btn" data-action="${back}" aria-label="Volver">${ico('back')}</button>` : ''}
    <div class="head-titles">${sub ? `<p class="head-sub">${esc(sub)}</p>` : ''}<h1>${esc(title)}</h1></div>
    ${extra ? `<div class="head-actions">${extra}</div>` : ''}</header>`;
}

/** Estado vacío con una acción concreta. */
function emptyState({ title, body, action }, { icon = 'inbox', actionName = '', data = '' } = {}) {
  return `<div class="empty-state">
    <span class="empty-icon" aria-hidden="true">${ico(icon)}</span>
    <h2>${esc(title)}</h2><p>${esc(body)}</p>
    ${action && actionName ? `<button type="button" class="btn primary" data-action="${actionName}" ${data}>${esc(action)}</button>` : ''}
  </div>`;
}

/** Chip de estado: siempre lleva su palabra; el color solo la refuerza. */
const statusChip = (label, tone = 'neutral', icon = '') => `<span class="status-chip ${tone}">${icon ? ico(icon) : ''}${esc(label)}</span>`;

/** Barra de uso: azul hasta el 80 %, ámbar después y roja al pasarse. */
function usageBar(pct, label, { goal = false } = {}) {
  const tone = goal ? (pct >= 100 ? 'good' : '') : pct > 100 ? 'bad' : pct >= 80 ? 'warn' : '';
  return `<div class="usage ${tone}" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100"
    aria-valuenow="${Math.min(100, Math.max(0, Math.round(pct)))}" aria-valuetext="${Math.round(pct)} %"><span style="--pct:${Math.min(100, Math.max(0, pct))}%"></span></div>`;
}

const safeMoney = (n, cur) => formatSafeMoney(n, cur, base());

function txRow(t, { withDate = false } = {}) {
  const acc = accountById(t.accountId);
  const meta = [withDate ? esc(dayLabel(t.date)) : '', esc(t.category), acc ? esc(acc.name) : ''].filter(Boolean).join(' · ');
  const chips = [SOURCES[t.source] ? `<span class="chip">${SOURCES[t.source]}</span>` : '',
    ...t.tags.map((g) => `<span class="chip">#${esc(g)}</span>`)].join('');
  const foreign = t.currency !== base() ? `<span class="tx-sub num">${safeMoney(t.amount, t.currency)}</span>` : '';
  const income = t.type === 'income' || Boolean(t.refundOf);
  const selected = !withDate && ui.view === 'movimientos' && desktopSplit.matches && ui.inlineSelectedKind === 'tx' && ui.inlineSelectedId === t.id;
  return `<button class="tx${selected ? ' is-selected' : ''}" data-action="detail" data-id="${esc(t.id)}" ${withDate ? '' : 'data-swipe="tx"'}>
    ${catIcon(t.category, '', t.type)}
    <span class="grow"><span class="title">${esc(t.description)}</span><span class="meta">${meta}${chips ? `<span class="chips-inline">${chips}</span>` : ''}</span></span>
    <span class="tx-amounts"><span class="amount num ${income ? 'pos' : 'out'}">${income ? '+' : '−'} ${money(Math.abs(t.amountBase))}</span>${foreign}</span>
  </button>`;
}

function viewTxDetail(t, { inline = false } = {}) {
  const [catColor, catPath] = categoryLook(t.category, t.type);
  const acc = accountById(t.accountId);
  const isIncome = t.type === 'income';
  const sign = isIncome || t.refundOf ? '+ ' : '− ';
  const amountText = ui.hideDetailAmount ? `${sign}$ •••••` : `${sign}${safeMoney(Math.abs(t.amount), t.currency)}`;
  const refundable = Math.round((t.amount + S.transactions.filter((r) => r.refundOf === t.id).reduce((s, r) => s + r.amount, 0)) * 100) / 100;
  const foreign = !ui.hideDetailAmount && t.currency !== base() ? `<div class="tx-ticket-sub num">${money(t.amountBase)}</div>` : '';
  const isAi = t.source === 'chat';
  // El cargo de intereses se cambia desde el extracto, no desde Movimientos
  const locked = Boolean(t.refundOf || t.statementCharge);
  const originLabel = isAi ? 'IA' : t.source === 'voz' ? 'Voz' : (SOURCES[t.source] || 'Manual');
  return `<div class="detail-wrap">
    <header class="detail-head">
      <div class="detail-head-l">
        ${inline ? '' : `<button type="button" class="btn circle-btn" data-action="detail-back" aria-label="Volver">${ico('back')}</button>`}
        <h1>${inline ? 'Detalle del movimiento' : 'Detalle'}</h1>
      </div>
      <div class="detail-head-r">
        <button type="button" class="btn circle-btn" data-action="detail-hide" aria-label="${ui.hideDetailAmount ? 'Mostrar monto' : 'Ocultar monto'}" aria-pressed="${ui.hideDetailAmount}">${ico(ui.hideDetailAmount ? 'eyeOff' : 'eye')}</button>
        ${!locked ? `<button type="button" class="btn circle-btn" data-action="edit" data-id="${esc(t.id)}" aria-label="Editar movimiento">${ico('pencil')}</button>` : ''}
        ${!t.statementCharge ? `<button type="button" class="btn circle-btn danger" data-action="tx-del" data-id="${esc(t.id)}" aria-label="Eliminar movimiento">${ico('trash')}</button>` : ''}
      </div>
    </header>
    <article class="tx-ticket">
      <div class="tx-ticket-top">
        <span class="tx-ticket-cat" style="--cat:${catColor}" aria-hidden="true">${svg(catPath)}</span>
        <div class="tx-ticket-titles">
          <div class="tx-ticket-title">${esc(t.description)}</div>
          <div class="tx-ticket-kind ${isIncome || t.refundOf ? 'pos' : 'neg'}">${t.refundOf ? 'DEVOLUCIÓN' : isIncome ? 'INGRESO' : 'GASTO'}</div>
        </div>
        <div class="tx-ticket-amount-col">
          <div class="tx-ticket-amount num ${isIncome ? 'pos' : 'out'}">${esc(amountText)}</div>
          ${foreign}
        </div>
      </div>
      <div class="tx-ticket-sep" aria-hidden="true"></div>
      <div class="tx-ticket-meta">
        <div class="tx-ticket-row"><span class="tx-ticket-k">Categoría</span><span class="tx-ticket-v"><span class="tx-dot" style="--cat:${catColor}" aria-hidden="true"></span>${esc(t.category)}</span></div>
        ${movementDateRows(t)}
        ${t.installments > 1 ? `<div class="tx-ticket-row"><span class="tx-ticket-k">Pago diferido</span><strong>${t.installments} cuotas</strong></div>` : ''}
        ${!isIncome && acc?.type === 'credito' && refundable > 0 && !locked ? `<button class="btn small" data-action="credit-refund" data-id="${esc(t.id)}" data-remaining="${refundable}">Registrar devolución</button>` : ''}
        ${t.refundOf ? `<button class="btn small" data-action="detail" data-id="${esc(t.refundOf)}">Ver compra original</button>` : ''}
        ${t.statementCharge ? `<p class="inline-note small">${ico('receipt')}<span>Cargo del extracto con corte el ${esc(niceDate(t.statementCharge))}. Para cambiarlo o quitarlo, edita ese extracto.</span></p>
          ${acc ? `<button class="btn small" data-action="credit-detail" data-id="${esc(acc.id)}">Ver tarjeta</button>` : ''}` : ''}
        ${acc ? `<div class="tx-ticket-row"><span class="tx-ticket-k">Cuenta</span><span class="tx-ticket-v">${esc(acc.name)}</span></div>` : ''}
        <div class="tx-ticket-row"><span class="tx-ticket-k">Origen</span><span class="tx-ticket-v"><span class="origin-pill ${isAi ? 'ai' : ''}">${isAi ? ico('spark') : ''}${esc(originLabel)}</span></span></div>
      </div>
      <div class="tx-ticket-sep" aria-hidden="true"></div>
      <div class="tx-ticket-note">
        ${ico('note')}
        <span>${esc(t.note || t.description)}</span>
      </div>
      <div class="tx-ticket-sep" aria-hidden="true"></div>
      <div class="tx-ticket-tags">
        ${t.tags.map((g) => `<span class="tag-pill">#${esc(g)}</span>`).join('')}
        ${!locked ? `<button type="button" class="tag-pill add" data-action="edit" data-id="${esc(t.id)}">+ #</button>` : ''}
      </div>
    </article>
  </div>`;
}

function meter(cat, used, limit) {
  const pct = limit ? (used / limit) * 100 : 0;
  const left = pct > 100 ? `Te pasaste por ${money(used - limit)}` : `Te quedan ${money(limit - used)}`;
  const chip = pct > 100 ? statusChip('Límite superado', 'bad', 'error') : pct >= 80 ? statusChip('Cerca del límite', 'warn', 'warning') : '';
  return `<div class="meter">
    <div class="budget-summary"><span class="budget-name">${catIcon(cat, 'sm')}${esc(cat)}</span>${chip}</div>
    ${usageBar(pct, `${Math.round(pct)} % del límite de ${cat}`)}
    <div class="budget-amount small muted"><span class="num">${money(used)} de ${money(limit)}</span><span>${left}</span></div>
  </div>`;
}

/** Datos de ingresos y gastos de los últimos seis meses. */
function trendData() {
  const currentMonth = today().slice(0, 7);
  return Array.from({ length: 6 }, (_, i) => shiftMonth(currentMonth, i - 5)).map((ym) => {
    const tx = S.transactions.filter((t) => t.date.startsWith(ym));
    return { ym, inc: sum(tx.filter((t) => t.type === 'income')), exp: sum(tx.filter((t) => t.type === 'expense')) };
  });
}

/** Gráfico de tendencia con Chart.js. La tabla oculta da los mismos datos al lector de pantalla. */
function trendChart() {
  const data = trendData();
  if (!data.some((d) => d.inc || d.exp)) return `<p class="empty">${T.empty.chart}</p>`;
  return `<div class="legend" aria-hidden="true"><span><i class="in"></i>Ingresos</span><span><i class="out"></i>Gastos</span></div>
    <div class="chart"><canvas id="trend-chart" role="img" aria-label="Ingresos y gastos de los últimos seis meses"></canvas></div>
    <table class="sr-only"><caption>Ingresos y gastos por mes</caption><thead><tr><th>Mes</th><th>Ingresos</th><th>Gastos</th></tr></thead>
      <tbody>${data.map((d) => `<tr><th>${esc(monthLabel(d.ym))}</th><td>${money(d.inc)}</td><td>${money(d.exp)}</td></tr>`).join('')}</tbody></table>`;
}

function donutAmount(amount) {
  const exact = money(amount);
  if (exact.length <= 12) return exact;
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: base(), notation: 'compact', maximumFractionDigits: 1 }).format(amount);
}

function categoryBars(expenses) {
  const by = Object.create(null);
  expenses.forEach((t) => { by[t.category] = (by[t.category] || 0) + t.amountBase; });
  let rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return `<p class="empty">${T.empty.categories}</p>`;
  const total = sum(rows, (r) => r[1]);
  const visible = 6;
  const grouped = rows.length > visible + 1;
  if (grouped) {
    const rest = rows.slice(visible);
    rows = [...rows.slice(0, visible), ['Otras categorías', sum(rest, (r) => r[1])]];
  }
  const max = Math.max(...rows.map((r) => r[1]));
  const bars = rows.map(([c, v], index) => {
    const aggregate = grouped && index === rows.length - 1;
    const tag = aggregate ? 'div' : 'button';
    const action = aggregate ? '' : `data-action="filter-cat" data-cat="${esc(c)}"`;
    return `<${tag} class="hbar" ${action}>
      <span class="name">${catIcon(c, 'sm')}<span>${esc(c)}</span></span>
      <span class="track"><span class="fill" style="--pct:${max ? v / max * 100 : 0}%;background:${categoryLook(c)[0]}"></span></span>
      <span class="val num">${money(v)} <small>${total ? Math.round(v / total * 100) : 0} %</small></span>
    </${tag}>`;
  }).join('');
  const list = `<div class="hbars">${bars}</div>`;
  if (!total) return list;
  return `<div class="donut-layout"><div class="donut-ring">
    <canvas id="category-donut" aria-hidden="true" data-rows="${esc(JSON.stringify(rows))}"></canvas>
    <div class="donut-center" aria-hidden="true"><small>Total</small><strong class="num">${donutAmount(total)}</strong></div>
    <span class="sr-only">Gasto total del mes: ${money(total)}</span></div>${list}</div>`;
}

// ---------- Vistas ----------

/** Monedas del selector; conserva la del movimiento aunque no esté en la lista corta. */
const currencyOpts = (sel) => opts([...new Set([...S.currencies, sel].filter(Boolean))], sel);
const creditAccounts = () => (S?.accounts || []).filter((a) => a.type === 'credito');
const cashAccounts = () => (S?.accounts || []).filter((a) => a.type !== 'credito');
const accountOpts = (sel, accounts = S?.accounts || []) => accounts.map((a) => `<option value="${esc(a.id)}"${a.id === sel ? ' selected' : ''}>${esc(a.name)} · ${a.type === 'credito' ? 'Cupo ' : ''}${safeMoney(a.creditStatus?.available ?? a.balance, a.currency)}</option>`).join('');
const creditOptionPrompt = '<option value="">Seleccionar tarjeta</option>';
const sourceOptionPrompt = '<option value="">Seleccionar cuenta de origen</option>';

/** Tras guardar compras, avisa si alguna de esas tarjetas quedó por encima de su cupo. */
function warnOverLimit(accountIds) {
  const card = creditAccounts().find((a) => a.creditStatus?.overLimit > 0 && accountIds.includes(a.id));
  if (card) notify(T.overLimit(card.name, safeMoney(card.creditStatus.overLimit, card.currency)), {
    type: 'warning', action: { label: T.seeCard, run: () => openCreditDetail(accountById(card.id)) },
  });
}

function previewContext() {
  return {
    preview: ui.preview,
    engine: ui.engine,
    accounts: S?.accounts || [],
    defaultAccountId: S?.settings?.defaultAccountId || '',
    baseCurrency: base(),
    accountById,
    cashAccounts,
    creditAccounts,
    ico,
    catIcon,
    chevIcon: svg(UI.chev, 'i chev'),
    safeMoney,
    moneyField,
    currencyOpts,
    accountOpts,
    catOpts,
    installmentField,
    SEL,
    creditOptionPrompt,
    sourceOptionPrompt,
  };
}

function renderPreview(keepOpen = true) {
  const box = $('#preview');
  if (!box) return;
  const open = new Set(keepOpen ? [...box.querySelectorAll('.preview-item[open]')].map((el) => +el.dataset.i) : []);
  box.innerHTML = previewHtml(previewContext(), open);
  enhanceControls(box);
}

function openRegister() {
  $('#dialog').innerHTML = `<header class="sheet-head register-head">
      <h2 id="dialog-title">Registrar</h2>
      <button type="button" class="btn icon" data-action="close" aria-label="Cerrar">${ico('close')}</button>
    </header>
    <div class="register-options">
      <button type="button" class="register-option register-smart" data-action="capture-smart" autofocus>
        <span class="register-icon">${ico('spark')}</span>
        <span class="grow"><strong>Escribe o dicta</strong><small>Uno o varios movimientos en una frase: «almuerzo 20 mil y taxi 12 mil»</small></span>
        ${ico('next')}
      </button>
      <button type="button" class="register-option register-manual expense" data-action="new" data-type="expense">
        <span class="register-icon">${ico('trendDown')}</span><strong>Gasto</strong><small>Paso a paso</small>
      </button>
      <button type="button" class="register-option register-manual income" data-action="new" data-type="income">
        <span class="register-icon">${ico('trendUp')}</span><strong>Ingreso</strong><small>Paso a paso</small>
      </button>
      <button type="button" class="register-option register-row" data-action="transfer-new" ${S.accounts.length < 2 ? 'disabled aria-describedby="transfer-note"' : ''}>
        <span class="register-icon">${ico('transfer')}</span><span class="grow"><strong>Transferencia</strong><small id="transfer-note">${S.accounts.length < 2 ? 'Agrega otra cuenta para transferir entre ellas' : 'Mueve dinero entre tus cuentas'}</small></span>${ico('next')}
      </button>
      <button type="button" class="register-option register-row" data-action="go" data-view="asistente">
        <span class="register-icon">${ico('bot')}</span><span class="grow"><strong>Preguntar al Asistente</strong><small>«¿En qué gasté más este mes?»</small></span>${ico('next')}
      </button>
    </div>`;
  showDialog('register');
}

/** Pasos del registro inteligente: escribir, revisar y listo. */
function captureSteps(step) {
  return `<ol class="steps" aria-label="Pasos">${['Escribe', 'Revisa', 'Listo'].map((label, i) =>
    `<li class="${i + 1 < step ? 'done' : i + 1 === step ? 'current' : ''}" ${i + 1 === step ? 'aria-current="step"' : ''}><span>${i + 1 < step ? ico('check') : i + 1}</span>${label}</li>`).join('')}</ol>`;
}

function openCapture() {
  const d = $('#dialog');
  d.innerHTML = `<div class="sheet-head register-subhead">
    <button type="button" class="btn icon" data-action="capture" aria-label="Volver a Registrar">${ico('back')}</button>
    <h2 id="dialog-title">Escribe o dicta</h2>
    <button type="button" class="btn icon" data-action="close" aria-label="Cerrar">${ico('close')}</button></div>
    <div id="capture-steps">${captureSteps(ui.preview?.length ? 2 : 1)}</div>
    <div class="capture-box">
      <textarea id="capture" rows="3" placeholder="almuerzo 20 mil con Nequi y taxi 12 mil" aria-label="Describe tus gastos, ingresos o transferencias" aria-describedby="capture-help"></textarea>
      <div class="capture-box-foot">
        <button type="button" class="btn mic-circle" data-action="mic" id="mic" aria-label="Dictar por voz">${ico('mic')}<span>Dictar</span></button>
        <button type="button" class="btn primary" data-action="analyze" id="analyze">${T.analyze}</button>
      </div>
    </div>
    <p class="field-error" id="capture-error" role="alert" hidden></p>
    <div class="capture-hints" id="capture-help"><span class="small muted">Prueba:</span>
      <button type="button" class="capture-hint" data-action="capture-hint" data-text="ayer 25 mil en mercado">ayer 25 mil en mercado</button>
      <button type="button" class="capture-hint" data-action="capture-hint" data-text="uber 15 mil">uber 15 mil</button>
      <button type="button" class="capture-hint" data-action="capture-hint" data-text="pasé 50 mil a bolsillo de ahorros">pasé 50 mil a ahorros</button>
    </div>
    <div id="preview">${previewHtml(previewContext())}</div>`;
  $('#capture').value = ui.captureText;
  showDialog('capture');
}

function setCaptureError(message) {
  const box = $('#capture-error');
  if (!box) return;
  box.innerHTML = message ? `${ico('error')}<span>${esc(message)}</span>` : '';
  box.hidden = !message;
  $('#capture')?.toggleAttribute('aria-invalid', Boolean(message));
}

/** Paso 3: confirma lo guardado, muestra cómo cambió cada saldo y permite deshacer. */
function showCaptureDone(saved, before) {
  const ids = [...new Set(saved.flatMap((item) => [item.accountId, item.fromAccountId, item.toAccountId]).filter(Boolean))];
  const rows = ids.map((id) => {
    const acc = accountById(id);
    if (!acc || !before.has(id)) return '';
    const credit = acc.type === 'credito';
    const now = credit ? acc.creditStatus?.available ?? 0 : acc.balance;
    const key = `done:${id}`;
    flowMemory.set(key, before.get(id));
    return `<li>${accountIcon(acc.type)}<span class="grow"><strong>${esc(acc.name)}</strong><small>${credit ? 'Cupo disponible' : 'Saldo'}</small></span>
      <span class="done-change"><s class="num">${safeMoney(before.get(id), acc.currency)}</s>${ico('arrow')}${flow(now, { key, currency: acc.currency })}</span></li>`;
  }).join('');
  ui.lastSaved = saved;
  $('#capture-steps').innerHTML = captureSteps(3);
  $('.capture-box').hidden = true;
  $('#capture-help').hidden = true;
  setCaptureError('');
  $('#preview').innerHTML = `<div class="done" role="status">
    <span class="done-icon" aria-hidden="true">${ico('check')}</span>
    <h3>${esc(T.saved(saved.length))}</h3>
    ${rows ? `<ul class="done-balances">${rows}</ul>` : ''}
    <div class="done-actions">
      <button type="button" class="btn ghost" data-action="capture-undo">${ico('undo')} ${T.undo}</button>
      <button type="button" class="btn" data-action="capture-again">Registrar otro</button>
      <button type="button" class="btn primary" data-action="close">Listo</button>
    </div>
  </div>`;
  hydrateFlows($('#preview'));
  motion($('.done'), { opacity: [0, 1], y: [12, 0] }, { duration: 0.22 });
  motion($('.done-icon'), { scale: [0.6, 1] }, { type: 'spring', bounce: 0.45, duration: 0.5 });
  $('.done-actions .primary').focus({ preventScroll: true });
}

const widgetBox = (title, body, extra = '', cls = 'half', id = '') => `<section class="widget ${cls}" ${id ? `id="${id}"` : ''}>
  <div class="widget-head"><h2>${esc(title)}</h2>${extra}</div>
  <div class="card">${body}</div>
</section>`;

function statementState(st) {
  if (st.overdue) return ['Pago vencido', 'bad', 'error'];
  if (st.estimated) return st.pending ? ['Pago estimado', 'info', 'clock'] : ['Cubierto', 'good', 'success'];
  switch (st.minimumStatus) {
    case 'onTime': return ['Mínimo pagado a tiempo', 'good', 'success'];
    case 'late': return ['Mínimo pagado tarde', 'warn', 'clock'];
    case 'unknown': return ['Mínimo cubierto · fecha por confirmar', 'info', 'clock'];
    case 'overdue': return ['Mínimo vencido', 'bad', 'error'];
    case 'notRequired': return ['Sin mínimo exigido', 'info', 'receipt'];
    case 'pending': return ['Mínimo pendiente', 'warn', 'clock'];
    default: return ['Mínimo sin informar', 'info', 'receipt'];
  }
}

function creditState(card) {
  const status = card.creditStatus;
  if (!status) return ['Al día', 'good', 'success'];
  const st = status.statement;
  if (status.overLimit > 0) return ['Sobrecupo', 'bad', 'error'];
  if (st?.pending > 0) {
    // El mínimo ya resuelto (pagado, sin exigir o vencido) manda; si no, se avisa por la fecha límite
    if (st.overdue || ['onTime', 'late', 'unknown', 'notRequired'].includes(st.minimumStatus)) return statementState(st);
    if (st.daysLeft === 0) return ['Vence hoy', 'warn', 'warning'];
    if (st.daysLeft <= card.credit.remindDays) return [`Vence en ${T.plural(st.daysLeft, 'día', 'días')}`, 'warn', 'clock'];
    return [st.estimated ? 'Pago estimado' : 'Pendiente', 'info', 'clock'];
  }
  if (status.needsStatement) return ['Sin extracto', 'info', 'receipt'];
  // Deuda que aún no ha pasado por un corte: se cobra en el próximo extracto
  if (status.debt > 0) return ['Por facturar', 'info', 'clock'];
  return ['Al día', 'good', 'success'];
}
const creditChip = (card) => statusChip(...creditState(card));

function accountRow(a) {
  const [typeLabel] = ACCOUNT_TYPES[a.type] || ACCOUNT_TYPES.banco;
  const isDefault = a.id === S.settings.defaultAccountId;
  const credit = a.creditStatus;
  return `<button class="tx account-row" data-action="${credit ? 'credit-detail' : 'acc-edit'}" data-id="${esc(a.id)}">
    ${accountIcon(a.type, '')}
    <span class="grow"><span class="title">${esc(a.name)}</span><span class="meta">${esc(credit && a.issuer ? `${typeLabel} · ${a.issuer}` : typeLabel)}
      ${isDefault ? '<span class="chip">Predeterminada</span>' : ''}</span></span>
    <span class="account-value"><span class="amount num ${!credit && a.balance < 0 ? 'neg' : ''}">${safeMoney(credit ? credit.available : a.balance, a.currency)}</span>
      ${credit ? (credit.overLimit ? `<small class="neg">Sobrecupo ${safeMoney(credit.overLimit, a.currency)}</small>` : '<small class="muted">Cupo disponible</small>') : ''}</span>
  </button>`;
}

function accountsCard() {
  return widgetBox('Mis cuentas', `<div class="accounts-list">${(S.accounts || []).map(accountRow).join('')}</div>`,
    `<button type="button" class="btn ghost small" data-action="acc-new">${ico('plus')} Cuenta</button>`, 'half');
}

/** Deuda total de las tarjetas, aparte del dinero disponible, con el uso del cupo de cada una. */
function debtCard() {
  const cards = creditAccounts();
  if (!cards.length) return '';
  const total = sum(cards, (a) => Math.max(0, -(a.balanceBase ?? a.balance)));
  return `<section class="widget half" aria-labelledby="debt-title">
    <div class="widget-head"><h2 id="debt-title">Deuda en tarjetas</h2>
      <button type="button" class="btn ghost small" data-action="credit-new">${ico('plus')} Tarjeta</button></div>
    <div class="card debt-card">
      <div class="debt-total"><span class="muted small">Total que debes</span>${flow(total, { key: 'debt-total', cls: 'debt-value' })}</div>
      ${cards.map((card) => {
        const status = card.creditStatus;
        const pct = card.credit?.limit ? status.debt / card.credit.limit * 100 : 0;
        return `<button type="button" class="debt-row" data-action="credit-detail" data-id="${esc(card.id)}">
          <span class="debt-row-top">${accountIcon('credito')}<span class="grow"><strong>${esc(card.name)}</strong>
            <small class="muted">${Math.round(pct)} % del cupo usado</small></span>${creditChip(card)}</span>
          ${usageBar(pct, `Cupo usado de ${card.name}`)}
        </button>`;
      }).join('')}
    </div>
  </section>`;
}

/** Recordatorios de pago y aviso para confirmar el extracto nuevo después del corte. */
function payableStatement(status) {
  return status.history?.find((st) => st.cutDate === status.paymentCutDate) || status.statement;
}

function creditAlerts() {
  return creditAccounts().map((card) => {
    const status = card.creditStatus;
    if (!status) return '';
    const id = esc(card.id);
    if (status.reminder) {
      const { dueDate, daysLeft, pending } = status.reminder;
      const st = payableStatement(status);
      const overdue = Boolean(st.overdue);
      const minimumDue = st.minimumPending > 0 && ['overdue', 'pending'].includes(st.minimumStatus);
      const when = daysLeft < 0 ? `Fecha límite: ${niceDate(dueDate)}` : daysLeft === 0 ? 'Fecha límite hoy' : `Fecha límite en ${T.plural(daysLeft, 'día', 'días')} · ${niceDate(dueDate)}`;
      return `<section class="alert-card ${overdue ? 'bad' : minimumDue ? 'warn' : 'info'}" role="${overdue ? 'alert' : 'status'}">
        <span class="alert-icon" aria-hidden="true">${ico(overdue ? 'error' : 'bell')}</span>
        <div class="grow"><strong>${esc(card.name)} · ${statementState(st)[0]}</strong>
          <p class="small">${esc(when)}</p>
          ${minimumDue ? `<p class="alert-amount num">Mínimo pendiente · ${safeMoney(st.minimumPending, card.currency)}</p>` : ''}
          <p class="small">${st.estimated ? 'Pago estimado del mes' : 'Pendiente del extracto'} · ${safeMoney(pending, card.currency)}</p></div>
        <div class="alert-actions"><button type="button" class="btn primary small" data-action="credit-payment" data-id="${id}">Registrar abono</button>
          <button type="button" class="btn ghost small" data-action="credit-detail" data-id="${id}">${T.seeCard}</button></div>
      </section>`;
    }
    if (!status.needsStatement) return '';
    return `<section class="alert-card info">
      <span class="alert-icon" aria-hidden="true">${ico('receipt')}</span>
      <div class="grow"><strong>${esc(card.name)} hizo corte el ${esc(niceDate(status.lastCut))}</strong>
        <p class="small">Confirma el extracto del banco y te recordaremos cuánto y cuándo pagar.</p></div>
      <div class="alert-actions"><button type="button" class="btn primary small" data-action="credit-statement" data-id="${id}" ${status.statement ? 'data-fresh="true"' : ''}>Confirmar extracto</button></div>
    </section>`;
  }).join('');
}

function greeting() {
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches';
  const name = S.settings.userName?.trim();
  return name ? `${hello}, ${name}` : hello;
}

function upcomingChargesCard() {
  if (!S.settings.widgets.includes('recurrentes')) return '';
  const upcoming = S.recurring.filter((r) => r.active).sort((a, b) => a.nextDate.localeCompare(b.nextDate)).slice(0, 4);
  if (!upcoming.length) return '';
  return widgetBox('Próximos cobros',
    upcoming.map((r) => `<div class="balance"><span class="row nowrap">${catIcon(r.category, 'sm', r.type)}<span><strong>${esc(r.description)}</strong> <span class="muted small">· ${dayLabel(r.nextDate)}</span></span></span><span class="num ${r.type === 'income' ? 'pos' : ''}">${r.type === 'income' ? '+' : '−'} ${safeMoney(r.amount, r.currency)}</span></div>`).join(''),
    '<button class="btn ghost small" data-action="go" data-view="plan" data-tab="recurrentes">Ver todos</button>');
}

function summaryRange() {
  const current = today().slice(0, 7);
  const month = ui.summaryMonth || current;
  const mode = ui.summaryMode || 'month';
  if (mode === 'year') {
    const year = month.slice(0, 4);
    return { mode, month, label: `Año ${year}`, match: (date) => date.startsWith(year + '-') };
  }
  if (mode === '3m') {
    const start = shiftMonth(month, -2);
    return {
      mode,
      month,
      label: `${monthLabel(start)} – ${monthLabel(month)}`,
      match: (date) => date.slice(0, 7) >= start && date.slice(0, 7) <= month,
    };
  }
  return { mode: 'month', month, label: monthLabel(month), match: (date) => date.startsWith(month) };
}

function viewResumen() {
  const range = summaryRange();
  const currentMonth = today().slice(0, 7);
  const w = new Set(S.settings.widgets);
  const periodTx = S.transactions.filter((t) => range.match(t.date));
  const expenses = periodTx.filter((t) => t.type === 'expense');
  const incomes = periodTx.filter((t) => t.type === 'income');
  const totalInc = sum(incomes);
  const totalExp = sum(expenses);
  const net = totalInc - totalExp;
  const savePct = totalInc > 0 ? Math.round((net / totalInc) * 100) : null;
  const cards = [];
  if (w.has('presupuestos')) {
    const budgets = plansForToday().filter((plan) => plan.kind === 'limit' && !plan.complete && plan.range.start <= today());
    cards.push(widgetBox('Presupuestos vigentes',
      budgets.length ? budgets.map((plan) => meter(plan.category, plan.used, plan.amount)).join('') : `<p class="empty">${T.empty.budgets}</p>`,
      `<button class="btn ghost small" data-action="go" data-view="plan" data-tab="active">${budgets.length ? 'Ver planes' : 'Crear límite'}</button>`));
  }
  if (w.has('categorias')) {
    cards.push(widgetBox(`Gastos por categoría · ${range.label}`, categoryBars(expenses)));
  }
  if (w.has('tendencia')) cards.push(widgetBox('Ingresos y gastos, últimos 6 meses', trendChart()));
  cards.push(upcomingChargesCard());
  if (S.lists.length) cards.push(widgetBox('Listas compartidas', S.lists.slice(0, 3).map(listRow).join(''),
    '<button class="btn ghost small" data-action="go" data-view="listas">Ver todas</button>'));
  const hidden = ui.hideSummaryAmounts;
  const actionsHtml = `<button type="button" class="btn icon circle-btn" data-action="assistant-open" aria-label="Preguntar al Asistente">${ico('bot')}</button>
    <button class="btn icon circle-btn" data-action="summary-privacy" aria-label="${hidden ? 'Mostrar' : 'Ocultar'} montos" aria-pressed="${hidden}">${ico(hidden ? 'eyeOff' : 'eye')}</button>`;
  const toolbar = `<div class="summary-toolbar" role="region" aria-label="Período del resumen">
    <div class="summary-period-nav">
      <button type="button" class="btn icon small" data-action="summary-month-step" data-step="-1" aria-label="Mes anterior">${ico('back')}</button>
      <strong aria-live="polite">${esc(range.label)}</strong>
      <button type="button" class="btn icon small" data-action="summary-month-step" data-step="1" ${range.month >= currentMonth ? 'disabled' : ''} aria-label="Mes siguiente">${ico('next')}</button>
    </div>
    <div class="seg" role="group" aria-label="Alcance del resumen">
      <button type="button" data-action="summary-mode" data-mode="month" aria-pressed="${range.mode === 'month'}">Mes</button>
      <button type="button" data-action="summary-mode" data-mode="3m" aria-pressed="${range.mode === '3m'}">3 meses</button>
      <button type="button" data-action="summary-mode" data-mode="year" aria-pressed="${range.mode === 'year'}">Año</button>
    </div>
  </div>`;
  const kpis = `<div class="summary-kpis ${hidden ? 'amounts-hidden' : ''}">
    <div class="kpi-card">
      <span class="kpi-label">${ico('trendUp')} Ingresos del período</span>
      <strong class="kpi-value num pos">+ ${money(totalInc)}</strong>
      <span class="kpi-sub">${T.plural(incomes.length, 'movimiento', 'movimientos')}</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">${ico('trendDown')} Gastos del período</span>
      <strong class="kpi-value num out">− ${money(totalExp)}</strong>
      <span class="kpi-sub">${T.plural(expenses.length, 'movimiento', 'movimientos')}</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">${ico('analytics')} Balance neto</span>
      <strong class="kpi-value num ${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+ ' : '− '}${money(Math.abs(net))}</strong>
      <span class="kpi-sub">${savePct !== null ? (savePct >= 0 ? `Tasa de ahorro: ${savePct} %` : `Déficit del período: ${Math.abs(savePct)} %`) : 'Sin ingresos registrados en este período'}</span>
    </div>
  </div>`;
  return `${head('Resumen', { sub: range.label, extra: actionsHtml })}
    ${toolbar}
    ${kpis}
    <div class="grid summary-grid ${hidden ? 'amounts-hidden' : ''}">${cards.join('') || '<section class="card empty">Puedes activar las secciones de Resumen en Ajustes.</section>'}</div>`;
}

function viewInicio() {
  const w = new Set(S.settings.widgets);
  const currentMonth = today().slice(0, 7);
  const monthName = new Date().toLocaleDateString('es', { month: 'long' });
  const tx = S.transactions.filter((t) => t.date.startsWith(currentMonth));
  const exp = tx.filter((t) => t.type === 'expense');
  const inc = sum(tx.filter((t) => t.type === 'income'));
  const out = sum(exp);
  const accountsTotal = sum(cashAccounts(), (a) => a.balanceBase ?? a.balance ?? 0);
  const recent = [...S.transactions, ...(S.transfers || []).map((tr) => ({ ...tr, _kind: 'transfer' }))]
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 6);
  const dateLabel = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  const hero = w.has('resumen') ? `<section class="hero home-hero" aria-labelledby="home-balance-title">
      <p class="label" id="home-balance-title">Disponible en tus cuentas</p>
      <div class="value ${accountsTotal < 0 ? 'neg' : ''}">${flow(accountsTotal, { key: 'home-total' })}</div>
      <div class="flows">
        <span class="in"><small>${ico('trendUp')} Ingresos de ${esc(monthName)}</small>${flow(inc, { key: 'home-in', sign: '+ ' })}</span>
        <span class="out"><small>${ico('trendDown')} Gastos de ${esc(monthName)}</small>${flow(out, { key: 'home-out', sign: '− ' })}</span>
      </div>
    </section>` : '';
  const first = !recent.length;
  const recentCard = w.has('recientes') ? `<section class="widget home-recent">
      <div class="widget-head"><h2>Recientes</h2>${first ? '' : '<button class="btn ghost small" data-action="go" data-view="movimientos">Ver todos</button>'}</div>
      ${first ? `<div class="card">${emptyState(T.empty.tx, { icon: 'receipt', actionName: 'capture' })}
        ${creditAccounts().length ? '' : '<div class="empty-extra"><button class="btn ghost small" data-action="demo">Cargar datos de ejemplo</button></div>'}</div>`
        : groupedTxHtml(recent)}
    </section>` : '';
  const balances = debtCard() + (w.has('cuentas') ? accountsCard() : '');

  return `${head(greeting(), { sub: dateLabel, cls: 'home-head', extra: `<button type="button" class="btn icon circle-btn" data-action="assistant-open" aria-label="Preguntar al Asistente">${ico('bot')}</button>` })}
  <div class="grid home-grid">
    ${hero}
    ${creditAlerts()}
    ${balances ? `<div class="home-column ${recentCard ? 'half' : ''}">${balances}</div>` : ''}
    ${recentCard ? `<div class="home-column ${balances ? 'half' : ''}">${recentCard}</div>` : ''}
  </div>`;
}

/** «Más»: herramientas y ajustes, con búsqueda. [grupo, vista, sección, ícono, nombre, ayuda, palabras clave] */
const MORE_ITEMS = [
  ['Herramientas', 'asistente', '', 'bot', 'Asistente', 'Pregunta por tus gastos, metas y ahorro', 'chat ia preguntar'],
  ['Herramientas', 'listas', '', 'users', 'Listas compartidas', 'Divide gastos de un viaje o del apartamento', 'dividir amigos'],
  ['Ajustes', 'ajustes', 'ajustes-perfil', 'user', 'Perfil y apariencia', 'Tu nombre, el tema y las secciones de Inicio y Resumen', 'tema oscuro claro saludo widgets'],
  ['Ajustes', 'ajustes', 'ajustes-cuentas', 'wallet', 'Cuentas y tarjetas', 'Saldos, tarjetas de crédito y cuenta predeterminada', 'banco nequi credito cupo'],
  ['Ajustes', 'ajustes', 'ajustes-categorias', 'tag', 'Categorías', 'Crea o elimina tus categorías', 'iconos colores'],
  ['Ajustes', 'ajustes', 'ajustes-moneda', 'coins', 'Moneda y conversor', 'Moneda principal y tasas de cambio', 'dolar euro cop'],
  ['Ajustes', 'ajustes', 'ajustes-auto', 'phone', 'Automatizaciones', 'WhatsApp, notificaciones del banco y Atajos', 'token android apple'],
  ['Ajustes', 'ajustes', 'ajustes-ia', 'spark', 'Inteligencia artificial', 'Qué datos recibe el proveedor', 'openai gemini privacidad'],
  ['Ajustes', 'ajustes', 'ajustes-datos', 'database', 'Datos y respaldo', 'Importar, exportar, ejemplo y borrar todo', 'csv backup respaldo exportar'],
];

function viewMas() {
  const groups = [...new Set(MORE_ITEMS.map(([group]) => group))];
  return `${head('Más')}
  <div class="sheet-search more-search">${ico('search')}<input type="search" id="more-q" placeholder="Buscar en Más" aria-label="Buscar en Más" autocomplete="off"></div>
  <div class="more-list" id="more-list">
    ${groups.map((group) => `<h2 class="more-group">${esc(group)}</h2>
      ${MORE_ITEMS.filter(([g]) => g === group).map(([, view, section, icon, label, hint, words]) =>
        `<button type="button" class="more-item" data-action="go" data-view="${view}" ${section ? `data-section="${section}"` : ''} data-search="${esc(searchKey(`${label} ${hint} ${words}`))}">
          <span class="cat" style="--cat:#2563eb" aria-hidden="true">${ico(icon)}</span>
          <span class="grow"><strong>${esc(label)}</strong><small>${esc(hint)}</small></span>${ico('next')}</button>`).join('')}`).join('')}
    ${S.cloud ? `<h2 class="more-group">Sesión</h2><button type="button" class="more-item" data-action="logout" data-search="cerrar sesion salir">
      <span class="cat" style="--cat:#64748b" aria-hidden="true">${ico('logout')}</span><span class="grow"><strong>Cerrar sesión</strong><small>Sal de Bolsillo en este dispositivo</small></span></button>` : ''}
    <p class="empty more-empty" hidden>${T.empty.more}</p>
  </div>
  <p class="small muted more-foot">Vista compacta para la pantalla de inicio del teléfono: <a href="/widget.html">abrir widget</a>.</p>`;
}

let moreNodes = null;
/** Filtra «Más» moviendo los mismos nodos, para que AutoAnimate muestre qué entra y qué sale. */
function filterMore(query) {
  const list = $('#more-list');
  if (!list) return;
  moreNodes ||= [...list.children];
  const q = searchKey(query.trim());
  const empty = moreNodes.find((node) => node.matches('.more-empty'));
  const matches = q ? moreNodes.filter((node) => node.matches('.more-item') && node.dataset.search.includes(q))
    : moreNodes.filter((node) => node !== empty);
  empty.hidden = Boolean(matches.length) || !q;
  list.replaceChildren(...matches, empty);
}

function matchesFilterRange(date, amount, f) {
  return (!f.month || date.startsWith(f.month)) && (!f.from || date >= f.from) && (!f.to || date <= f.to)
    && (f.min === '' || amount >= Number(f.min)) && (f.max === '' || amount <= Number(f.max));
}

function filteredTx() {
  const f = ui.filters;
  const q = f.q.trim().toLowerCase();
  return S.transactions.filter((t) =>
    (!f.type || t.type === f.type) && (!f.category || t.category === f.category) && matchesFilterRange(t.date, t.amountBase, f) &&
    (!f.tag || t.tags.includes(f.tag)) && (!f.accountId || t.accountId === f.accountId) &&
    (!f.recurring || (f.recurring === 'yes') === Boolean(t.recurringId || t.source === 'recurrente')) &&
    (!q || [t.description, t.note, t.category, accountById(t.accountId)?.name || '', t.tags.map((g) => '#' + g).join(' '), String(t.amount)].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/** Detalle de una transferencia, con el mismo formato de tiquete que un movimiento. */
function viewTransferDetail(tr, { inline = false } = {}) {
  const fromAcc = accountById(tr.fromAccountId);
  const toAcc = accountById(tr.toAccountId);
  const hidden = ui.hideDetailAmount;
  const amountText = hidden ? '$ •••••' : safeMoney(tr.amount, tr.fromCurrency);
  const converted = tr.toCurrency && tr.toCurrency !== tr.fromCurrency;
  const payment = tr.kind === 'creditPayment';
  const account = (acc) => acc
    ? `${accountIcon(acc.type)}${esc(acc.name)}`
    : '<span class="muted">Cuenta eliminada</span>';
  const auto = `Transferencia de ${fromAcc?.name || ''} a ${toAcc?.name || ''}`;
  const note = tr.description && tr.description !== auto && tr.description !== 'Transferencia' ? tr.description : '';
  return `<div class="detail-wrap">
    <header class="detail-head">
      <div class="detail-head-l">
        ${inline ? '' : `<button type="button" class="btn circle-btn" data-action="detail-back" aria-label="Volver">${ico('back')}</button>`}
        <h1>${inline ? 'Detalle de transferencia' : 'Detalle'}</h1>
      </div>
      <div class="detail-head-r">
        <button type="button" class="btn circle-btn" data-action="detail-hide" aria-label="${hidden ? 'Mostrar monto' : 'Ocultar monto'}" aria-pressed="${hidden}">${ico(hidden ? 'eyeOff' : 'eye')}</button>
        <button type="button" class="btn circle-btn danger" data-action="tr-del" data-id="${esc(tr.id)}" aria-label="Eliminar transferencia">${ico('trash')}</button>
      </div>
    </header>
    <article class="tx-ticket">
      <div class="tx-ticket-top">
        <span class="tx-ticket-cat" style="--cat:#2563eb" aria-hidden="true">${ico(payment ? 'card' : 'transfer')}</span>
        <div class="tx-ticket-titles">
          <div class="tx-ticket-title">${esc(note || (payment ? 'Abono a tarjeta' : 'Transferencia'))}</div>
          <div class="tx-ticket-kind transfer">${payment ? 'ABONO A TARJETA' : 'TRANSFERENCIA'}</div>
        </div>
        <div class="tx-ticket-amount-col">
          <div class="tx-ticket-amount num">${esc(amountText)}</div>
        </div>
      </div>
      <div class="tx-ticket-sep" aria-hidden="true"></div>
      <div class="tx-ticket-meta">
        <div class="tx-ticket-row"><span class="tx-ticket-k">Desde</span><span class="tx-ticket-v">${tr.external ? 'Cuenta externa' : account(fromAcc)}</span></div>
        <div class="tx-ticket-row"><span class="tx-ticket-k">Hacia</span><span class="tx-ticket-v">${account(toAcc)}</span></div>
        ${converted ? `<div class="tx-ticket-row"><span class="tx-ticket-k">Llega</span><span class="tx-ticket-v num">${hidden ? '•••••' : safeMoney(tr.toAmount, tr.toCurrency)}</span></div>` : ''}
        ${movementDateRows(tr)}
      </div>
      <div class="tx-ticket-sep" aria-hidden="true"></div>
      <div class="tx-ticket-note">
        ${ico('note')}
        <span>${tr.external ? (tr.includedInInitialDebt ? 'Este abono ya estaba incluido en la deuda inicial.' : 'Este abono externo reduce la deuda de la tarjeta.')
          : payment ? 'Este abono reduce la deuda de la tarjeta y el saldo de la cuenta desde la que pagaste.' : 'Mueve saldo entre tus cuentas. No cuenta como gasto ni como ingreso.'}</span>
      </div>
    </article>
  </div>`;
}

function transferRow(tr) {
  const toAcc = accountById(tr.toAccountId);
  const fromAcc = accountById(tr.fromAccountId);
  const selected = ui.view === 'movimientos' && desktopSplit.matches && ui.inlineSelectedKind === 'tr' && ui.inlineSelectedId === tr.id;
  return `<button class="tx${selected ? ' is-selected' : ''}" data-action="tr-detail" data-id="${esc(tr.id)}" data-swipe="tr">
    <span class="cat" style="--cat:#2563eb" aria-hidden="true">${ico(tr.kind === 'creditPayment' ? 'card' : 'transfer')}</span>
    <span class="grow"><span class="title">${esc(tr.description || 'Transferencia')}</span><span class="meta">${tr.external ? 'Cuenta externa' : esc(fromAcc?.name || 'Cuenta eliminada')} → ${esc(toAcc?.name || 'Cuenta eliminada')}</span></span>
    <span class="tx-amounts"><span class="amount num">${safeMoney(tr.amount, tr.fromCurrency)}</span></span>
  </button>`;
}

function groupedTxHtml(list) {
  let html = '';
  let day = '';
  const yesterday = shiftDay(today(), -1);
  for (const t of list) {
    if (t.date !== day) {
      if (day) html += '</div>';
      day = t.date;
      const net = sum(list.filter((x) => x.date === day && x._kind !== 'transfer'), (x) => (x.type === 'income' ? x.amountBase : -x.amountBase));
      const label = day === today() ? 'Hoy' : day === yesterday ? 'Ayer' : dayLabel(day);
      html += `<div class="day"><span>${label}</span>${net ? `<span class="num ${net > 0 ? 'pos' : ''}">${net > 0 ? '+ ' : '− '}${money(Math.abs(net))}</span>` : ''}</div><div class="group">`;
    }
    html += t._kind === 'transfer' ? transferRow(t) : txRow(t);
  }
  if (day) html += '</div>';
  return html;
}

function filteredTransfers() {
  const f = ui.filters;
  if ((f.type && f.type !== 'transfer') || f.category || f.tag || f.recurring === 'yes') return [];
  const q = f.q.trim().toLowerCase();
  return (S.transfers || [])
    .filter((tr) => matchesFilterRange(tr.date, tr.amountBase ?? tr.amount, f)
      && (!f.accountId || tr.fromAccountId === f.accountId || tr.toAccountId === f.accountId)
      && (!q || [tr.description, accountById(tr.fromAccountId)?.name || '', accountById(tr.toAccountId)?.name || '', String(tr.amount)].join(' ').toLowerCase().includes(q)))
    .map((tr) => ({ ...tr, _kind: 'transfer' }));
}

function resolveInlineSelection(combined) {
  if (!combined.length) {
    ui.inlineSelectedId = null;
    return null;
  }
  if (ui.inlineSelectedId) {
    const found = combined.find((item) => item.id === ui.inlineSelectedId && (item._kind === 'transfer' ? 'tr' : 'tx') === ui.inlineSelectedKind);
    if (found) return found;
  }
  const first = combined[0];
  ui.inlineSelectedId = first.id;
  ui.inlineSelectedKind = first._kind === 'transfer' ? 'tr' : 'tx';
  return first;
}

function movementsAsideHtml(combined) {
  const active = resolveInlineSelection(combined);
  if (!active) {
    return `<section class="card empty">Selecciona un movimiento para ver su tiquete completo, editarlo o registrar devoluciones.</section>`;
  }
  return active._kind === 'transfer' ? viewTransferDetail(active, { inline: true }) : viewTxDetail(active, { inline: true });
}

function txListHtml() {
  const list = filteredTx();
  const transfers = filteredTransfers();
  const combined = [...list, ...transfers].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  if (!combined.length) {
    if (!S.transactions.length && !(S.transfers || []).length) return `<div class="card">${emptyState(T.empty.tx, { icon: 'receipt', actionName: 'capture' })}</div>`;
    return `<div class="card">${emptyState(T.empty.filtered, { icon: 'search', actionName: 'filters-reset' })}</div>`;
  }
  const inc = sum(list.filter((t) => t.type === 'income'));
  const exp = sum(list.filter((t) => t.type === 'expense'));
  const net = inc - exp;
  const limit = Math.max(80, ui.txLimit || 80);
  const shown = combined.slice(0, limit);
  const remaining = combined.length - shown.length;
  resolveInlineSelection(combined);
  let masterHtml = `<div class="tx-summary" role="status"><strong>${T.plural(list.length, 'movimiento', 'movimientos')}${transfers.length ? ` <small>· ${T.plural(transfers.length, 'transferencia', 'transferencias')}</small>` : ''}</strong>
    ${list.length ? `<span class="num ${net >= 0 ? 'pos' : 'out'}">${net >= 0 ? '+' : '−'} ${money(Math.abs(net))}</span>` : ''}</div>`;
  masterHtml += groupedTxHtml(shown);
  if (remaining > 0) {
    masterHtml += `<div class="tx-load-more">
      <button type="button" class="btn" data-action="tx-more">Mostrar ${Math.min(80, remaining)} más <span class="muted small">(${remaining} restantes)</span></button>
    </div>`;
  }
  return `<div class="movements-layout">
    <div class="movements-master">${masterHtml}</div>
    <aside class="movements-aside" id="movements-aside" aria-label="Detalle del movimiento seleccionado">${movementsAsideHtml(combined)}</aside>
  </div>`;
}

/** Filtros activos como chips que se quitan con un toque. */
function activeFilterChips() {
  const f = ui.filters;
  const chips = [];
  const label = { expense: 'Gastos', income: 'Ingresos', transfer: 'Transferencias' };
  if (f.type === 'transfer') chips.push(['type', label[f.type]]);
  if (f.month) chips.push(['month', monthLabel(f.month)]);
  if (f.from || f.to) chips.push(['range', `${f.from ? dayLabel(f.from) : 'Inicio'} – ${f.to ? dayLabel(f.to) : 'hoy'}`]);
  if (f.category) chips.push(['category', f.category]);
  if (f.accountId) chips.push(['accountId', accountById(f.accountId)?.name || 'Cuenta']);
  if (f.tag) chips.push(['tag', '#' + f.tag]);
  if (f.recurring) chips.push(['recurring', f.recurring === 'yes' ? 'Solo recurrentes' : 'No recurrentes']);
  if (f.min !== '' || f.max !== '') chips.push(['amount', `${f.min !== '' ? money(+f.min) : '$ 0'} – ${f.max !== '' ? money(+f.max) : 'sin límite'}`]);
  if (!chips.length) return '';
  return `<div class="active-filters" aria-label="Filtros activos">${chips.map(([key, text]) =>
    `<button type="button" class="chip removable" data-action="filter-remove" data-key="${key}" aria-label="Quitar filtro ${esc(text)}">${esc(text)}${ico('close')}</button>`).join('')}
    <button type="button" class="btn ghost small" data-action="filters-reset">Quitar todos</button></div>`;
}

function viewMovimientos() {
  const f = ui.filters;
  const count = [f.type === 'transfer', f.category, f.tag, f.accountId, f.recurring, f.month || f.from || f.to, f.min !== '' || f.max !== ''].filter(Boolean).length;
  const types = [['', 'Todo'], ['expense', 'Gastos'], ['income', 'Ingresos']];
  const headerActions = `<button type="button" class="btn icon circle-btn" data-action="assistant-open" aria-label="Preguntar al Asistente">${ico('bot')}</button>`;
  return `${head('Movimientos', { extra: headerActions })}
  <div class="movement-toolbar">
    <div class="sheet-search movement-search">${ico('search')}<input type="search" id="q" placeholder="Buscar por nombre, categoría, nota o monto" value="${esc(f.q)}" aria-label="Buscar movimientos" autocomplete="off">
      <button type="button" class="search-clear" id="q-clear" data-action="search-clear" aria-label="Limpiar búsqueda" ${f.q ? '' : 'hidden'}>${ico('close')}</button></div>
    <div class="movement-row">
      <div class="seg movement-types" role="group" aria-label="Tipo de movimiento">${types.map(([value, label]) =>
        `<button type="button" data-action="movement-type" data-type="${value}" aria-pressed="${(f.type || '') === value}">${label}</button>`).join('')}</div>
      <button type="button" class="btn movement-filter ${count ? 'is-active' : ''}" data-action="filters-open" aria-haspopup="dialog">
        ${ico('sliders')} <span class="label">Filtros</span>${count ? ` <span class="badge" aria-label="${count} activos">${count}</span>` : ''}
      </button>
    </div>
  </div>
  ${activeFilterChips()}
  <div id="tx-list">${txListHtml()}</div>`;
}

function openFilters(trigger, f = ui.filters) {
  const current = today().slice(0, 7);
  const previous = shiftMonth(current, -1);
  const months = [...new Set([...S.transactions, ...(S.transfers || [])].map((t) => t.date.slice(0, 7)))]
    .filter((m) => m !== current && m !== previous).sort().reverse();
  const period = f.from || f.to ? 'custom' : (f.month && f.month !== current && f.month !== previous ? 'history' : f.month);
  const count = (values) => {
    const tally = new Map();
    for (const value of values) tally.set(value, (tally.get(value) || 0) + 1);
    return tally;
  };
  const categories = count(S.transactions.map((t) => t.category));
  const tags = count(S.transactions.flatMap((t) => t.tags));
  if (f.category && !categories.has(f.category)) categories.set(f.category, 0);
  if (f.tag && !tags.has(f.tag)) tags.set(f.tag, 0);
  const section = (key, title, values, selected) => `<fieldset class="filter-group">
    <legend>${title}</legend><input type="hidden" name="${key}" value="${esc(selected)}">
    <div class="chips">${values.map(([value, label, icon = '', n]) => `<button type="button" class="chip" data-action="filter-choice" data-value="${esc(value)}" aria-pressed="${selected === value}">
      ${icon}<span>${esc(label)}</span>${n === undefined ? '' : `<small>${n}</small>`}
    </button>`).join('')}</div></fieldset>`;
  const dialog = $('#dialog');
  dialog.innerHTML = `<form class="sheet-panel" data-form="filters">
    <header class="sheet-head panel-head"><h2 id="dialog-title">Filtros</h2>
      <button type="button" class="btn ghost small" data-action="filters-clear" ${trigger ? '' : 'autofocus'}>Limpiar</button>
      <button type="button" class="btn icon" data-action="close" aria-label="Cerrar filtros" ${trigger ? 'autofocus' : ''}>${ico('close')}</button>
    </header>
    <div class="panel-body filter-body">
      ${section('period', 'Período', [['', 'Todos'], [current, 'Este mes'], [previous, 'Mes anterior'], ['custom', 'Personalizado'], ...(months.length ? [['history', 'Otro mes']] : [])], period)}
      <div class="filter-pair" data-period="custom" ${period === 'custom' ? '' : 'hidden'}>
        <label>Desde<input type="date" name="from" value="${esc(f.from)}"></label>
        <label>Hasta<input type="date" name="to" value="${esc(f.to)}"></label>
      </div>
      ${months.length ? `<div data-period="history" ${period === 'history' ? '' : 'hidden'}>
        <label>Mes<select name="historyMonth">${opts(months.map((m) => [m, monthLabel(m)]), f.month)}</select></label>
      </div>` : ''}
      ${section('type', 'Tipo de movimiento', [['', 'Todos'], ['expense', 'Gastos'], ['income', 'Ingresos'], ['transfer', 'Transferencias']], f.type)}
      ${section('recurring', 'Recurrentes', [['', 'Todos'], ['yes', 'Solo recurrentes'], ['no', 'No recurrentes']], f.recurring)}
      ${categories.size ? section('category', 'Categoría', [['', 'Todas'], ...[...categories].sort((a, b) => b[1] - a[1]).map(([c, n]) => {
        const type = S.categories.expense.includes(c) ? 'expense' : 'income';
        return [c, c, catIcon(c, 'sm', type), n];
      })], f.category) : ''}
      ${S.accounts.length ? section('accountId', 'Cuenta', [['', 'Todas'], ...S.accounts.map((a) => [a.id, a.name, accountIcon(a.type)])], f.accountId) : ''}
      ${tags.size ? section('tag', 'Etiquetas', [['', 'Todas'], ...[...tags].sort((a, b) => b[1] - a[1]).map(([t, n]) => [t, '#' + t, '', n])], f.tag) : ''}
      <fieldset class="filter-group"><legend>Monto · ${esc(base())}</legend><div class="filter-pair">
        <label>Mínimo<input name="min" ${moneyField(f.min)} data-amount-range="nonnegative" placeholder="0"></label>
        <label>Máximo<input name="max" ${moneyField(f.max)} data-amount-range="nonnegative" placeholder="Sin límite"></label>
      </div></fieldset>
    </div>
    <footer class="panel-footer"><p class="form-error" role="alert"></p><button class="btn primary block" type="submit">Listo</button></footer>
  </form>`;
  showDialog('filters', !!trigger);
}

function spendingInPlanRange(plan, range, date) {
  const used = sum(S.transactions.filter((tx) => tx.type === 'expense' && tx.category === plan.category
    && tx.date >= range.start && tx.date <= range.end && tx.date <= date), (tx) => tx.amountBase);
  return Math.round(used * 100) / 100;
}

function plansForToday() {
  const date = today();
  const legacy = Object.entries(S.budgets).map(([category, amount]) => ({
    id: `legacy:${category}`, kind: 'limit', category, amount, currency: base(),
    period: 'month', repeat: true, ...periodBounds('month', date),
  }));
  return [...(S.plans || []), ...legacy].map((plan) => {
    if (plan.kind === 'goal') {
      const used = Math.round(sum(plan.contributions, (entry) => entry.amount) * 100) / 100;
      return { ...plan, used, complete: used >= plan.amount };
    }
    const range = limitOccurrence(plan, date);
    return { ...plan, range, used: spendingInPlanRange(plan, range, date), complete: !plan.repeat && date > range.end };
  });
}

const planBadge = (icon, tone = '') => `<span class="plan-badge ${tone}">${ico(icon)}</span>`;

function planRangeLabel(period, range) {
  if (period === 'month') return monthLabel(range.start.slice(0, 7));
  if (period === 'year') return range.start.slice(0, 4);
  const short = (date) => new Date(date + 'T12:00:00').toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${short(range.start)} – ${short(range.end)}`;
}

function planProgress(plan) {
  const goal = plan.kind === 'goal';
  const pct = plan.amount ? Math.round(plan.used / plan.amount * 100) : 0;
  const over = !goal && plan.used > plan.amount;
  const format = (amount) => safeMoney(amount, plan.currency);
  const left = goal && plan.complete ? '¡Lo lograste! Alcanzaste la meta.' : over ? `Te pasaste del límite por ${format(plan.used - plan.amount)}`
    : `${goal ? 'Te faltan' : 'Te quedan'} ${format(Math.max(0, plan.amount - plan.used))}`;
  return `<div class="plan-progress ${over ? 'over' : ''}">
    <div class="plan-figures"><span><b class="num">${format(plan.used)}</b> <span class="muted">de ${format(plan.amount)}</span></span><strong class="num">${pct} %</strong></div>
    ${usageBar(pct, goal ? 'Avance de la meta' : 'Límite usado', { goal })}
    <p class="small muted">${left}</p>
  </div>`;
}

function planStatus(plan) {
  if (plan.kind === 'goal') return plan.complete ? statusChip('Meta cumplida', 'good', 'success') : statusChip('Ahorrando', 'info', 'piggy');
  const pct = plan.amount ? plan.used / plan.amount * 100 : 0;
  if (plan.complete) return statusChip('Terminado', 'neutral', 'check');
  return pct > 100 ? statusChip('Límite superado', 'bad', 'error') : pct >= 80 ? statusChip('Cerca del límite', 'warn', 'warning') : statusChip('En control', 'good', 'success');
}

function planCard(plan) {
  const goal = plan.kind === 'goal';
  return `<article class="card plan-card">
    <button type="button" class="plan-card-open" data-action="plan-detail" data-id="${esc(plan.id)}" aria-label="Ver ${esc(goal ? plan.name : plan.category)}">
      ${goal ? planBadge('piggy', 'savings') : catIcon(plan.category)}
      <span class="grow"><strong>${esc(goal ? plan.name : plan.category)}</strong>
        <span class="muted small">${goal ? 'Meta de ahorro' : 'Límite de gasto'}</span>
        ${goal ? '' : `<span class="muted small plan-period-label">${esc(planRangeLabel(plan.period, plan.range))}</span>`}
      </span>${planStatus(plan)}
    </button>
    ${planProgress(plan)}
  </article>`;
}

function recurringStatus(rule, hasPayment, date) {
  if (!rule.active) return statusChip('En pausa');
  if (rule.nextDate < date) return statusChip('Vencido', 'warn');
  if (rule.nextDate === date) return statusChip('Pendiente');
  if (hasPayment) return statusChip(rule.type === 'income' ? 'Recibido' : 'Pagado', 'good', 'check');
  return statusChip('Programado');
}

function planRecurring() {
  const rules = [...S.recurring].sort((a, b) => Number(b.active) - Number(a.active) || a.nextDate.localeCompare(b.nextDate));
  if (!rules.length) return `<div class="card">${emptyState(T.empty.recurring, { icon: 'repeat' })}</div>`;
  const paid = new Set(S.transactions.map((tx) => tx.recurringId));
  const date = today();
  return `<div class="plan-cards">
    ${rules.map((rule) => `<article class="card plan-card">
      <button type="button" class="plan-card-open" data-action="rec-detail" data-id="${esc(rule.id)}" aria-label="Ver ${esc(rule.description)}">
        ${catIcon(rule.category, '', rule.type)}
        <span class="grow"><strong>${esc(rule.description)}</strong>
          <span class="muted small">${rule.type === 'income' ? 'Ingreso' : 'Gasto'} · ${FREQ[rule.frequency]}</span>
          <span class="muted small">${esc(rule.category)}</span>
        </span>${recurringStatus(rule, paid.has(rule.id), date)}
      </button>
      <div class="plan-figures recurring-figures"><b>${safeMoney(rule.amount, rule.currency)}</b>
        <span class="muted small">${dayLabel(rule.nextDate)}</span></div>
    </article>`).join('')}
  </div>`;
}

function viewRecurringDetail(rule) {
  const id = esc(rule.id);
  const income = rule.type === 'income';
  const history = S.transactions.filter((tx) => tx.recurringId === rule.id)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const date = today();
  const canPay = rule.active && rule.nextDate <= date;
  const status = recurringStatus(rule, history.length > 0, date);
  return `${head(esc(rule.description), { back: 'rec-back', extra: status })}
    <section class="card recurring-detail">
      <div class="balance"><span>${income ? 'Ingreso' : 'Gasto'} · ${FREQ[rule.frequency]}</span><strong>${safeMoney(rule.amount, rule.currency)}</strong></div>
      <div class="balance"><span>Próxima fecha</span><strong>${dayLabel(rule.nextDate)}</strong></div>
      <div class="balance"><span>Cuenta</span><strong>${esc(accountById(rule.accountId)?.name || 'Sin cuenta')}</strong></div>
      <div class="balance"><span>Categoría</span><strong>${esc(rule.category)}</strong></div>
      ${canPay ? `<button class="btn primary block recurring-pay" data-action="rec-pay" data-id="${id}" data-date="${esc(rule.nextDate)}">${ico('check')} ${income ? 'Marcar como recibido' : 'Marcar como pagado'}</button>` : ''}
      <div class="recurring-actions" role="group" aria-label="Acciones del recurrente">
        <button class="btn ghost" data-action="rec-edit" data-id="${id}">${ico('pencil')} Editar</button>
        <button class="btn ghost" data-action="rec-toggle" data-id="${id}" data-active="${rule.active}">${ico(rule.active ? 'pause' : 'play')} ${rule.active ? 'Pausar' : 'Reanudar'}</button>
        <button class="btn ghost danger" data-action="rec-del" data-id="${id}">${ico('trash')} Eliminar</button>
      </div>
    </section>
    <section class="card recurring-history">
      <h2>${income ? 'Ingresos registrados' : 'Pagos realizados'}</h2>
      ${history.length ? history.map((tx) => txRow(tx, { withDate: true })).join('') : '<p class="muted">Aún no hay movimientos registrados.</p>'}
    </section>`;
}

function viewPlan() {
  const rule = S.recurring.find((r) => r.id === ui.recurringDetailId);
  if (rule) return viewRecurringDetail(rule);
  const recurring = ui.planTab === 'recurrentes';
  if (recurring) return `${head('Recurrentes', { back: 'plan-back' })}
    ${planRecurring()}`;
  const plans = plansForToday();
  const complete = ui.planTab === 'complete';
  const counts = { active: plans.filter((p) => !p.complete).length, complete: plans.filter((p) => p.complete).length };
  const tab = (v, label, icon) => `<button type="button" data-action="plan-tab" data-tab="${v}" aria-pressed="${ui.planTab === v}">${ico(icon)}${label}<span class="count">${counts[v]}</span></button>`;
  const header = head('Plan', { extra: `<button type="button" class="btn ghost small" data-action="plan-tab" data-tab="recurrentes">${ico('repeat')} Recurrentes</button><button type="button" class="btn icon circle-btn" data-action="assistant-open" aria-label="Preguntar al Asistente">${ico('bot')}</button>` });
  if (!plans.length) return `${header}<div class="card">${emptyState(T.empty.plans, { icon: 'target' })}</div>`;
  const visible = plans.filter((plan) => plan.complete === complete);
  return `${header}<div class="plan-tabs seg wide" role="group" aria-label="Estado de los planes">
    ${tab('active', 'Activos', 'clock')}${tab('complete', 'Completados', 'check')}
  </div><div class="plan-cards">${visible.length ? visible.map(planCard).join('') :
    `<p class="card empty">${complete ? T.empty.plansDone : T.empty.plansActive}</p>`}</div>`;
}

function openPlanCreate() {
  $('#dialog').innerHTML = `<div class="sheet-head">
    <h2 id="dialog-title">Crear plan</h2><button type="button" class="btn icon" data-action="close" aria-label="Cerrar" autofocus>${ico('close')}</button>
    </div><div class="plan-create-menu">
    <button type="button" data-action="plan-editor" data-kind="limit">${planBadge('shield', 'limit')}
      <span class="grow"><strong>Controlar un gasto</strong><small>Tope para una categoría</small></span>${ico('next')}</button>
    <button type="button" data-action="plan-editor" data-kind="goal">${planBadge('piggy', 'savings')}
      <span class="grow"><strong>Ahorrar para una meta</strong><small>Registra aportes a un objetivo</small></span>${ico('next')}</button>
  </div>`;
  showDialog('register');
}

function planDialogHeader(title, backAction, id = '') {
  return `<header class="tx-form-head"><button type="button" class="btn icon" data-action="${backAction}" data-id="${esc(id)}"
    aria-label="Volver" autofocus>${ico('back')}</button><h2 id="dialog-title">${title}</h2></header>`;
}

function planAmountField(title, value, currency) {
  const symbol = new Intl.NumberFormat('es-CO', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0).find((part) => part.type === 'currency')?.value || currency;
  return `<label class="plan-amount-label" for="plan-amount">${title} <small>${esc(currency)}</small></label>
    <div class="plan-amount-field"><span aria-hidden="true">${esc(symbol)}</span>
      <input id="plan-amount" name="amount" ${moneyField(value)} data-two-decimals placeholder="0" required>
    </div>`;
}

function openPlanEditor(kind, plan) {
  const goal = kind === 'goal';
  const title = plan ? (goal ? 'Editar meta' : 'Editar límite') : (goal ? 'Nueva meta' : 'Nuevo límite');
  const period = plan?.period || 'month';
  const range = plan?.start ? { start: plan.start, end: plan.end } : periodBounds(period, today());
  $('#dialog').innerHTML = `<form class="tx-form plan-editor" data-form="plan" data-id="${esc(plan?.id)}">
    ${planDialogHeader(title, plan ? 'plan-detail' : 'plan-create', plan?.id)}
    <div class="tx-form-body">
      <input type="hidden" name="kind" value="${kind}">
      ${planAmountField(goal ? 'Monto objetivo' : 'Límite máximo', plan?.amount ?? '', plan?.currency || base())}
      <div class="plan-fields">
        ${goal ? `<label class="plan-field">${planBadge('piggy', 'savings')}<span><span class="small muted">Nombre de la meta</span>
          <input name="name" placeholder="Ej. Viaje a la playa" maxlength="60" value="${esc(plan?.name)}" required></span></label>` : `
        <label class="plan-field">${planBadge('shield', 'limit')}<span class="plan-field-text">
          <span class="small muted">Categoría</span><select name="category" aria-label="Categoría">
            ${plan?.category ? '' : '<option value="" selected disabled>Seleccionar categoría</option>'}${catOpts('expense', plan?.category)}
          </select></span></label>
        <input type="hidden" name="period" value="${period}"><input type="hidden" name="start" value="${range.start}"><input type="hidden" name="end" value="${range.end}">
        <button type="button" class="plan-field plan-period-trigger" data-action="plan-period-open" aria-haspopup="dialog">
          ${planBadge('calendar')}<span class="plan-field-text">
            <span class="small muted">Período</span><strong data-plan-period-label>${PLAN_PERIODS[period]}</strong>
            <span class="small muted" data-plan-range-label>${esc(planRangeLabel('custom', range))}</span>
          </span>${ico('next')}</button>
        <label class="plan-field tx-save-another">${planBadge('repeat', 'repeat')}<span class="plan-field-text">
          <strong>Recurrente</strong><span class="muted small">Renovar automáticamente al finalizar</span>
          </span><input type="checkbox" name="repeat" role="switch" ${plan?.repeat ? 'checked' : ''}></label>`}
      </div>
    </div>
    <div class="tx-form-footer"><p class="form-error" role="alert"></p>
      <button type="submit" class="btn primary block" ${plan ? '' : 'disabled'}>Guardar</button>
    </div>
  </form>`;
  showDialog('transaction');
  updatePlanSave($('[data-form="plan"]'));
}

function openPlanPeriod(trigger) {
  const { period, start, end } = trigger.form.elements;
  const sheet = $('#plan-period');
  sheet.innerHTML = `<form class="sheet-panel" data-form="plan-period">
    <header class="sheet-head panel-head"><h2 id="plan-period-title">Seleccionar período</h2>
      <button type="button" class="btn icon" data-action="plan-period-close" aria-label="Cerrar" autofocus>${ico('close')}</button></header>
    <div class="panel-body plan-period-body">
      <input type="hidden" name="period" value="${period.value}">
      <div class="chips plan-periods">${Object.entries(PLAN_PERIODS).map(([value, label]) =>
        `<button type="button" class="chip" data-action="plan-period-choice" data-value="${value}" aria-pressed="${period.value === value}">${label}</button>`).join('')}</div>
      <div class="filter-pair" data-custom-period ${period.value === 'custom' ? '' : 'hidden'}>
        <label>Desde<input type="date" name="start" value="${start.value}" required></label>
        <label>Hasta<input type="date" name="end" value="${end.value}" required></label>
      </div>
      <div class="plan-period-preview"><span class="muted small">Período seleccionado</span><strong data-period-preview></strong></div>
    </div>
    <footer class="panel-footer"><p class="form-error" role="alert"></p><div class="plan-period-footer">
      <button type="button" class="btn" data-action="plan-period-close">Cancelar</button>
      <button type="submit" class="btn primary">Seleccionar</button>
    </div></footer>
  </form>`;
  enhanceControls(sheet);
  updatePlanPeriodPreview($('form', sheet));
  openSheet(sheet);
}

function planPeriodRange(form) {
  const { period, start, end } = form.elements;
  if (period.value === 'custom') return { start: start.value, end: end.value };
  const editor = $('[data-form="plan"]');
  const ref = editor.elements.period.value === period.value ? editor.elements.start.value : today();
  return periodBounds(period.value, ref);
}

function updatePlanPeriodPreview(form) {
  const range = planPeriodRange(form);
  $('[data-period-preview]', form).textContent = range.start && range.end
    ? planRangeLabel(form.elements.period.value, range) : 'Selecciona las dos fechas';
}

function findPlan(id) {
  const plan = plansForToday().find((p) => p.id === id);
  if (!plan) throw new Error('No se encontró el plan');
  return plan;
}

function openPlanDetail(plan, range = plan.range, focusStep) {
  const goal = plan.kind === 'goal';
  const id = esc(plan.id);
  const history = !goal && plan.repeat;
  const contributions = goal ? [...plan.contributions].reverse() : [];
  const contributionRow = (entry) => `<details class="movement-disclosure"><summary><span>${esc(dayLabel(entry.date))}</span><strong class="num">${safeMoney(entry.amount, plan.currency)}</strong>${ico('chev')}</summary>
    <div class="tx-ticket-meta">${movementDateRows(entry)}</div></details>`;
  const periodButton = (step, label, disabled) => `<button type="button" class="btn ghost icon" data-action="plan-history"
    data-id="${id}" data-step="${step}" data-date="${step < 0 ? range.start : range.end}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${ico(step < 0 ? 'back' : 'next')}</button>`;
  $('#dialog').innerHTML = `<div class="sheet-head"><h2 id="dialog-title">${esc(goal ? plan.name : plan.category)}</h2>
    <button type="button" class="btn icon" data-action="close" aria-label="Cerrar" autofocus>${ico('close')}</button></div>
    <div class="plan-detail">
      <div class="row between"><p class="muted small">${goal ? 'Meta de ahorro' : `Límite de gasto · ${history ? 'Se renueva solo' : esc(planRangeLabel(plan.period, range))}`}</p>${planStatus(plan)}</div>
      ${history ? `<div class="plan-history">
        ${periodButton(-1, 'Período anterior', !plan.id.startsWith('legacy:') && range.start <= plan.start)}
        <strong aria-live="polite">${esc(planRangeLabel(plan.period, range))}</strong>
        ${periodButton(1, 'Período siguiente', range.end >= plan.range.end)}
      </div>` : ''}
      ${planProgress(history ? { ...plan, used: spendingInPlanRange(plan, range, today()) } : plan)}
      ${contributions.length ? `<div class="plan-contributions"><h3>Últimos aportes</h3>${contributions.slice(0, 6).map(contributionRow).join('')}
        ${contributions.length > 6 ? `<details><summary>Aportes anteriores</summary>${contributions.slice(6).map(contributionRow).join('')}</details>` : ''}</div>` : ''}
      <div class="row sheet-actions">
        ${goal ? `<button type="button" class="btn primary" data-action="plan-contribution" data-id="${id}">${ico('plus')} Agregar aporte</button>` : ''}
        <button type="button" class="btn" data-action="plan-editor" data-id="${id}">${ico('pencil')} Editar</button>
        <button type="button" class="btn ghost danger" data-action="plan-delete" data-id="${id}">${ico('trash')} Eliminar</button>
      </div>
    </div>`;
  showDialog('plan-detail', focusStep === undefined);
  if (focusStep !== undefined) {
    const target = $(`[data-action="plan-history"][data-step="${focusStep}"]:enabled`) || $('[data-action="plan-history"]:enabled');
    target?.focus({ preventScroll: true });
  }
}

function openRecurringDialog(rule) {
  const type = rule?.type || 'expense';
  openFormDialog(rule ? 'Editar recurrente' : 'Nueva transacción recurrente', 'recurring', `
      <div class="fields dialog-fields">
        <label>Tipo<select name="type" data-retype>${SEL}${opts([['expense', 'Gasto'], ['income', 'Ingreso']], type)}</select></label>
        <label class="full-field">Descripción<input name="description" value="${esc(rule?.description || '')}" required placeholder="Arriendo, Netflix, salario…"></label>
        <label>Monto<input name="amount" ${moneyField(rule?.amount)} required></label>
        <label>Moneda<select name="currency">${SEL}${opts(S.currencies, rule?.currency || base())}</select></label>
        <label>Cuenta<select name="accountId">${SEL}<option value="">Sin cuenta</option>${accountOpts(rule ? rule.accountId : S.settings.defaultAccountId)}</select></label>
        <label>Categoría<select name="category">${SEL}<option value="">Automática</option>${catOpts(type, rule?.category)}</select></label>
        <label>Frecuencia<select name="frequency">${SEL}${opts(Object.entries(FREQ), rule?.frequency || 'monthly')}</select></label>
        <label>Próxima fecha<input name="nextDate" type="date" value="${esc(rule?.nextDate || today())}" required></label>
      </div>
      <p class="muted small form-note">El movimiento se crea al marcar el pago o el ingreso desde el detalle.</p>`, rule ? 'Guardar cambios' : 'Agregar recurrente');
  if (rule) {
    const form = $('#dialog form');
    form.dataset.id = rule.id;
    form.dataset.nextDate = rule.nextDate;
  }
}

function viewLista() {
  const l = ui.list;
  const cur = base();
  const b = balances(l);
  const eps = ZERO_DECIMAL.has(cur) ? 0.5 : 0.005;
  const pays = settlements(b, cur);
  const real = l.expenses.filter((e) => !e.settlement);
  const who = (name) => avatar(name, Math.max(0, l.members.indexOf(name)));
  const isCloud = Boolean(S?.cloud || l.cloud);
  return `<div class="head">
    ${sharedCode ? '' : `<button class="btn icon circle-btn" data-action="list-back" aria-label="Volver a las listas">${ico('back')}</button>`}
    <div class="head-titles"><p class="head-sub">${T.plural(l.members.length, 'persona', 'personas')} · total ${money(sum(real, (e) => e.amount))}</p><h1>${esc(l.name)}</h1></div>
    <div class="head-actions"><button class="btn small" data-action="list-share">${ico('link')} ${isCloud ? 'Copiar enlace privado' : 'Copiar enlace'}</button>${sharedCode ? '' : `<button class="btn icon danger" data-action="list-del" aria-label="Eliminar la lista ${esc(l.name)}">${ico('trash')}</button>`}</div>
  </div>
  <div class="grid">
    ${isCloud && !sharedCode ? `<p class="inline-note">${ico('info')}<span>Este enlace privado requiere la sesión del propietario iniciada para abrirse.</span></p>` : ''}
    <div class="section-action"><button class="btn primary" data-action="list-expense-new">${ico('plus')} Agregar gasto compartido</button></div>
    <section class="card half">
      <h2>Saldos</h2>
      ${l.members.map((m) => `<div class="balance"><span class="row nowrap">${who(m)}<strong>${esc(m)}</strong></span><span class="num ${b[m] > eps ? 'pos' : b[m] < -eps ? 'neg' : 'muted'}">${b[m] > eps ? 'le deben ' + money(b[m]) : b[m] < -eps ? 'debe ' + money(-b[m]) : 'al día'}</span></div>`).join('')}
      <h2 style="margin:18px 0 4px">Cómo saldar</h2>
      ${pays.length ? pays.map((p) => `<div class="balance"><span><strong>${esc(p.from)}</strong> le paga a <strong>${esc(p.to)}</strong> <span class="num">${money(p.amount)}</span></span>
        <button class="btn small" data-action="list-settle" data-from="${esc(p.from)}" data-to="${esc(p.to)}" data-amount="${p.amount}">Marcar pagado</button></div>`).join('') : `<p class="inline-note good">${ico('success')}<span>Todo está saldado.</span></p>`}
      <div class="row form-note"><button class="btn" data-action="list-member-new">${ico('plus')} Agregar persona</button></div>
    </section>
    <section class="card half">
      <h2>Gastos de la lista</h2>
      ${l.expenses.length ? [...l.expenses].reverse().map((e) => `<div class="balance record-row">
        <details class="grow movement-disclosure"><summary><span class="cat" style="--cat:${e.settlement ? '#059669' : '#64748b'}" aria-hidden="true">${ico(e.settlement ? 'check' : 'receipt')}</span><span class="grow"><strong>${esc(e.description)}</strong>
          <span class="block small muted">${e.settlement ? `${esc(e.paidBy)} le pagó a ${esc(e.participants[0])}` : `Pagó ${esc(e.paidBy)} · entre ${e.participants.map(esc).join(', ')}`} · ${dayLabel(e.date)}</span></span>${ico('chev')}</summary>
          <div class="tx-ticket-meta">${movementDateRows(e)}</div></details>
        <span class="row record-actions"><span class="num">${money(e.amount)}</span><button class="btn icon danger" data-action="list-exp-del" data-id="${esc(e.id)}" aria-label="Eliminar">${ico('trash')}</button></span>
      </div>`).join('') : `<p class="empty">${T.empty.listExpenses}</p>`}
    </section>
  </div>`;
}

function openListExpenseDialog() {
  const list = ui.list;
  openFormDialog('Agregar gasto compartido', 'list-expense', `
    <div class="fields dialog-fields">
      <label class="full-field">Descripción<input name="description" required placeholder="Cena, hospedaje…"></label>
      <label>Monto (${esc(list.baseCurrency || base())})<input name="amount" ${moneyField()} required></label>
      <label>Pagó<select name="paidBy">${SEL}${opts(list.members)}</select></label>
      <label>Fecha<input name="date" type="date" value="${today()}"></label>
    </div>
    <fieldset class="participant-fields"><legend class="small muted">Se divide entre</legend>
      <div class="row">${list.members.map((m) => `<label class="check"><input type="checkbox" name="p" value="${esc(m)}" checked> ${esc(m)}</label>`).join('')}</div>
    </fieldset>`, 'Agregar gasto');
}

function openListDialog() {
  openFormDialog('Nueva lista', 'list-new', `
    <div class="fields dialog-fields">
      <label class="full-field">Nombre<input name="name" required placeholder="Viaje, apartamento, asado…"></label>
      <label class="full-field">Personas (separadas por coma)<input name="members" required placeholder="Yo, Ana, Luis"></label>
    </div>`, 'Crear lista');
}

function listRow(l) {
  return `<button class="tx" data-action="list-open" data-code="${esc(l.code)}">
    <span class="cat" style="--cat:#2563eb" aria-hidden="true">${ico('users')}</span>
    <span class="grow"><span class="title">${esc(l.name)}</span><span class="meta">${T.plural(l.members, 'persona', 'personas')}</span></span>
    <span class="amount num">${money(l.total)}</span></button>`;
}

function viewListas() {
  if (ui.list) return viewLista();
  return `${head('Listas compartidas', { back: 'go-more', extra: S.lists.length ? `<button class="btn primary small" data-action="list-new">${ico('plus')} Nueva lista</button>` : '' })}
  <div class="stack">
    ${S.lists.length ? `<section class="card"><div class="accounts-list">${S.lists.map(listRow).join('')}</div></section>`
      : `<div class="card">${emptyState(T.empty.lists, { icon: 'users', actionName: 'list-new' })}</div>`}
  </div>`;
}

const SUGGESTIONS = [
  '¿Cuánto debo pagar de mis tarjetas y cuándo?',
  '¿En qué gasté más este mes comparado con el anterior?',
  '¿Cómo voy con mis límites y metas?',
  '¿Me va a alcanzar la plata hasta fin de mes?',
];

function chatProposal(message) {
  const draft = message.draft;
  if (!draft) return '';
  const exactMoney = (amount, currency) => new Intl.NumberFormat('es-CO', {
    style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 20,
  }).format(amount);
  const titles = { expense: 'Gastos por registrar', budget: 'Límites mensuales', recurring: 'Pago recurrente',
    operations: draft.ops?.length === 1 ? 'Cambio por confirmar' : `${draft.ops?.length} cambios por confirmar` };
  // Los cambios que propone el asistente con herramientas ya vienen descritos por el servidor
  const details = draft.action === 'operations'
    ? draft.ops.map((op) => `<li><strong>${esc(op.title)}</strong><br>${esc(op.detail)}</li>`)
    : draft.action === 'budget'
    ? draft.budgets.map(row => `<li><strong>${esc(row.category)}</strong><br>${row.previous === null ? 'Sin límite' : exactMoney(row.previous, draft.baseCurrency)} → ${exactMoney(row.amount, draft.baseCurrency)} (${esc(draft.baseCurrency)})</li>`)
    : draft.items.map(row => `<li><strong>${esc(row.description)} · ${exactMoney(row.amount, row.currency)} (${esc(row.currency)})</strong><br>${esc(row.category)} · ${draft.action === 'recurring' ? esc(FREQ[row.frequency]) + ' · Desde ' : ''}${esc(row.date)}
      ${row.account ? `<br>${esc(row.account)}${row.installments ? ` · ${T.plural(row.installments, 'cuota', 'cuotas')}` : ''}` : ''}${draft.action === 'recurring' ? '<br>Registro manual desde Recurrentes.' : ''}</li>`);
  const status = { saved: 'Listo, lo guardamos.', discarded: 'Descartaste la propuesta. No se guardó nada.', expired: 'La propuesta venció. Pide una nueva si aún la necesitas.' }[message.draftStatus];
  const rows = draft.items || draft.ops || [];
  const cards = creditAccounts();
  let needsCard = false;
  rows.forEach((row, index) => {
    if (row.kind === 'choice' && !status) {
      const selected = message.cardChoices?.[index];
      if (!selected) needsCard = true;
      const options = row.options.map((opt) => `<button type="button" class="btn small" data-action="chat-card" data-id="${esc(draft.id)}" data-index="${index}" data-card="${esc(opt.id)}" aria-pressed="${opt.id === selected}">${esc(opt.label)}</button>`);
      details[index] = `<li><strong>${esc(row.detail)}</strong><fieldset><legend>${esc(row.title)}</legend>${options.join('')}</fieldset>${row.editAmount ? `<label>Nuevo monto<input data-edit-amount data-id="${esc(draft.id)}" data-index="${index}" ${moneyField(message.amounts?.[index] ?? (row.raw.monto || ''))}></label>` : ''}</li>`;
      return;
    }
    if (!row.chooseCard) return;
    const selected = cards.find((card) => card.id === message.cardChoices?.[index]);
    if (!selected) needsCard = true;
    const currency = row.useCardCurrency ? selected?.currency : row.currency;
    const amount = currency ? exactMoney(row.amount, currency) + ' (' + esc(currency) + ')' : Number(row.amount).toLocaleString('es-CO');
    const options = cards.map((card) => `<button type="button" class="btn small" data-action="chat-card" data-id="${esc(draft.id)}" data-index="${index}" data-card="${esc(card.id)}"
      aria-pressed="${card.id === selected?.id}" ${message.draftBusy ? 'disabled' : ''}>${card.id === selected?.id ? ico('check') : ''}${esc(card.name)}${card.last4 ? ' · •••• ' + esc(card.last4) : ''} · ${esc(card.currency)}</button>`).join('');
    details[index] = `<li><strong>${esc(row.description)} · ${amount}</strong><br>${esc(row.date)} · ${T.plural(row.installments, 'cuota', 'cuotas')}
      ${status ? '' : `<fieldset><legend>¿Qué tarjeta usaste?</legend>${options || 'Agrega una tarjeta de crédito para continuar.'}</fieldset>`}</li>`;
  });
  return `<div class="chat-proposal">
    <strong>${titles[draft.action]}</strong>
    <ul>${details.join('')}</ul>
    ${status ? `<p class="inline-note ${message.draftStatus === 'saved' ? 'good' : ''}">${ico(message.draftStatus === 'saved' ? 'success' : 'info')}<span>${status}</span></p>` : `<div class="row">
      <button type="button" class="btn primary small" data-action="chat-decision" data-id="${esc(draft.id)}" data-decision="confirm" ${message.draftBusy || needsCard ? 'disabled' : ''}>${message.draftBusy ? 'Guardando…' : 'Confirmar y guardar'}</button>
      <button type="button" class="btn ghost small" data-action="chat-decision" data-id="${esc(draft.id)}" data-decision="discard" ${message.draftBusy ? 'disabled' : ''}>Descartar</button>
    </div>`}
    ${message.draftError ? `<p class="field-error" role="alert">${ico('error')}<span>${esc(message.draftError)}</span></p>` : ''}
  </div>`;
}

/** Formato mínimo y seguro para las respuestas: se escapa todo y solo se permiten negritas y viñetas. */
function chatText(text) {
  return esc(text)
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/^(\s*)[-*•]\s+/gm, '$1• ');
}

/** Contenido de un mensaje: mientras llega, muestra el avance de las consultas y el texto parcial. */
function chatMessageBody(m) {
  if (m.role === 'user') return esc(m.text);
  if (m.pending && !m.text) {
    return `<span class="typing" aria-hidden="true"><i></i><i></i><i></i></span>${m.status ? `<span class="chat-status" role="status">${esc(m.status)}</span>` : ''}`;
  }
  return `${chatText(m.text)}${m.pending ? '<span class="chat-caret" aria-hidden="true"></span>' : ''}${chatProposal(m)}`
    + (m.suggestions || []).map((name) => `<button class="btn small" data-action="ask" data-q="${esc(name)}">${esc(name)}</button>`).join('')
    + `${m.memoryNotes?.length ? `<div class="chat-memory-notes">${m.memoryNotes.map((n) => `<span>${ico('book')}${esc(n)}</span>`).join('')}</div>` : ''}`
    + `${m.warning ? `<div class="chat-warning">${ico('info')}<span>${esc(m.warning)} La respuesta es del modo local.</span></div>` : ''}`;
}

function chatFeedHtml(id = 'chat') {
  const hasChat = ui.chat.length > 0;
  if (!ui.chatLoaded) {
    return '<div class="chat-welcome"><span class="typing" role="status" aria-label="Cargando la conversación"><i></i><i></i><i></i></span></div>';
  }
  if (hasChat) {
    return `<div class="chat" id="${id}" role="log" aria-label="Conversación con el asistente" aria-live="polite">
      ${ui.chat.map((m) => `<div class="msg ${m.role} ${m.failed ? 'failed' : ''}">${chatMessageBody(m)}</div>`).join('')}
    </div>`;
  }
  return `<div class="chat-welcome">
    <div class="chat-hero-ico" aria-hidden="true">${ico('bot')}</div>
    <h2 class="chat-hero-title">Hola, soy Bolsillo.</h2>
    <p class="chat-hero-sub">Pregúntame lo que quieras sobre tu dinero: gastos, tarjetas, metas o si te alcanza para algo. También puedo registrar, pagar o corregir movimientos: tú confirmas antes de guardar.</p>
    <div class="chat-suggestions">
      ${SUGGESTIONS.map((s) => `<button type="button" class="chat-sug" data-action="ask" data-q="${esc(s)}" ${ui.asking ? 'disabled' : ''}>${esc(s)}</button>`).join('')}
    </div>
  </div>`;
}

function viewAsistente() {
  const hasChat = ui.chat.length > 0;
  return `<div class="chat-screen">
    <header class="detail-head chat-head">
      <div class="detail-head-l">
        <button type="button" class="btn circle-btn" data-action="chat-back" aria-label="Volver">${ico('back')}</button>
        <h1>${hasChat ? 'Asistente' : 'Nueva conversación'}</h1>
      </div>
      <div class="row">
        <button type="button" class="btn small ghost" data-action="chat-memory" aria-haspopup="dialog">${ico('book')} Memoria</button>
        ${hasChat ? `<button type="button" class="btn small" data-action="chat-clear" ${ui.asking ? 'disabled' : ''}>Nueva</button>` : ''}
      </div>
    </header>
    ${chatFeedHtml('chat')}
    <form class="chat-pill" data-form="ask">
      <input name="question" placeholder="Pregunta sobre tu dinero…" aria-label="Pregunta" autocomplete="off" maxlength="1000" required>
      <button type="submit" class="chat-send" ${ui.asking ? 'disabled' : ''} aria-label="Enviar">${ico('send')}</button>
    </form>
  </div>`;
}

function renderAssistantDrawer() {
  const drawer = $('#assistant-drawer');
  if (!drawer || !drawer.open) return;
  const input = $('[data-form="ask"] input', drawer);
  const draft = input?.value || '';
  const focused = document.activeElement === input;
  const hasChat = ui.chat.length > 0;
  drawer.innerHTML = `<section class="assistant-drawer-panel">
    <header class="sheet-head">
      <div class="row"><span class="cat sm" style="--cat:#2563eb" aria-hidden="true">${ico('bot')}</span><h2 id="assistant-drawer-title">Asistente Bolsillo</h2></div>
      <div class="row">
        <button type="button" class="btn small ghost" data-action="chat-memory" aria-haspopup="dialog">${ico('book')} Memoria</button>
        ${hasChat ? `<button type="button" class="btn small ghost" data-action="chat-clear" ${ui.asking ? 'disabled' : ''}>Nueva</button>` : ''}
        <button type="button" class="btn icon" data-action="assistant-close" aria-label="Cerrar asistente">${ico('close')}</button>
      </div>
    </header>
    ${chatFeedHtml('drawer-chat')}
    <form class="chat-pill" data-form="ask">
      <input name="question" placeholder="Pregunta sobre esta pantalla o tu dinero…" aria-label="Pregunta al asistente" autocomplete="off" maxlength="1000" required>
      <button type="submit" class="chat-send" ${ui.asking ? 'disabled' : ''} aria-label="Enviar">${ico('send')}</button>
    </form>
  </section>`;
  const nextInput = $('[data-form="ask"] input', drawer);
  if (nextInput) {
    nextInput.value = draft;
    if (focused) nextInput.focus({ preventScroll: true });
  }
  const chat = $('#drawer-chat', drawer);
  if (chat) chat.scrollTop = chat.scrollHeight;
}

function openAssistantDrawer() {
  if (ui.view === 'asistente') {
    $('[data-form="ask"] input')?.focus();
    return;
  }
  const drawer = $('#assistant-drawer');
  if (!drawer) {
    actions.go({ dataset: { view: 'asistente' } });
    return;
  }
  if (!ui.chatLoaded) void loadChat();
  if (!drawer.open) openSheet(drawer);
  renderAssistantDrawer();
  $('[data-form="ask"] input', drawer)?.focus({ preventScroll: true });
}

function viewAjustes() {
  loadedToken = '';
  const s = S.settings;
  const origin = location.origin;
  const W = [['resumen', 'Disponible, ingresos y gastos'], ['recientes', 'Movimientos recientes'], ['presupuestos', 'Límites de gasto'], ['categorias', 'Gastos por categoría'], ['tendencia', 'Últimos seis meses'], ['recurrentes', 'Próximos cobros'], ['cuentas', 'Mis cuentas']];
  const section = (id, icon, title, body, cls = 'half') => `<section class="card settings-card ${cls}" id="${id}" tabindex="-1" aria-labelledby="${id}-title">
    <h2 id="${id}-title"><span class="cat sm" style="--cat:#2563eb" aria-hidden="true">${ico(icon)}</span>${title}</h2>${body}</section>`;
  const exp = S.customCategories?.expense || [];
  const inc = S.customCategories?.income || [];
  return `${head('Ajustes', { back: 'go-more' })}
  <div class="grid settings-grid">
    ${section('ajustes-perfil', 'user', 'Perfil y apariencia', `
      <form class="inline-form" data-form="profile">
        <label>Cómo te saludamos<input name="userName" maxlength="40" placeholder="Tu nombre (opcional)" value="${esc(s.userName || '')}" autocomplete="given-name"></label>
        <button type="submit" class="btn small">Guardar</button>
      </form>
      <p class="small muted">Sin nombre, Inicio solo dice «Buenos días».</p>
      <h3>Tema</h3>
      <div class="seg wide" role="group" aria-label="Tema">${[['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([v, l]) => `<button data-action="theme" data-theme="${v}" aria-pressed="${s.theme === v}">${l}</button>`).join('')}</div>
      <h3>Secciones de Inicio y Resumen</h3>
      <div class="switch-list">${W.map(([k, l]) => `<label class="switch"><span>${l}</span><input type="checkbox" role="switch" data-widget="${k}" ${s.widgets.includes(k) ? 'checked' : ''}></label>`).join('')}</div>`)}
    ${section('ajustes-cuentas', 'wallet', 'Cuentas y tarjetas', `
      <div class="row section-buttons">
        <button class="btn small" data-action="acc-new">${ico('plus')} Cuenta</button>
        <button class="btn small" data-action="credit-new">${ico('card')} Tarjeta de crédito</button>
      </div>
      <div class="accounts-list">${(S.accounts || []).map(accountRow).join('')}</div>
      <label>Cuenta predeterminada<select data-setting="defaultAccountId">${SEL}${opts(cashAccounts().map((a) => [a.id, a.name]), s.defaultAccountId)}</select></label>
      <p class="small muted">Se usa cuando un movimiento no dice de qué cuenta sale.</p>`)}
    ${section('ajustes-categorias', 'tag', 'Categorías', `
      <button type="button" class="btn ghost create-category" data-action="category-new">${ico('plus')} Nueva categoría</button>
      ${!exp.length && !inc.length ? '<p class="small muted">Aún no has creado categorías propias. Las de Bolsillo siempre están disponibles.</p>'
        : `<div class="chips">${[
          ...exp.map((c) => `<button type="button" class="chip removable" data-action="cat-del" data-type="expense" data-name="${esc(c)}" aria-label="Eliminar la categoría de gasto ${esc(c)}">${catIcon(c, 'sm')} ${esc(c)} <small>Gasto</small>${ico('close')}</button>`),
          ...inc.map((c) => `<button type="button" class="chip removable" data-action="cat-del" data-type="income" data-name="${esc(c)}" aria-label="Eliminar la categoría de ingreso ${esc(c)}">${catIcon(c, 'sm', 'income')} ${esc(c)} <small>Ingreso</small>${ico('close')}</button>`),
        ].join('')}</div>`}`)}
    ${section('ajustes-moneda', 'coins', 'Moneda y conversor', `
      <label>Moneda principal<select data-setting="baseCurrency">${SEL}${opts(S.currencies, s.baseCurrency)}</select></label>
      <p class="small muted">Los movimientos en otra moneda se convierten solos. ${S.rates?.live ? `Tasas actualizadas el ${new Date(S.rates.fetchedAt).toLocaleDateString('es')}.` : 'Ahora usamos tasas de referencia, porque no hay conexión con el servicio de tasas.'}</p>
      <h3>Conversor</h3>
      <form class="convert-form" data-form="convert"><input name="amount" ${moneyField(100)} aria-label="Monto" required><select name="from" aria-label="Moneda de origen">${SEL}${opts(S.currencies, s.baseCurrency === 'USD' ? 'EUR' : 'USD')}</select><button type="submit" class="btn">Convertir</button></form>
      <p id="convert-out" class="num convert-out" role="status"></p>`)}
    ${section('ajustes-ia', 'spark', 'Inteligencia artificial', `
      <p>${S.ai ? `${esc(S.aiProvider || 'El proveedor')} recibe el texto que analizas y los datos de tus movimientos cuando consultas al Asistente.` : 'Bolsillo usa su analizador local: tus textos no salen de este servidor. Para usar OpenAI o Gemini, configura el proveedor y su clave en <code>.env</code> y reinicia el servidor.'}</p>`)}
    ${section('ajustes-auto', 'phone', 'Automatizaciones', `
      ${S.notificationReviews?.length ? `<h3>Avisos pendientes de tarjeta</h3>
        ${S.notificationReviews.map(({ id, item }) => `<form class="stack ingest-item" data-form="notification-review" data-id="${esc(id)}">
          <strong>${esc(item.description)} · ${safeMoney(item.amount, item.currency)}</strong>
          <span class="small muted">${esc(niceDate(item.date))} · ${item.creditAction === 'payment' ? 'Abono' : 'Compra'}${item.cardLast4 ? ' · Tarjeta terminada en ' + esc(item.cardLast4) : ''}</span>
          <label>Tarjeta del movimiento<select name="cardId" required>${SEL}<option value="">Elige la tarjeta</option>${opts(creditAccounts().map((a) => [a.id, a.name + (a.last4 ? ' · ' + a.last4 : '')]))}</select></label>
          <div class="row"><button class="btn primary" type="submit">Registrar</button>
            <button class="btn ghost" type="button" data-action="notification-dismiss" data-id="${esc(id)}">Descartar</button></div>
        </form>`).join('')}` : ''}
      <p class="muted small">WhatsApp, las notificaciones bancarias de Android y los Atajos de Apple pueden enviar texto a Bolsillo. El paso a paso completo está en el archivo README.md.</p>
      <div class="fields">
        <label>Dirección de entrada<input readonly value="${esc(origin)}/api/ingest" data-select-on-focus></label>
        <label>Token secreto<span class="row nowrap token-row"><input readonly id="token" type="password" value="${MASKED_TOKEN}"><button type="button" class="btn small" data-action="token-show" aria-pressed="false">${ico('eye')} Ver</button><button type="button" class="btn small" data-action="token-copy">${ico('copy')} Copiar</button></span></label>
      </div>
      <h3>Bolsillo para Android</h3>
      <p>Instala Bolsillo en tu celular para registrar pagos desde las notificaciones de tus bancos.</p>
      <div class="row section-buttons">
        <a class="btn small primary" href="/descargas/Bolsillo.apk" download="Bolsillo.apk">Descargar para Android</a>
        ${/Android/i.test(navigator.userAgent) ? '<a class="btn small" href="intent://lector#Intent;scheme=bolsillo;package=com.bolsillo.listener;end">Configurar lector instalado</a>' : ''}
      </div>
      <details><summary>Configurar notificaciones en Android</summary><ol>
        <li>Abre la descarga en Chrome y elige Instalar o Actualizar. En Bolsillo, abre el menú de tres puntos y toca «Lector de notificaciones».</li>
        <li>En la primera instalación, guarda la dirección de entrada y el token de esta pantalla. Activa el acceso a las notificaciones y elige las apps de las que quieres registrar movimientos.</li>
        <li><strong>Alternativa con MacroDroid / Tasker:</strong> crea una regla con disparador «Notificación recibida» de tu banco y acción «HTTP POST» a la dirección de entrada con cabecera <code>Authorization: Bearer TU_TOKEN</code>.</li>
        <li>Cuerpo JSON: <code>{"source":"notificacion","title":"[título]","text":"[texto de la notificación]"}</code>.</li>
      </ol></details>
      <details><summary>Apple Shortcuts (Atajos)</summary><ol>
        <li>Crea un atajo con «Solicitar entrada» o «Dictar texto».</li>
        <li>Agrega «Obtener contenido de URL»: método POST a la dirección de entrada, cabecera <code>Authorization: Bearer TU_TOKEN</code>.</li>
        <li>Cuerpo JSON: <code>{"source":"atajo","text":"[texto]"}</code>. Muestra el campo <code>message</code> de la respuesta.</li>
        <li>Opcional: lánzalo con Siri («Oye Siri, registrar gasto») o al usar Apple Pay con una automatización.</li>
      </ol></details>
      <details><summary>WhatsApp ${S.whatsapp ? statusChip('Configurado', 'good', 'success') : ''}</summary><ol>
        <li>Crea una app en Meta for Developers con el producto WhatsApp (Cloud API).</li>
        <li>Webhook: <code>${esc(origin)}/webhook/whatsapp</code> (debe ser una URL pública HTTPS) y como token de verificación usa tu token secreto.</li>
        <li>Define <code>WHATSAPP_TOKEN</code>, <code>WHATSAPP_PHONE_ID</code>, <code>WHATSAPP_APP_SECRET</code> y <code>WHATSAPP_ALLOWED_NUMBERS</code> en <code>.env</code>.</li>
        <li>Escribe «almuerzo 20 mil y taxi 12 mil» para registrar, o «? cuánto gasté este mes» para consultar.</li>
      </ol></details>
      <div class="ingest-tester">
        <h3>Probar lector de notificaciones</h3>
        <p class="small muted">Simula una notificación de tu banco sin guardar ningún movimiento real.</p>
        <div class="chips ingest-samples">
          <button type="button" class="capture-hint" data-action="ingest-sample" data-package="com.nequi.mobileapp" data-title="Nequi" data-text="Pagaste $24.500 en Farmatodo. Tu saldo disponible es $180.000.">Ejemplo Nequi</button>
          <button type="button" class="capture-hint" data-action="ingest-sample" data-package="com.bancolombia.aplicacionmovil" data-title="Bancolombia" data-text="Bancolombia: Compraste $48.900 en D1 con tu T.Cred *1234 a 1 cuota.">Ejemplo Bancolombia</button>
          <button type="button" class="capture-hint" data-action="ingest-sample" data-package="com.bancolombia.aplicacionmovil" data-title="Bancolombia" data-text="Tu clave dinámica para validar la operación es 492817. No la compartas.">Ejemplo código OTP</button>
        </div>
        <form class="stack" data-form="ingest-test" id="ingest-test-form">
          <div class="fields">
            <label>Título de la notificación<input name="title" placeholder="Ej. Nequi, Bancolombia, Daviplata" maxlength="80"></label>
            <label>App que la publica
              <select name="packageName">
                <option value="">Sin app (Atajos o SMS)</option>
                ${(S.bankApps || []).map((app) => `<option value="${esc(app.packageName)}">${esc(app.bank)} · ${esc(app.packageName)}</option>`).join('')}
              </select>
            </label>
            <label class="full-field">Texto de la notificación<textarea name="text" rows="2" placeholder="Pega aquí el texto del SMS o notificación bancaria…" required></textarea></label>
          </div>
          <p class="form-error" role="alert"></p>
          <div class="row between">
            <button type="submit" class="btn small primary">${ico('spark')} Probar detección</button>
          </div>
        </form>
        <div id="ingest-test-out" class="ingest-result" role="status" hidden></div>
      </div>
      <div class="row section-buttons"><button class="btn small" data-action="token-regen">${ico('refresh')} Generar token nuevo</button></div>`, '')}
    ${section('ajustes-datos', 'database', 'Datos y respaldo', `
      ${S.storage?.nearLimit === true ? `<p class="inline-alert warn" role="status">${ico('warning')}<span>El almacenamiento en la nube está cerca de su límite${Number.isFinite(S.storage.ratio) ? ` (${Math.round(S.storage.ratio * 100)} %)` : ''}. Descarga un respaldo y elimina datos antiguos si lo necesitas.</span></p>` : ''}
      <div class="data-actions">
        <a class="btn" href="/api/backup.json" download>${ico('download')} Descargar respaldo completo</a>
        <a class="btn" href="/api/export.csv" download>${ico('file')} Exportar CSV</a>
        <button class="btn" data-action="import">${ico('upload')} Importar CSV</button>
        <button class="btn" data-action="demo">${ico('spark')} Cargar datos de ejemplo</button>
      </div>
      <div class="danger-zone"><div><strong>Borrar todos los datos</strong><p class="small muted">Elimina movimientos, cuentas, planes y listas. No se puede deshacer.</p></div>
        <button class="btn danger" data-action="reset">${ico('trash')} Borrar todo</button></div>
      ${S.cloud ? `<button class="btn ghost" data-action="logout">${ico('logout')} Cerrar sesión</button>` : ''}`, '')}
  </div>`;
}

const VIEWS = { inicio: viewInicio, movimientos: viewMovimientos, resumen: viewResumen, plan: viewPlan, mas: viewMas, listas: viewListas, asistente: viewAsistente, ajustes: viewAjustes };

const navTarget = () => (MORE_VIEWS.has(ui.view) ? 'mas' : ui.view);

function navHtml() {
  const current = navTarget();
  const item = ([v, icon, label]) => {
    const active = current === v;
    return `<button data-action="go" data-view="${v}" ${active ? 'aria-current="page"' : ''}><span class="ico">${ico(icon)}</span><span class="nav-lbl">${label}</span></button>`;
  };
  const quick = `<div class="nav-quick">
    <button type="button" class="nav-cta" data-action="capture-smart" title="Registrar movimiento (Ctrl+K)">
      <span class="row nowrap"><span class="ico">${ico('plus')}</span><span class="nav-lbl">Registrar</span></span>
      <kbd class="kbd-hint">Ctrl K</kbd>
    </button>
    <button type="button" class="nav-ai" data-action="assistant-open">
      <span class="ico">${ico('bot')}</span><span class="nav-lbl">Asistente IA</span>
    </button>
  </div>`;
  return `${brandHtml()}<span class="nav-pill" aria-hidden="true"></span>${NAV.map(item).join('')}${quick}`;
}

function syncNavPill() {
  const pill = $('#nav .nav-pill');
  if (!pill) return;
  const idx = NAV.findIndex(([v]) => v === navTarget());
  if (idx < 0) { pill.style.opacity = '0'; return; }
  pill.style.opacity = '1';
  const prev = ui.prevNavIdx;
  if (prev >= 0 && prev !== idx) {
    pill.style.transition = 'none';
    pill.style.transform = `translateX(${prev * 100}%)`;
    pill.getBoundingClientRect();
    pill.style.transition = '';
  }
  pill.style.transform = `translateX(${idx * 100}%)`;
  ui.prevNavIdx = idx;
}

let renderedView;

/** Después de pintar: cifras animadas, gráfico, búsqueda de «Más» y llegada escalonada al cambiar de pantalla. */
function afterRender(main, changed) {
  hydrateFlows(main);
  if ($('#trend-chart')) {
    renderTrendChart({
      canvas: $('#trend-chart'),
      data: trendData(),
      monthLabel,
      money,
      compact,
      reducedMotion: reducedMotion.matches,
      emptyHtml: `<p class="empty">${T.empty.chart}</p>`,
    });
  }
  if ($('#category-donut')) {
    renderCategoryDonut({
      canvas: $('#category-donut'),
      categoryLook,
      donutAmount,
      reducedMotion: reducedMotion.matches,
    });
  }
  if ($('#more-list')) {
    moreNodes = null;
    autoAnimate($('#more-list'), { duration: reducedMotion.matches ? 0 : 200 });
  }
  if (!changed) return;
  motion(main, { opacity: [0, 1], y: [12, 0] }, { duration: 0.26, ease: [0.2, 0.8, 0.2, 1] });
  const items = [...main.querySelectorAll('.grid > *, .plan-cards > *, .group > .tx, .more-item, .settings-card')].slice(0, 14);
  motion(items, { opacity: [0, 1], y: [12, 0] }, { delay: stagger(0.04), duration: 0.22, ease: [0.2, 0.8, 0.2, 1] });
  main.querySelectorAll('.usage > span, .hbar .fill').forEach((bar) => bar.classList.add('grow-in'));
}

let syncingUrl = false;
function syncUrlState(replace = false) {
  if (sharedCode || syncingUrl) return;
  const p = new URLSearchParams();
  if (ui.creditCardId) {
    p.set('vista', 'tarjeta');
    p.set('id', ui.creditCardId);
    if (ui.creditTab && ui.creditTab !== 'corte') p.set('tab', ui.creditTab);
  } else if (ui.txDetailId) {
    p.set('vista', ui.view);
    p.set('tx', ui.txDetailId);
  } else if (ui.trDetailId) {
    p.set('vista', ui.view);
    p.set('tr', ui.trDetailId);
  } else if (ui.view === 'plan' && ui.recurringDetailId) {
    p.set('vista', 'plan');
    p.set('tab', 'recurrentes');
    p.set('rec', ui.recurringDetailId);
  } else {
    if (ui.view && ui.view !== 'inicio') p.set('vista', ui.view);
    if (ui.view === 'plan' && ui.planTab && ui.planTab !== 'active') p.set('tab', ui.planTab);
    if (ui.view === 'listas' && ui.list?.code) p.set('codigo', ui.list.code);
    if (ui.view === 'resumen') {
      if (ui.summaryMonth) p.set('mes', ui.summaryMonth);
      if (ui.summaryMode && ui.summaryMode !== 'month') p.set('alcance', ui.summaryMode);
    }
    if (ui.view === 'movimientos') {
      const f = ui.filters;
      if (f.type) p.set('tipo', f.type);
      if (f.category) p.set('cat', f.category);
      if (f.month) p.set('mes', f.month);
      if (f.accountId) p.set('cuenta', f.accountId);
      if (f.tag) p.set('tag', f.tag);
      if (f.q) p.set('q', f.q);
    }
  }
  const qs = p.toString();
  const nextUrl = `${location.pathname}${qs ? '?' + qs : ''}`;
  if (nextUrl === `${location.pathname}${location.search}`) return;
  try {
    history[replace ? 'replaceState' : 'pushState']({ view: ui.view }, '', nextUrl);
  } catch { /* entorno sin History API */ }
}

function applyUrlState() {
  if (sharedCode) return;
  const p = new URLSearchParams(location.search);
  const vista = p.get('vista');
  ui.creditCardId = null;
  ui.txDetailId = null;
  ui.trDetailId = null;
  ui.recurringDetailId = null;
  if (vista === 'tarjeta' && p.get('id')) {
    ui.creditCardId = p.get('id');
    ui.creditTab = ['corte', 'cuotas', 'historial'].includes(p.get('tab')) ? p.get('tab') : 'corte';
    return;
  }
  if (vista && Object.hasOwn(VIEWS, vista)) ui.view = vista;
  else ui.view = 'inicio';
  if (p.get('tx')) ui.txDetailId = p.get('tx');
  if (p.get('tr')) ui.trDetailId = p.get('tr');
  if (ui.view === 'plan') {
    const tab = p.get('tab');
    if (['active', 'complete', 'recurrentes'].includes(tab)) ui.planTab = tab;
    if (p.get('rec')) ui.recurringDetailId = p.get('rec');
  }
  if (ui.view === 'resumen') {
    if (/^\d{4}-\d{2}$/.test(p.get('mes') || '')) ui.summaryMonth = p.get('mes');
    if (['month', '3m', 'year'].includes(p.get('alcance'))) ui.summaryMode = p.get('alcance');
  }
  if (ui.view === 'movimientos') {
    ui.filters = {
      ...emptyFilters(),
      type: p.get('tipo') || '',
      category: p.get('cat') || '',
      month: p.get('mes') || '',
      accountId: p.get('cuenta') || '',
      tag: p.get('tag') || '',
      q: p.get('q') || '',
    };
  }
}

function render() {
  releaseCharts();
  document.body.classList.toggle('shared', !!sharedCode);
  document.body.classList.remove('logged-out');
  if (sharedCode) {
    $('#main').innerHTML = ui.list ? viewLista() : `<div class="card">${emptyState({ title: 'No encontramos esa lista', body: 'Revisa el enlace o pide uno nuevo a quien la compartió.' }, { icon: 'users' })}</div>`;
    enhanceControls($('#main'));
    return;
  }
  const detailCard = ui.creditCardId ? creditAccounts().find((c) => c.id === ui.creditCardId) : null;
  if (ui.creditCardId && !detailCard) ui.creditCardId = null;
  const detailTx = !detailCard && ui.txDetailId ? S.transactions.find((t) => t.id === ui.txDetailId) : null;
  if (ui.txDetailId && !detailTx) ui.txDetailId = null;
  const detailTr = !detailCard && !detailTx && ui.trDetailId ? (S.transfers || []).find((t) => t.id === ui.trDetailId) : null;
  if (ui.trDetailId && !detailTr) ui.trDetailId = null;
  const recurringDetail = !detailCard && ui.view === 'plan' && S.recurring.some((r) => r.id === ui.recurringDetailId);
  const isSubview = !!(detailCard || detailTx || detailTr || recurringDetail || ui.view === 'asistente');
  document.body.classList.toggle('subview', isSubview);
  // El botón flotante está disponible en Inicio, Movimientos, Resumen y Plan.
  const register = $('#register-fab');
  const planFab = ui.view === 'plan';
  const recurringFab = planFab && ui.planTab === 'recurrentes';
  const label = recurringFab ? 'Agregar recurrente' : planFab ? 'Crear plan' : 'Registrar movimiento';
  register.hidden = isSubview || !['inicio', 'movimientos', 'resumen', 'plan'].includes(ui.view);
  register.dataset.action = recurringFab ? 'rec-new' : planFab ? 'plan-create' : 'capture';
  register.setAttribute('aria-label', label);
  register.title = label;
  register.setAttribute('aria-haspopup', 'dialog');
  register.lastElementChild.textContent = planFab ? label : 'Registrar';
  $('#nav').innerHTML = navHtml();
  syncNavPill();
  const main = $('#main');
  main.innerHTML = detailCard
    ? viewTarjeta(detailCard)
    : detailTx
      ? viewTxDetail(detailTx)
      : detailTr
        ? viewTransferDetail(detailTr)
        : (VIEWS[ui.view] || viewInicio)();
  enhanceControls(main);
  const nextView = detailCard
    ? `card:${detailCard.id}:${ui.creditTab}`
    : detailTx
      ? `tx:${detailTx.id}`
      : detailTr
        ? `tr:${detailTr.id}`
        : recurringDetail
          ? `rec:${ui.recurringDetailId}`
          : ui.view === 'listas' && ui.list
            ? `lista:${ui.list.code}`
            : `${ui.view}:${ui.view === 'plan' ? ui.planTab : ''}`;
  const changed = Boolean(renderedView) && nextView !== renderedView;
  renderedView = nextView;
  afterRender(main, changed);
  syncUrlState();
  renderAssistantDrawer();
  if (ui.scrollTo) {
    const target = document.getElementById(ui.scrollTo);
    ui.scrollTo = null;
    if (target) {
      target.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
      target.focus({ preventScroll: true });
    }
  }
  if (ui.view === 'asistente' && !ui.chatLoaded) void loadChat();
  const chat = $('#chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
}

/** Abre una hoja con un resorte; si ya está abierta, solo anima el contenido nuevo. */
function openSheet(sheet) {
  if (!sheet.open) {
    sheet.showModal();
    riseSheet(sheet);
  }
}

function showDialog(view = '', animate = true) {
  const d = $('#dialog');
  d.dataset.view = view;
  d.setAttribute('aria-labelledby', 'dialog-title');
  d.scrollTop = 0;
  enhanceControls(d);
  if (!d.open) openSheet(d);
  else if (animate) motion([...d.children], { opacity: [0, 1], y: [12, 0] }, { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] });
  hydrateFlows(d);
  ($('[autofocus]', d) || $('.register-subhead button, .tx-form-head button, [data-action="capture"]', d))?.focus({ preventScroll: true });
}

function updatePlanSave(form) {
  const fields = form.elements;
  const complete = fields.kind.value === 'limit' ? fields.category.value : fields.name.value.trim();
  const button = $('button[type="submit"]', form);
  const amount = fields.amount.value !== '' && fields.amount.validity.valid;
  button.disabled = Boolean(form.dataset.saving) || !complete || !amount;
  // El botón dice qué falta en vez de quedar gris sin explicación
  button.textContent = amount && complete ? 'Guardar' : !amount ? T.saveNeedsAmount
    : fields.kind.value === 'limit' ? 'Elige la categoría para guardar' : 'Escribe el nombre para guardar';
}

async function saveSheetForm(form, save, after) {
  if (form.dataset.saving) return;
  const btn = form.querySelector('button[type="submit"], button:not([type])');
  const error = $('.form-error', form);
  form.dataset.saving = 'true';
  if (btn) btn.disabled = true;
  if (error) error.textContent = '';
  try {
    const result = await save();
    await after(result, form.isConnected && $('#dialog').open);
  } catch (e) {
    if (form.isConnected && $('#dialog').open && e?.status !== 401 && error) {
      error.textContent = userMessage(e);
      error.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    } else throw e;
  } finally {
    delete form.dataset.saving;
    if (form.dataset.form === 'plan') updatePlanSave(form);
    else if (btn) btn.disabled = false;
  }
}

// Conserva los valores y eventos del formulario, con un botón y una hoja accesibles encima.
function selectLabel(select) {
  return select.getAttribute('aria-label')
    || [...(select.labels?.[0]?.childNodes || [])].filter((node) => node.nodeType === 3).map((node) => node.textContent).join('').trim()
    || ({ from: 'Moneda', currency: 'Moneda', category: 'Categoría', accountId: 'Cuenta' })[select.name || select.dataset.f]
    || 'Seleccionar opción';
}

function optionIcon(option) {
  if (option.dataset.categoryType) return catIcon(option.value, 'sm', option.dataset.categoryType);
  const account = accountById(option.value);
  return account ? accountIcon(account.type) : '';
}

function updateSelectButton(select) {
  const btn = select.nextElementSibling;
  if (!btn?.matches('.select-trigger')) return;
  const option = select.selectedOptions[0];
  const label = selectLabel(select);
  const category = (select.name || select.dataset.f) === 'category';
  const shown = option?.label || (category ? 'Seleccionar categoría' : 'Seleccionar');
  const symbol = select.closest('.tx-form-main') && /^[A-Z]{3}$/.test(select.value)
    ? new Intl.NumberFormat('es-CO', { style: 'currency', currency: select.value, currencyDisplay: 'narrowSymbol' })
        .formatToParts(0).find((item) => item.type === 'currency')?.value : '';
  btn.innerHTML = `${option && optionIcon(option) || (category ? ico('tag') : '')}<span>${symbol ? `<b>${esc(symbol)}</b>` : esc(shown)}</span>${ico('chev')}`;
  btn.disabled = select.disabled;
  btn.setAttribute('aria-label', `${label}: ${option?.label || shown}`);
}

function updateDateButton(input) {
  const btn = input.nextElementSibling;
  if (!btn?.matches('.date-trigger')) return;
  const date = input.value;
  const recurringDay = input.dataset.creditDay;
  const label = recurringDay || input.labels?.[0]?.textContent.trim() || 'Fecha';
  const text = date ? (recurringDay ? `Día ${date}` : txDateLabel(date)) : (recurringDay ? 'Elegir día' : 'Elegir fecha');
  btn.innerHTML = `${ico('calendar')}<span>${esc(text)}</span>${ico('chev')}`;
  btn.setAttribute('aria-label', `${label}: ${text}`);
}

function enhanceControls(root) {
  root.querySelectorAll('select').forEach((select) => {
    if (!select.hidden) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'select-trigger';
      btn.dataset.action = 'choose-option';
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.setAttribute('aria-expanded', 'false');
      select.hidden = true;
      select.after(btn);
    }
    updateSelectButton(select);
  });
  root.querySelectorAll('input[type="date"], input[data-sheet-date], input[data-credit-day]').forEach((input) => {
    if (input.hidden) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = input.hasAttribute('data-sheet-date') ? 'btn date-trigger tx-date' : 'select-trigger date-trigger';
    btn.dataset.action = 'date-open';
    btn.setAttribute('aria-haspopup', 'dialog');
    input.hidden = true;
    input.after(btn);
    updateDateButton(input);
  });
}

const searchKey = (str) => String(str).toLowerCase().normalize('NFD').replace(/\p{Mark}/gu, '');
let optionsTarget = null;
let categoryTarget = null;
let appearanceDraft = null;

function chooseOption(select) {
  optionsTarget = select;
  select.nextElementSibling.setAttribute('aria-expanded', 'true');
  const sheet = $('#option-sheet');
  const label = selectLabel(select);
  const category = (select.name || select.dataset.f) === 'category';
  const searchable = category || select.options.length > 7;
  sheet.innerHTML = `<section class="sheet-panel">
    <header class="sheet-head panel-head"><h2 id="option-title">${esc(label)}</h2><button class="btn icon" type="button" data-action="options-close" aria-label="Cerrar opciones" autofocus>${ico('close')}</button></header>
    ${searchable ? `<div class="sheet-search option-search">${ico('search')}<input type="search" id="option-search"
      placeholder="${category ? 'Buscar categoría…' : 'Buscar opción…'}" aria-label="${category ? 'Buscar categoría' : 'Buscar opción'}"></div>` : ''}
    <div class="panel-body option-results" id="option-results"></div>
    ${category ? `<footer class="panel-footer"><button class="btn ghost block create-category" type="button" data-action="category-new" data-from-options="1">${ico('plus')} Nueva categoría</button></footer>` : ''}
  </section>`;
  renderOptions();
  openSheet(sheet);
}

function renderOptions(q = '') {
  const search = searchKey(q.trim());
  const items = [...optionsTarget.options].filter((opt) => !opt.hidden && searchKey(opt.label).includes(search));
  const category = (optionsTarget.name || optionsTarget.dataset.f) === 'category';
  const list = (options) => `<div class="option-list">${options.map((opt) => {
    const selected = opt.selected;
    return `<button class="option-row" type="button" data-action="option-set" data-index="${opt.index}" aria-pressed="${selected}" ${opt.disabled ? 'disabled' : ''}>
      ${optionIcon(opt)}<span>${esc(opt.label)}</span>${selected ? ico('check') : ''}
    </button>`;
  }).join('')}</div>`;
  let markup = '';
  if (category && !search) {
    const counts = new Map();
    for (const t of S.transactions) {
      const key = t.type + ':' + t.category;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const frequency = (opt) => counts.get(opt.dataset.categoryType + ':' + opt.value) || 0;
    const frequent = items.filter((opt) => frequency(opt)).sort((a, b) => frequency(b) - frequency(a)).slice(0, 3);
    const automatic = items.filter((opt) => !opt.dataset.categoryType);
    if (automatic.length) markup += list(automatic);
    if (frequent.length) markup += '<h3>Frecuentes</h3>' + list(frequent);
    for (const [name, matches] of [
      ['Comida y mercado', (opt) => ['Comida', 'Mercado'].includes(opt.value)],
      ['Hogar y servicios', (opt) => ['Vivienda', 'Servicios'].includes(opt.value)],
      ['Más categorías', (opt) => !['Comida', 'Mercado', 'Vivienda', 'Servicios'].includes(opt.value)],
    ]) {
      const entries = items.filter((opt) => opt.dataset.categoryType && matches(opt));
      if (entries.length) markup += `<h3>${name}</h3>` + list(entries);
    }
  } else if (items.length) markup = list(items);
  $('#option-results').innerHTML = markup || '<p class="empty">No hay opciones que coincidan.</p>';
}

function selectedCategoryType(select) {
  const preview = select.closest('.preview-item');
  return (preview ? ui.preview[+preview.dataset.i]?.type : select.form?.elements.type?.value) === 'income' ? 'income' : 'expense';
}

function appearanceIcon(icon, color) {
  return `<span class="cat" style="--cat:${color}" aria-hidden="true">${svg(categoryIcons[icon])}</span>`;
}

function openCategory(select = null) {
  categoryTarget = select;
  const sheet = $('#category-dialog');
  const type = select ? selectedCategoryType(select) : 'expense';
  sheet.innerHTML = `<form class="sheet-panel" data-form="category">
    <header class="sheet-head panel-head"><h2 id="category-title">Nueva categoría</h2>
      <button class="btn icon" type="button" data-action="category-close" aria-label="Cerrar nueva categoría" autofocus>${ico('close')}</button></header>
    <div class="panel-body category-form">
      <button class="btn category-preview" type="button" data-action="appearance-open" aria-haspopup="dialog">
        ${appearanceIcon('Etiqueta', categoryColors.Azul)} <span>Ícono y color</span>
      </button>
      <input type="hidden" name="icon" value="Etiqueta"><input type="hidden" name="color" value="${categoryColors.Azul}">
      <label>Nombre<input name="name" placeholder="Ej. Suscripciones" maxlength="40" required></label>
      ${select ? `<input type="hidden" name="type" value="${type}">` : `<label>Tipo<select name="type">${opts([['expense', 'Gasto'], ['income', 'Ingreso']], type)}</select></label>`}
    </div>
    <footer class="panel-footer"><p class="form-error" role="alert"></p><button class="btn primary block" type="submit">Guardar</button></footer>
  </form>`;
  enhanceControls(sheet);
  openSheet(sheet);
}

function renderAppearance() {
  const { tab, icon, color, query } = appearanceDraft;
  $('#appearance-preview').innerHTML = appearanceIcon(icon, color);
  const sheet = $('#appearance-sheet');
  sheet.querySelectorAll('[data-tab]').forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.tab === tab)));
  $('#icon-search').closest('.sheet-search').hidden = tab !== 'icon';
  $('#appearance-grid').innerHTML = tab === 'icon'
    ? Object.entries(categoryIcons).filter(([name]) => searchKey(name).includes(searchKey(query.trim()))).map(([name, path]) =>
      `<button type="button" class="appearance-choice" data-action="appearance-pick" data-value="${esc(name)}" aria-pressed="${icon === name}" aria-label="${esc(name)}" title="${esc(name)}">${svg(path)}</button>`).join('')
      || '<p class="empty">No hay íconos que coincidan.</p>'
    : Object.entries(categoryColors).map(([name, value]) =>
      `<button type="button" class="appearance-choice" data-action="appearance-pick" data-value="${value}" aria-pressed="${color === value}" aria-label="${name}" title="${name}"><span class="swatch" style="--swatch:${value}"></span></button>`).join('');
}

// ---------- Diálogo de movimiento ----------

function openFormDialog(title, formName, fields, submitLabel, backToRegister = false) {
  const dialog = $('#dialog');
  dialog.innerHTML = `<form data-form="${formName}" class="sheet-form">
    <div class="sheet-head"><h2 id="dialog-title">${title}</h2>
      <button type="button" class="btn icon" data-action="close" aria-label="Cerrar">${ico('close')}</button></div>
    ${fields}
    <p class="form-error" role="alert"></p>
    <div class="foot">
      <button type="button" class="btn ghost" data-action="${backToRegister ? 'capture' : 'close'}">${backToRegister ? 'Volver' : 'Cancelar'}</button>
      <button type="submit" class="btn primary">${submitLabel}</button>
    </div>
  </form>`;
  showDialog(backToRegister ? 'capture' : '');
}

function installmentField(count, enabled, preview = false) {
  return `<label data-installment-field ${enabled ? '' : 'hidden'}>Número de cuotas
    <input ${preview ? 'data-f="installments"' : 'name="installments"'} type="number" min="1" max="120" step="1" inputmode="numeric" value="${esc(count || 1)}" required ${enabled ? '' : 'disabled'}>
    <small class="muted" data-installment-hint>${INSTALLMENT_HINT}</small></label>`;
}

const INSTALLMENT_HINT = '1 para pago en un solo corte. Se distribuye el capital sin intereses.';

// Muestra cuánto se cobrará en cada corte, con el mismo reparto que usa el servidor (el residuo va a la última cuota).
function updateInstallmentHint(form) {
  const hint = form?.querySelector('[data-installment-hint]');
  if (!hint || !form.elements.amount || !form.elements.installments) return;
  const count = Number(form.elements.installments.value);
  const amount = amountNumber(form.elements.amount.value);
  if (!Number.isInteger(count) || count < 2 || !(amount > 0)) { hint.textContent = INSTALLMENT_HINT; return; }
  const currency = form.elements.currency?.value || base();
  const scale = ['COP', 'CLP', 'ARS', 'JPY', 'PYG'].includes(currency) && Number.isInteger(amount) ? 1 : 100;
  const units = Math.round(amount * scale);
  const slice = Math.trunc(units / count);
  const last = units - slice * (count - 1);
  hint.textContent = `${count} cuotas de ${safeMoney(slice / scale, currency)} por corte`
    + (last !== slice ? ` (la última de ${safeMoney(last / scale, currency)})` : '') + '. Sin intereses.';
}

function openTxDialog(t, type = 'expense', card = null) {
  const isNew = !t;
  t ||= { type, description: '', amount: '', currency: (type === 'income' ? null : card?.currency) || base(), accountId: (type === 'income' ? null : card?.id) || S.settings.defaultAccountId, category: '', date: today(), tags: [] };
  // Una compra abierta desde el panel de la tarjeta vuelve a ese panel, donde se ve el movimiento nuevo
  const fromCard = isNew && card?.type === 'credito' ? card : null;
  const title = fromCard ? `Nueva compra · ${fromCard.name}` : isNew ? (t.type === 'income' ? 'Nuevo ingreso' : 'Nuevo gasto') : 'Editar movimiento';
  const allowedAccounts = t.type === 'income' ? cashAccounts() : (S?.accounts || []);
  const selectedAccountId = allowedAccounts.some((a) => a.id === t.accountId) ? t.accountId : '';
  const back = fromCard ? ['credit-detail', 'Volver a la tarjeta'] : isNew ? ['capture', 'Volver a Registrar'] : ['close', 'Cancelar edición'];
  const d = $('#dialog');
  d.innerHTML = `<form class="tx-form" data-form="tx" data-id="${esc(t.id)}" ${fromCard ? `data-card="${esc(fromCard.id)}"` : ''}>
    <header class="tx-form-head">
      <button type="button" class="btn icon" data-action="${back[0]}" ${fromCard ? `data-id="${esc(fromCard.id)}"` : ''} aria-label="${back[1]}">${ico('back')}</button>
      <h2 id="dialog-title">${title}</h2>
    </header>
    <div class="tx-form-body">
      <div class="tx-form-main">
        <select name="currency" aria-label="Moneda">${SEL}${currencyOpts(t.currency)}</select>
        <input name="amount" class="num" ${moneyField(t.amount)} placeholder="0" aria-label="Monto" required ${isNew ? 'autofocus' : ''}>
      </div>
      <input type="hidden" name="date" data-sheet-date value="${esc(t.date)}">
      <div class="tx-form-fields">
        <label>Descripción <span class="optional">(opcional)</span><input name="description" value="${esc(t.description)}" maxlength="120" placeholder="${t.type === 'income' ? '¿De dónde viene el ingreso?' : '¿En qué gastaste?'}"></label>
        ${isNew ? `<input type="hidden" name="type" value="${t.type}">` : `<label>Tipo<select name="type" data-retype>${SEL}${opts([['expense', 'Gasto'], ['income', 'Ingreso']], t.type)}</select></label>`}
        <label>Categoría<select name="category">${SEL}${isNew ? '<option value="">Automática</option>' : ''}${catOpts(t.type, t.category)}</select></label>
        <label>Cuenta<select name="accountId">${SEL}<option value="">Sin cuenta</option>${accountOpts(selectedAccountId, allowedAccounts)}</select></label>
        ${installmentField(t.installments, t.type === 'expense' && accountById(t.accountId)?.type === 'credito')}
        <div class="tx-extras">
          <details ${t.tags.length ? 'open' : ''}>
            <summary class="chip">${ico('tag')} Etiquetas</summary>
            <input class="tx-tags" name="tags" aria-label="Etiquetas" value="${esc(t.tags.join(' '))}" placeholder="#viaje #trabajo">
          </details>
          <details ${t.note ? 'open' : ''}>
            <summary class="chip">${ico('note')} ${t.note ? 'Nota' : 'Agregar nota'}</summary>
            <textarea name="note" rows="3" maxlength="500" aria-label="Nota" placeholder="Escribe una nota">${esc(t.note)}</textarea>
          </details>
        </div>
      </div>
      ${!isNew && t.currency !== base() ? `<p class="small muted">Equivalencia registrada: ${money(t.amountBase)}.</p>` : ''}
    </div>
    <div class="tx-form-footer">
      ${isNew ? '<label class="tx-save-another switch"><span>Guardar y agregar otro</span><input name="repeat" type="checkbox" role="switch"></label>' : ''}
      <p class="form-error" role="alert"></p>
      <div class="tx-footer-actions">
        ${isNew ? '' : `<button type="button" class="btn ghost danger" data-action="tx-del" data-id="${esc(t.id)}">${ico('trash')} Eliminar</button>`}
        <button type="submit" class="btn primary block" data-ready-label="${isNew ? (t.type === 'income' ? 'Guardar ingreso' : 'Guardar gasto') : 'Guardar cambios'}" ${isNew ? 'disabled' : ''}>${isNew ? T.saveNeedsAmount : 'Guardar cambios'}</button>
      </div>
    </div>
  </form>`;
  updateInstallmentHint($('form', d));
  showDialog('transaction');
}

let dateSelection;
let dateTarget;
const txDateLabel = (date) => new Date(date + 'T12:00:00').toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function creditCalendarDate(day) {
  const now = today();
  const number = Number(day);
  if (!Number.isInteger(number) || number < 1 || number > 31) return now;
  let month = now.slice(0, 7);
  const [year, index] = month.split('-').map(Number);
  if (number > new Date(year, index, 0).getDate()) month = shiftMonth(month, 1);
  return `${month}-${pad(number)}`;
}

function renderDatePicker(focus) {
  const picker = $('#date-picker');
  const { selected, month } = dateSelection;
  const [year, number] = month.split('-').map(Number);
  const first = new Date(year, number - 1, 1).getDay();
  const length = new Date(year, number, 0).getDate();
  const step = (action, amount, label) => `<button type="button" class="btn icon" data-action="${action}" data-step="${amount}" aria-label="${label}">${ico(amount < 0 ? 'back' : 'next')}</button>`;
  const maxDate = dateTarget?.max;
  const dateButton = (date, label, cls) => `<button type="button" class="${cls}" data-action="date-select" data-date="${date}" aria-pressed="${date === selected}" ${maxDate && date > maxDate ? 'disabled' : ''} ${cls === 'date-day' ? `aria-label="${esc(fullDateLabel(date))}"` : ''}>${label}</button>`;
  const now = today();
  const recurringDay = dateTarget?.dataset.creditDay;
  if (recurringDay) {
    // Corte y pago se repiten cada mes: basta con una cuadrícula del 1 al 31
    const day = Number(selected.slice(-2));
    picker.innerHTML = `<h2 id="date-title">${esc(recurringDay)}</h2>
      <p class="muted small credit-date-note">Elige el día del mes. Si un mes tiene menos días, usamos el último.</p>
      <div class="day-grid" role="group" aria-label="${esc(recurringDay)}">
        ${Array.from({ length: 31 }, (_, i) => `<button type="button" class="date-day" data-action="date-select" data-date="${month}-${pad(i + 1)}"
          aria-pressed="${i + 1 === day}" aria-label="Día ${i + 1}">${i + 1}</button>`).join('')}
      </div>
      <div class="date-footer">
        <button type="button" class="btn ghost" data-action="date-cancel">Cancelar</button>
        <button type="button" class="btn primary" data-action="date-confirm">Elegir día ${day}</button>
      </div>`;
    if (focus) $(focus, picker)?.focus();
    return;
  }
  picker.innerHTML = `<h2 id="date-title">${recurringDay ? esc(recurringDay) : 'Seleccionar fecha'}</h2>
    <div class="date-current">
      ${step('date-step-day', -1, 'Día anterior')}
      <strong aria-live="polite">${recurringDay ? `Día ${Number(selected.slice(-2))}` : esc(dayLabel(selected))}</strong>
      ${step('date-step-day', 1, 'Día siguiente')}
    </div>
    ${recurringDay ? '<p class="muted small credit-date-note">Se guardará el día elegido para cada mes.</p>' : `<div class="date-shortcuts">
      ${dateButton(shiftDay(now, -1), 'Ayer', 'date-shortcut')}
      ${dateButton(now, 'Hoy', 'date-shortcut')}
      ${dateButton(shiftDay(now, 1), 'Mañana', 'date-shortcut')}
    </div>`}
    <div class="date-month">
      <strong aria-live="polite">${esc(monthLabel(month))}</strong>
      ${step('date-month', -1, 'Mes anterior')}
      ${step('date-month', 1, 'Mes siguiente')}
    </div>
    <div class="date-grid">
      ${['D', 'L', 'M', 'M', 'J', 'V', 'S'].map((d) => `<span aria-hidden="true">${d}</span>`).join('')}
      ${'<span></span>'.repeat(first)}
      ${Array.from({ length }, (_, i) => dateButton(`${month}-${pad(i + 1)}`, i + 1, 'date-day')).join('')}
    </div>
    <div class="date-footer">
      ${dateTarget?.type === 'date' && !dateTarget.required && dateTarget.value ? '<button type="button" class="btn ghost" data-action="date-clear">Quitar fecha</button>' : ''}
      <button type="button" class="btn ghost" data-action="date-cancel">Cancelar</button>
      <button type="button" class="btn primary" data-action="date-confirm" ${maxDate && selected > maxDate ? 'disabled' : ''}>Aplicar</button>
    </div>`;
  if (focus) $(focus, picker)?.focus();
}

function selectDate(date, focus) {
  dateSelection = { selected: date, month: date.slice(0, 7) };
  renderDatePicker(focus);
}

function applyDate(value) {
  dateTarget.value = dateTarget.dataset.creditDay ? String(Number(value.slice(-2))) : value;
  updateDateButton(dateTarget);
  $('#date-picker').close();
  dateTarget.dispatchEvent(new Event('change', { bubbles: true }));
}

function creditForm(title, name, card, fields, label) {
  $('#dialog').innerHTML = `<form class="credit-form" data-form="${name}" data-id="${esc(card?.id)}">
    <div class="sheet-head"><h2 id="dialog-title">${title}</h2>
      <button type="button" class="btn icon" data-action="${card?.credit ? 'credit-detail' : card ? 'acc-edit' : 'close'}" data-id="${esc(card?.id)}"
        aria-label="${card ? 'Volver' : 'Cerrar'}" autofocus>${ico(card ? 'back' : 'close')}</button></div>
    <div class="fields dialog-fields">${fields}</div>
    <div class="foot"><p class="form-error" role="alert"></p><button type="submit" class="btn primary block">${label}</button></div>
  </form>`;
  showDialog('credit');
}

const creditAmountInput = (label, name, value = '', required = false) => `<label>${label}<input name="${name}" ${moneyField(value)}
  data-two-decimals ${['total', 'minimum', 'initialDebt', 'charges'].includes(name) ? 'data-amount-range="nonnegative"' : ''} ${required ? 'required' : ''}></label>`;

function openCreditEditor(card) {
  const config = card?.credit;
  const hasDebt = Boolean(card && (card.balance < 0 || card.creditStatus?.debt));
  const hasSurplus = Boolean(card && !hasDebt && (card.balance > 0 || card.creditStatus?.surplus));
  const deleteBlocked = Boolean(card && card.balance !== 0);
  const deleteNote = hasDebt
    ? `Primero registra el abono de la deuda (${safeMoney(card.creditStatus?.debt ?? Math.abs(card.balance), card.currency)}).`
    : hasSurplus
      ? `Primero usa o ajusta el saldo a favor (${safeMoney(card.creditStatus?.surplus ?? card.balance, card.currency)}).`
      : 'Sus compras se conservan sin cuenta.';
  const deleteLabel = hasDebt ? 'Tiene deuda' : hasSurplus ? 'Tiene saldo a favor' : 'Eliminar';
  creditForm(config ? 'Editar tarjeta' : card ? 'Configurar tarjeta de crédito' : 'Nueva tarjeta de crédito', 'credit-card', card, `
    <label>Nombre o apodo<input name="name" maxlength="40" placeholder="Ej. Visa" value="${esc(card?.name)}" required></label>
    <label>Banco<input name="issuer" maxlength="40" placeholder="Ej. Bancolombia" value="${esc(card?.issuer)}" required></label>
    <label>Últimos 4 dígitos (opcional)<input name="last4" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="1234"
      value="${esc(card?.last4)}" title="Los 4 dígitos finales de la tarjeta"></label>
    <p class="full-field field-help">Con los últimos 4 dígitos, Bolsillo reconoce la tarjeta en las notificaciones del banco.</p>
    ${card ? `<div class="full-field muted small">Moneda: ${esc(card.currency)}</div>`
      : `<label>Moneda<select name="currency">${SEL}${currencyOpts(base())}</select></label>`}
    ${creditAmountInput('Cupo total', 'limit', config?.limit ?? '', true)}
    ${config ? '' : creditAmountInput('Deuda inicial', 'initialDebt', 0)}
    <div class="credit-day-field"><span>Día de corte</span>
      <input type="hidden" name="cutDay" data-credit-day="Día de corte" value="${config?.cutDay ?? ''}"></div>
    <div class="credit-day-field"><span>Día límite de pago</span>
      <input type="hidden" name="payDay" data-credit-day="Día límite de pago" value="${config?.payDay ?? ''}"></div>
    <label>Avisar desde (días antes)<input name="remindDays" type="number" min="0" max="30" inputmode="numeric" value="${config?.remindDays ?? 3}" required></label>
    ${config && S.accounts.length > 1 ? `<div class="full-field danger-zone"><div><strong>Eliminar tarjeta</strong>
      <p class="small muted" id="credit-delete-note">${deleteNote}</p></div>
      <button type="button" class="btn danger credit-delete" data-action="credit-del" data-id="${esc(card.id)}" aria-describedby="credit-delete-note"
      ${deleteBlocked ? 'disabled' : ''}>${ico('trash')} ${deleteLabel}</button></div>` : ''}
    `, 'Guardar tarjeta');
}

// Compra recién registrada desde el panel: su corte se abre y la fila se resalta
let creditHighlight = null;
const hasHighlight = (cycle) => Boolean(creditHighlight) && (cycle.purchases || []).some((line) => line.id === creditHighlight);

function cycleMovements(cycle, currency) {
  const content = (line, payment) => `<span class="grow"><strong>${esc(line.description)}</strong><small class="block muted">${esc(niceDate(line.date))}${line.count > 1 ? ` · Cuota ${line.number} de ${line.count}` : ''}${line.opening ? ' · Saldo con el que registraste la tarjeta' : ''}</small></span>
    <span class="num">${safeMoney(payment ? line.toAmount : line.amount, currency)}</span>`;
  // La deuda inicial no es un movimiento editable: se muestra como fila fija
  const entry = (line, payment) => line.opening ? `<div class="tx">${content(line, payment)}</div>`
    : `<button type="button" class="tx${!payment && line.id === creditHighlight ? ' is-new' : ''}" data-action="credit-movement" data-kind="${payment ? 'transfer' : 'tx'}" data-id="${esc(line.id)}">${content(line, payment)}</button>`;
  return `<h4>Compras y cuotas del corte</h4>${(cycle.purchases || []).map((line) => entry(line, false)).join('') || '<p class="muted small">Sin compras registradas.</p>'}
    ${cycle.carried ? `<p class="small">Saldo anterior sin pagar · ${safeMoney(cycle.carried, currency)}</p>` : ''}
    ${cycle.postedPayments?.length ? `<h4>Abonos registrados durante el período</h4>${cycle.postedPayments.map((line) => entry(line, true)).join('')}` : ''}
    <h4>Abonos después del corte</h4>${(cycle.payments || []).map((line) => entry(line, true)).join('') || '<p class="muted small">Sin abonos posteriores al corte.</p>'}
    ${cycle.externalPaid ? `<p>Abonos antiguos sin fecha · ${safeMoney(cycle.externalPaid, currency)}</p>` : ''}
    ${cycle.creditApplied ? `<p>Saldo a favor aplicado · ${safeMoney(cycle.creditApplied, currency)}</p>` : ''}`;
}

function cycleDetails(cycle, card, upcoming = false) {
  const currency = card.currency;
  return `<details class="movement-disclosure" ${hasHighlight(cycle) ? 'open' : ''}><summary><span class="grow">${esc(fullDateLabel(cycle.cutDate))}<small class="block muted">${cycle.activityOnly ? 'Solo abonos registrados' : cycle.estimated ? 'Estimado' : 'Confirmado'} · Pago ${esc(niceDate(cycle.dueDate))}</small></span>
    <strong>${safeMoney(upcoming ? cycle.pending : cycle.total, currency)}</strong>${ico('chev')}</summary>
    <p class="small">Abonado · ${safeMoney(cycle.paid, currency)} · ${upcoming ? 'Pendiente' : 'Pendiente al cierre'} · ${safeMoney(cycle.pending, currency)}</p>${cycleMovements(cycle, currency)}
    ${cycle.externalPaid > 0 ? `<button type="button" class="btn small" data-action="credit-payment" data-id="${esc(card.id)}" data-cut="${esc(cycle.cutDate)}">Fechar abono antiguo</button>` : ''}
    ${upcoming ? '' : `<button type="button" class="btn small" data-action="credit-statement" data-id="${esc(card.id)}" data-cut="${esc(cycle.cutDate)}">${cycle.estimated ? 'Confirmar este extracto' : 'Editar este extracto'}</button>`}</details>`;
}

function viewTarjeta(card) {
  const { credit, creditStatus: status } = card;
  const statement = status.statement;
  const amount = (n) => safeMoney(n, card.currency);
  const date = (value) => esc(niceDate(value));
  const id = esc(card.id);
  const usage = credit.limit ? (status.debt / credit.limit) * 100 : 0;
  const [stateLabel] = creditState(card);
  const statementChip = statement ? statusChip(...statementState(statement)) : '';
  const tab = ['corte', 'cuotas', 'historial'].includes(ui.creditTab) ? ui.creditTab : 'corte';
  const sub = ['Tarjeta de crédito', card.issuer, card.last4 ? `•••• ${card.last4}` : ''].filter(Boolean).join(' · ');
  const headerActions = `<button type="button" class="btn icon circle-btn" data-action="assistant-open" aria-label="Preguntar al Asistente">${ico('bot')}</button>
    <button type="button" class="btn icon circle-btn" data-action="credit-edit" data-id="${id}" aria-label="Editar tarjeta">${ico('pencil')}</button>`;

  const sideHtml = `<div class="credit-page-side">
    <section class="credit-available" aria-label="Cupo de ${esc(card.name)}: ${esc(stateLabel)}">
      <div class="row between"><span class="small">Cupo disponible</span>${creditChip(card)}</div>
      ${flow(status.available, { key: `cupo:${card.id}`, currency: card.currency, cls: 'credit-value' })}
      ${usageBar(usage, 'Cupo usado')}
      <div class="row between small credit-figures"><span>Deuda <b class="num">${amount(status.debt)}</b></span><span>Cupo <b class="num">${amount(credit.limit)}</b></span></div>
      ${status.overLimit ? `<p class="inline-alert bad">${ico('error')}<span>Sobrecupo de <b>${amount(status.overLimit)}</b>. Registra un abono para volver a tener cupo.</span></p>` : ''}
      ${status.surplus ? `<p class="inline-note good">${ico('success')}<span>Saldo a favor de <b>${amount(status.surplus)}</b>.</span></p>` : ''}
    </section>
    <div class="credit-toolbar">
      <button type="button" class="btn" data-action="credit-purchase" data-id="${id}">${ico('plus')} Registrar compra</button>
      <button type="button" class="btn primary" data-action="credit-payment" data-id="${id}">${ico('handCoins')} Registrar abono</button>
    </div>
    <div class="credit-cycle small">
      <span>Próximo corte<strong>${date(status.nextCut)}</strong></span>
      <span>Pago habitual<strong>Día ${credit.payDay} de cada mes</strong></span>
    </div>
    <section class="card credit-statement">
      <div class="row between"><h3>Resumen del extracto</h3>${statementChip}</div>
      ${statement ? `<p class="credit-statement-dates small muted">Corte ${date(statement.cutDate)} · Vence ${date(statement.dueDate)}</p>
        <dl class="credit-statement-values">
          <div><dt>Total facturado</dt><dd class="num">${amount(statement.total)}</dd></div>
          <div><dt>Abonado</dt><dd class="num">${amount(statement.paid)}</dd></div>
          <div class="credit-pending"><dt>Pendiente del extracto</dt><dd class="num">${amount(statement.pending)}</dd></div>
          ${statement.minimumPending === null ? '' : `<div><dt>Mínimo pendiente</dt><dd class="num">${amount(statement.minimumPending)}</dd></div>`}
        </dl>` : status.needsStatement
        ? `<p class="inline-note">${ico('receipt')}<span>Confirma el extracto de tu banco y te recordaremos cuánto y cuándo pagar.</span></p>`
        : `<p class="inline-note">${ico('clock')}<span>${status.debt > 0 ? `Lo que debes aún no ha pasado por un corte. Se factura el ${date(status.nextCut)}.` : 'No tienes nada facturado por pagar.'}</span></p>`}
      ${statement?.exceedsDebt && !statement.unrecorded ? `<p class="inline-alert info">${ico('bell')}<span>El pendiente de este extracto supera tu deuda registrada en ${amount(statement.exceedsDebt)}. Te mostramos solo lo que debes; revisa los abonos o la deuda inicial.</span></p>` : ''}
      ${statement?.unrecorded ? `<p class="inline-alert info">${ico('bell')}<span>El extracto dice ${amount(statement.total)}, pero en Bolsillo tenías ${amount(statement.total - statement.unrecorded)} de deuda a ese corte. Registra las compras que faltan o edita el extracto para anotar intereses y cargos.</span></p>` : ''}
      ${statement && status.needsStatement ? `<p class="inline-alert info">${ico('bell')}<span>Ya pasó un corte nuevo (${date(status.lastCut)}). Confirma ese extracto para mantener el recordatorio al día.</span></p>` : ''}
      <div class="row credit-actions">
        ${statement && status.needsStatement
          ? `<button type="button" class="btn small primary" data-action="credit-statement" data-id="${id}" data-fresh="true">Confirmar extracto nuevo</button>
             <button type="button" class="btn small ghost" data-action="credit-statement" data-id="${id}">Editar el anterior</button>`
          : statement || status.needsStatement
            ? `<button type="button" class="btn small" data-action="credit-statement" data-id="${id}">${statement && !statement.estimated ? 'Editar extracto' : 'Confirmar extracto'}</button>`
            : ''}
      </div>
      ${statement?.externalPaid > 0 ? `<p class="inline-note small">Hay ${amount(statement.externalPaid)} en abonos antiguos sin fecha. En Registrar abono, selecciona Cuenta externa para indicar cuándo pagaste.</p>` : ''}
    </section>
  </div>`;

  const upcomingCount = status.upcoming?.length || 0;
  const historyCount = status.history?.length || 0;
  let tabBody = '';
  if (tab === 'corte') {
    tabBody = `<section class="card credit-statement">
      <h3>Movimientos del último corte</h3>
      ${statement ? cycleMovements(statement, card.currency) : '<p class="muted small">Aún no hay un corte facturado para mostrar movimientos.</p>'}
    </section>`;
  } else if (tab === 'cuotas') {
    tabBody = `<section class="card credit-statement">
      <h3>Próximos pagos estimados</h3>
      ${upcomingCount ? status.upcoming.map((st) => cycleDetails(st, card, true)).join('') : '<p class="muted small">No tienes cuotas ni cobros estimados para los próximos cortes.</p>'}
    </section>`;
  } else {
    tabBody = `<section class="card credit-statement">
      <div class="row between"><h3>Extractos anteriores</h3>
        <button type="button" class="btn small" data-action="credit-statement" data-id="${id}" data-cut="past">${ico('plus')} Agregar anterior</button></div>
      ${historyCount ? [...(status.history || [])].reverse().map((st) => cycleDetails(st, card)).join('') : '<p class="muted small">Aún no hay cortes anteriores registrados.</p>'}
    </section>`;
  }

  const mainHtml = `<div class="credit-page-main">
    <div class="seg wide" role="group" aria-label="Secciones de la tarjeta">
      <button type="button" data-action="credit-tab" data-tab="corte" aria-pressed="${tab === 'corte'}">${ico('receipt')} Corte actual</button>
      <button type="button" data-action="credit-tab" data-tab="cuotas" aria-pressed="${tab === 'cuotas'}">${ico('calendar')} Próximos (${upcomingCount})</button>
      <button type="button" data-action="credit-tab" data-tab="historial" aria-pressed="${tab === 'historial'}">${ico('list')} Historial (${historyCount})</button>
    </div>
    ${tabBody}
  </div>`;

  return `${head(card.name, { sub, back: 'credit-back', extra: headerActions })}
    <div class="credit-page-grid">${sideHtml}${mainHtml}</div>`;
}

function openCreditDetail(card, { highlight = null } = {}) {
  if (!card?.creditStatus) throw new Error(T.reloadCard);
  creditHighlight = highlight;
  if ($('#dialog').open) $('#dialog').close();
  ui.creditCardId = card.id;
  if (highlight) {
    const inUpcoming = card.creditStatus.upcoming?.some((c) => hasHighlight(c));
    const inHistory = card.creditStatus.history?.some((c) => hasHighlight(c));
    ui.creditTab = inUpcoming ? 'cuotas' : inHistory ? 'historial' : 'corte';
  }
  render();
  $('.is-new')?.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
}

function openCreditStatement(card, fresh, cut) {
  const status = card.creditStatus;
  const statement = cut ? status.history?.find((st) => st.cutDate === cut) : !fresh && status.statement;
  creditForm(statement && !statement.estimated ? 'Editar extracto' : 'Confirmar extracto', 'credit-statement', card, `
    <p class="full-field inline-note">${ico('receipt')}<span>Copia el corte, la fecha límite y el total del extracto del banco. Bolsillo resta los abonos que registres después del corte.</span></p>
    <label>Fecha de corte<input type="date" name="cutDate" value="${esc(statement?.cutDate || (cut === 'past' ? '' : status.lastCut))}" required></label>
    <label>Fecha límite de pago<input type="date" name="dueDate" value="${esc(statement?.dueDate || (cut === 'past' ? '' : status.suggestedPayment))}" required></label>
    ${creditAmountInput('Total facturado para este corte', 'total', statement ? statement.total : '', true)}
    ${creditAmountInput('Pago mínimo (opcional)', 'minimum', statement?.minimum ?? '')}
    ${creditAmountInput('Intereses, cuota de manejo y otros cargos (opcional)', 'charges', statement?.charges ?? '')}
    <p class="full-field field-help">Los cargos del banco se guardan como un gasto de la tarjeta en la fecha del corte, para que tu deuda coincida con el extracto.</p>
    `, 'Guardar extracto');
}

function openCreditPayment(card, cut) {
  const statement = cut ? card.creditStatus.history.find((st) => st.cutDate === cut) : payableStatement(card.creditStatus);
  const externalOnly = Boolean(cut) || !cashAccounts().length;
  creditForm('Registrar abono', 'credit-payment', card, `
    <p class="full-field inline-note">${ico('handCoins')}<span>Registra un pago que ya hiciste a <strong>${esc(card.name)}</strong>${statement?.pending ? `. Pendiente del corte del ${esc(niceDate(statement.cutDate))} · <strong>${safeMoney(statement.pending, card.currency)}</strong>` : ''}.</span></p>
    <label>Desde<select name="fromAccountId" required>${sourceOptionPrompt}${accountOpts(S.settings.defaultAccountId, cashAccounts())}<option value="__external__" ${externalOnly ? 'selected' : ''}>Cuenta externa</option></select></label>
    ${creditAmountInput(`Monto en ${esc(card.currency)}`, 'amount', (cut ? statement.externalPaid : statement?.minimumPending || statement?.pending) || '', true)}
    <label>Fecha del pago<input type="date" name="date" value="${today()}" max="${today()}" required></label>
    <div class="full-field" data-external-options ${externalOnly ? '' : 'hidden'}>
      <label class="switch"><span>Ya incluido en la deuda inicial<small>Marca esta opción si el saldo con el que registraste la tarjeta ya reflejaba este pago.</small></span><input type="checkbox" name="includedInInitialDebt"></label>
      ${statement?.externalPaid > 0 ? `<label class="switch"><span>Fechar un abono antiguo<small>Quedan ${safeMoney(statement.externalPaid, card.currency)} por fechar en este extracto.</small></span><input type="checkbox" name="legacyCutDate" value="${esc(statement.cutDate)}" ${cut ? 'checked' : ''}></label>` : ''}
    </div>
    `, 'Guardar abono');
}

function updateCreditCard(card, open) {
  if (card?.type !== 'credito' || !card.credit || !card.creditStatus) {
    throw new Error(T.reloadCard);
  }
  const exists = accountById(card.id);
  S.accounts = exists ? S.accounts.map((a) => a.id === card.id ? card : a) : [...S.accounts, card];
  render();
  if (open) openCreditDetail(card);
}

function canConfigureCredit(acc) {
  return Boolean(acc?.id) && acc.id !== S.settings.defaultAccountId && acc.balance === 0 && ['banco', 'tarjeta'].includes(acc.type)
    && !S.transactions.some((t) => t.accountId === acc.id)
    && !(S.transfers || []).some((t) => t.fromAccountId === acc.id || t.toAccountId === acc.id)
    && !S.recurring.some((r) => r.accountId === acc.id);
}

function openAccountDialog(acc) {
  const isNew = !acc;
  acc ||= { id: '', name: '', type: 'banco', currency: base(), balance: 0 };
  const isDef = !isNew && acc.id === S.settings.defaultAccountId;
  const d = $('#dialog');
  d.innerHTML = `<form data-form="account" class="sheet-form" data-id="${esc(acc.id)}">
    <div class="sheet-head"><h2 id="dialog-title">${isNew ? 'Nueva cuenta' : 'Editar cuenta'}</h2>
      <button type="button" class="btn icon" data-action="close" aria-label="Cerrar">${ico('close')}</button></div>
    <div class="fields dialog-fields">
      <label class="full-field">Nombre<input name="name" value="${esc(acc.name)}" placeholder="Bancolombia, Nequi, Efectivo…" required maxlength="40"></label>
      <label>Tipo<select name="type">${SEL}${opts(Object.entries(ACCOUNT_TYPES).filter(([k]) => k !== 'credito').map(([k, [l]]) => [k, l]), acc.type)}</select></label>
      <label>Moneda<select name="currency" ${isNew ? '' : 'disabled'}>${SEL}${opts(S.currencies, acc.currency)}</select></label>
      <label class="full-field">Saldo actual (${esc(acc.currency)})<input name="balance" ${moneyField(acc.balance)} data-amount-range="signed" required></label>
    </div>
    <label class="switch"><span>Usar como cuenta predeterminada<small>Se usa cuando un movimiento no dice de qué cuenta sale</small></span><input type="checkbox" role="switch" name="isDefault" ${isDef ? 'checked' : ''}></label>
    ${canConfigureCredit(acc) ? `<button type="button" class="btn ghost credit-convert" data-action="credit-edit" data-id="${esc(acc.id)}">${ico('card')} Configurar como tarjeta de crédito</button>` : ''}
    <p class="form-error" role="alert"></p>
    <div class="foot">
      ${!isNew && S.accounts.length > 1 ? `<button type="button" class="btn ghost danger foot-start" data-action="acc-del">${ico('trash')} Eliminar</button>` : ''}
      <button type="button" class="btn ghost" data-action="close">Cancelar</button>
      <button type="submit" class="btn primary">${isNew ? 'Crear cuenta' : 'Guardar cambios'}</button>
    </div>
  </form>`;
  showDialog();
}

// ---------- Voz ----------

let recognition = null;
function toggleMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return setCaptureError(T.micUnsupported);
  if (ui.listening) return recognition.stop();
  recognition = new SR();
  recognition.lang = 'es-CO';
  recognition.interimResults = true;
  recognition.continuous = false;
  const start = $('#capture').value.trim();
  recognition.onresult = (e) => {
    const text = [...e.results].map((r) => r[0].transcript).join(' ');
    const box = $('#capture');
    if (box) ui.captureText = box.value = (start ? start + ' ' : '') + text;
  };
  recognition.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') setCaptureError(e.error === 'not-allowed' ? T.micDenied : T.micFailed); };
  recognition.onend = () => {
    ui.listening = false;
    setMic();
    if ($('#capture')?.value.trim() && $('#capture').value.trim() !== start) analyze('voz');
  };
  ui.listening = true;
  setMic();
  recognition.start();
}
function setMic() {
  const b = $('#mic');
  if (!b) return;
  b.classList.toggle('rec', ui.listening);
  b.setAttribute('aria-label', ui.listening ? 'Detener dictado' : 'Dictar por voz');
  b.setAttribute('aria-pressed', String(ui.listening));
  b.innerHTML = `${ico('mic')}<span>${ui.listening ? 'Escuchando…' : 'Dictar'}</span>`;
}

let captureSource = 'manual';
async function analyze(source = 'manual') {
  const box = $('#capture');
  if (!box) return;
  const text = box.value.trim();
  setCaptureError('');
  if (!text) { setCaptureError(T.captureEmpty); box.focus(); return; }
  captureSource = source;
  const btn = $('#analyze');
  btn.disabled = true;
  btn.classList.add('is-busy');
  btn.textContent = T.analyzing;
  try {
    const out = await api('/api/parse', { method: 'POST', body: { text } });
    if ($('#capture') !== box || !$('#dialog').open) return;
    ui.preview = out.items.length ? out.items : null;
    ui.engine = out.engine;
    if (!out.items.length) { setCaptureError(T.captureNothing); renderPreview(false); return; }
    if (out.warning) notify(out.warning, { type: 'info' });
    renderPreview(false);
    $('#capture-steps').innerHTML = captureSteps(2);
    motion($$('#preview .preview-item'), { opacity: [0, 1], y: [12, 0] }, { delay: stagger(0.04), duration: 0.22 });
  } catch (e) {
    if ($('#capture') === box) {
      ui.preview = null;
      renderPreview(false);
      $('#capture-steps').innerHTML = captureSteps(1);
      setCaptureError(e.message);
    } else throw e;
  } finally { btn.disabled = false; btn.classList.remove('is-busy'); btn.textContent = T.analyze; }
}

function syncPreview() {
  document.querySelectorAll('.preview-item').forEach((el) => {
    const it = ui.preview[+el.dataset.i];
    el.querySelectorAll('[data-f]').forEach((inp) => {
      const field = inp.dataset.f;
      if (field === 'amount') it.amount = amountNumber(inp.value);
      else it[field] = field === 'tags' ? inp.value.split(/[\s,]+/).filter(Boolean) : inp.value;
    });
  });
}

/** La conversación vive en el servidor: se carga al abrir el asistente y sobrevive a recargar la página. */
async function loadChat() {
  if (ui.chatLoading) return;
  ui.chatLoading = true;
  try {
    const out = await api('/api/assistant');
    applyChatState(out);
  } catch (error) {
    notify(userMessage(error), { type: 'error' });
  } finally {
    ui.chatLoading = false;
    ui.chatLoaded = true;
    if (S && ui.view === 'asistente') render();
    else renderAssistantDrawer();
  }
}

function applyChatState(out) {
  if (!ui.asking) {
    ui.chat = (out.messages || []).map((m) => ({ role: m.role === 'assistant' ? 'bot' : 'user', text: m.text, draft: m.draft,
      draftStatus: m.draftStatus, cardChoices: m.choices, suggestions: m.suggestions, warning: m.warning, memoryNotes: m.memoryNotes, completed: true }));
  }
  ui.chatMemory = out.memory || [];
  ui.chatUsage = out.usage || null;
}

/** Repinta solo el mensaje que está llegando, sin tocar el campo de texto, a lo sumo una vez por cuadro. */
let chatFrame = 0;
function refreshPendingMessage(reply) {
  if (chatFrame) return;
  chatFrame = requestAnimationFrame(() => {
    chatFrame = 0;
    for (const chatId of ['#chat', '#drawer-chat']) {
      const node = $(`${chatId} .msg.bot:last-child`);
      if (!node) continue;
      node.innerHTML = chatMessageBody(reply);
      const chat = $(chatId);
      if (chat) chat.scrollTop = chat.scrollHeight;
    }
  });
}

/** Lee la respuesta en líneas JSON: avance de las consultas, texto parcial y resultado final. */
async function askStreaming(question, reply) {
  const response = await fetch('/api/ask', { method: 'POST', headers: { 'X-Finanzas-Request': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, stream: true }) }).catch(() => { throw new Error(navigator.onLine ? T.generic : T.offline); });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) showLogin();
    throw Object.assign(new Error(data.error || T.generic), { status: response.status });
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = null;
  const handle = (event) => {
    if (event.type === 'status') reply.status = event.text;
    else if (event.type === 'delta') reply.text += event.text;
    else if (event.type === 'reset') reply.text = '';
    else if (event.type === 'error') throw Object.assign(new Error(event.error || T.generic), { status: event.status });
    else if (event.type === 'done') done = event;
    refreshPendingMessage(reply);
  };
  for (;;) {
    const { value, done: finished } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) handle(JSON.parse(line));
    }
    if (finished) break;
  }
  if (buffer.trim()) handle(JSON.parse(buffer));
  if (!done) throw new Error('La respuesta se interrumpió. Intenta de nuevo.');
  return done;
}

async function ask(question) {
  question = question.trim();
  if (!question || ui.asking) return;
  ui.asking = true;
  const reply = { role: 'bot', text: '', status: S.aiProvider ? `Consultando a ${S.aiProvider}…` : 'Pensando…', pending: true };
  ui.chat.push({ role: 'user', text: question }, reply);
  render();
  try {
    await ui.pendingChoice;
    const out = await askStreaming(question, reply);
    ui.chatEngine = out.engine;
    reply.text = out.answer;
    reply.warning = out.warning;
    reply.draft = out.draft;
    reply.suggestions = out.suggestions;
    reply.memoryNotes = out.memoryNotes;
    reply.completed = true;
    if (out.memoryNotes?.length) api('/api/assistant').then(applyChatState).catch(() => {});
  } catch (e) { reply.text = `No pude responder. ${e.message}`; reply.failed = true; }
  finally {
    ui.asking = false;
    reply.pending = false;
    if (S && ui.view === 'asistente') {
      const input = $('#main [data-form="ask"] input');
      const draft = input?.value;
      const focused = document.activeElement === input;
      render();
      const nextInput = $('#main [data-form="ask"] input');
      if (nextInput) {
        nextInput.value = draft || '';
        if (focused) nextInput.focus({ preventScroll: true });
      }
    } else {
      renderAssistantDrawer();
    }
  }
}

/** Lo que el asistente recuerda entre conversaciones y lo que se ha usado este mes. */
function openChatMemory() {
  const usage = ui.chatUsage;
  const number = (n) => new Intl.NumberFormat('es-CO').format(n);
  $('#dialog').innerHTML = `<div class="sheet-head"><h2 id="dialog-title">Memoria del asistente</h2>
    <button type="button" class="btn icon" data-action="close" aria-label="Cerrar" autofocus>${ico('close')}</button></div>
    <div class="chat-memory">
      <p class="small muted">Datos que le pediste recordar. Los usa en todas las conversaciones; «Nueva» no los borra.</p>
      ${ui.chatMemory.length ? `<ul class="chat-memory-list">${ui.chatMemory.map((item) => `<li><span class="grow">${esc(item.text)}</span>
        <button type="button" class="btn small" data-action="chat-memory-edit" data-id="${esc(item.id)}">Editar</button>
        <button type="button" class="btn icon ghost" data-action="chat-forget" data-id="${esc(item.id)}" aria-label="Olvidar: ${esc(item.text)}">${ico('trash')}</button></li>`).join('')}</ul>`
        : '<p class="inline-note">Aún no hay nada. Prueba con «recuerda que me pagan los 15 y los 30».</p>'}
      ${usage ? `<p class="small muted">Este mes: ${T.plural(usage.preguntas, 'pregunta', 'preguntas')} · ${number(usage.tokensEntrada + usage.tokensSalida)} tokens · ${number(Math.round(usage.segundos))} s de respuesta.</p>` : ''}
    </div>`;
  showDialog('credit');
}

async function chatDecision(el) {
  const { id, decision } = el.dataset;
  const message = ui.chat.find(m => m.draft?.id === id);
  if (!message || message.draftBusy || message.draftStatus) return;
  message.draftBusy = true;
  message.draftError = null;
  render();
  try {
    await ui.pendingChoice;
    const out = await api(`/api/ask/proposals/${id}/${decision}`, { method: 'POST', body: { cardChoices: message.cardChoices, amounts: message.amounts } });
    if (out.draft) message.draft = out.draft;
    message.draftStatus = decision === 'confirm' ? 'saved' : 'discarded';
  } catch (error) {
    message.draftError = error.message;
    try {
      const state = await api('/api/assistant');
      const stored = state.messages.find((m) => m.draft?.id === id);
      if (stored?.draftStatus) {
        message.draftStatus = stored.draftStatus;
        message.draft = stored.draft;
        message.draftError = null;
      } else if (!stored && error.status === 404) message.draftStatus = 'expired';
    } catch { /* Conserva el error y permite volver a consultar cuando haya conexión. */ }
  } finally {
    message.draftBusy = false;
    if (S && ui.view === 'asistente') render();
    else renderAssistantDrawer();
  }
  if (message.draftStatus === 'saved') {
    try { await reload(); } catch (error) { notify(error.message, { type: 'error' }); }
  }
}

async function openList(code) {
  ui.list = await api('/api/lists/' + code);
  if (!sharedCode) ui.view = 'listas';
  render();
}
const listApi = async (path, o) => { ui.list = { ...(await api(`/api/lists/${ui.list.code}${path}`, o)), baseCurrency: ui.list.baseCurrency, cloud: ui.list.cloud }; if (!sharedCode) S = await api('/api/state'); render(); };

// ---------- Deshacer ----------

async function deleteTransaction(id) {
  const t = S.transactions.find((x) => x.id === id);
  if (!t) return;
  const { undoToken } = await api('/api/transactions/' + id, { method: 'DELETE' });
  if (ui.txDetailId === id) ui.txDetailId = null;
  if ($('#dialog').open && $('[data-form="tx"]')?.dataset.id === id) $('#dialog').close();
  await reload();
  notify(T.txDeleted, { action: { label: T.undo, run: async () => {
    await api('/api/transactions/' + id + '/restore', { method: 'POST', body: { undoToken } });
    await reload();
    notify(T.restored);
  } } });
}

async function deleteTransfer(id) {
  const tr = (S.transfers || []).find((x) => x.id === id);
  if (!tr) return;
  const { undoToken } = await api('/api/transfers/' + id, { method: 'DELETE' });
  if (ui.trDetailId === id) ui.trDetailId = null;
  await reload();
  const restorable = (tr.external || accountById(tr.fromAccountId)) && accountById(tr.toAccountId);
  const payment = tr.kind === 'creditPayment';
  notify(payment ? 'Abono eliminado' : T.transferDeleted, restorable ? { action: { label: T.undo, run: async () => {
    await api('/api/transfers/' + id + '/restore', { method: 'POST', body: { undoToken } });
    await reload();
    notify(payment ? 'Abono restaurado' : T.transferRestored);
  } } } : {});
}

/** Deshace lo que se acaba de guardar desde Registrar (gastos, ingresos y transferencias). */
async function undoSaved(saved) {
  for (const item of [...saved].reverse()) {
    await api(item.toAccountId ? '/api/transfers/' + item.id : '/api/transactions/' + item.id, { method: 'DELETE' }).catch((e) => {
      if (e.status !== 404) throw e;
    });
  }
  await reload();
}

// ---------- Acciones ----------

async function fetchSettingsToken() {
  if (!loadedToken) {
    const { token } = await api('/api/settings/token');
    loadedToken = token || '';
  }
  return loadedToken;
}

const actions = {
  go(el) {
    const view = el.dataset.view;
    if (ui.view !== view) ui.prevView = ui.view;
    ui.view = view;
    ui.txDetailId = null;
    ui.trDetailId = null;
    ui.recurringDetailId = null;
    ui.creditCardId = null;
    ui.txLimit = 80;
    if (el.dataset.tab) ui.planTab = el.dataset.tab;
    if (el.dataset.section) ui.scrollTo = el.dataset.section;
    if (ui.view !== 'listas') ui.list = null;
    if ($('#dialog').open) $('#dialog').close();
    if ($('#assistant-drawer')?.open && view === 'asistente') $('#assistant-drawer').close();
    if (!el.dataset.section) scrollTo(0, 0);
    render();
    if (!el.dataset.section) $('#main').focus({ preventScroll: true });
  },
  'go-more'() { actions.go({ dataset: { view: 'mas' } }); },
  'ingest-sample'(el) {
    const form = $('#ingest-test-form');
    if (!form) return;
    form.elements.title.value = el.dataset.title || '';
    form.elements.text.value = el.dataset.text || '';
    if (form.elements.packageName) {
      form.elements.packageName.value = el.dataset.package || '';
      updateSelectButton(form.elements.packageName);
    }
    form.requestSubmit();
  },
  'assistant-open': openAssistantDrawer,
  'assistant-close'() { $('#assistant-drawer')?.close(); },
  'summary-month-step'(el) {
    const current = today().slice(0, 7);
    const baseMonth = ui.summaryMonth || current;
    const next = shiftMonth(baseMonth, Number(el.dataset.step));
    if (next <= current) {
      ui.summaryMonth = next === current ? '' : next;
      render();
    }
  },
  'summary-mode'(el) {
    ui.summaryMode = el.dataset.mode || 'month';
    render();
  },
  'tx-more'() {
    ui.txLimit = (ui.txLimit || 80) + 80;
    const box = $('#tx-list');
    if (box) box.innerHTML = txListHtml();
  },
  'search-clear'() {
    ui.filters.q = '';
    ui.txLimit = 80;
    const q = $('#q');
    if (q) {
      q.value = '';
      q.focus();
    }
    const clearBtn = $('#q-clear');
    if (clearBtn) clearBtn.hidden = true;
    const box = $('#tx-list');
    if (box) box.innerHTML = txListHtml();
    syncUrlState(true);
  },
  'credit-tab'(el) {
    ui.creditTab = el.dataset.tab || 'corte';
    render();
  },
  'credit-back'() {
    ui.creditCardId = null;
    render();
    scrollTo(0, 0);
  },
  analyze: () => analyze('manual'),
  'summary-privacy'() { ui.hideSummaryAmounts = !ui.hideSummaryAmounts; render(); $('[data-action="summary-privacy"]').focus({ preventScroll: true }); },
  capture: openRegister,
  'capture-smart': openCapture,
  'capture-hint'(el) {
    const box = $('#capture');
    if (!box) return;
    ui.captureText = box.value = el.dataset.text || '';
    saveDraft();
    setCaptureError('');
    box.focus();
  },
  async 'capture-undo'(el) {
    el.disabled = true;
    const saved = ui.lastSaved || [];
    try { await undoSaved(saved); } finally { el.disabled = false; }
    ui.lastSaved = null;
    if ($('#dialog').open) $('#dialog').close();
    notify(T.undone, { type: 'info' });
  },
  'capture-again'() {
    ui.preview = null;
    ui.captureText = '';
    saveDraft();
    openCapture();
  },
  'plan-tab'(el) {
    ui.planTab = el.dataset.tab;
    render();
    const target = $(`[data-action="plan-tab"][data-tab="${ui.planTab}"]`) || $('[data-action="plan-tab"]');
    target?.focus({ preventScroll: true });
  },
  'plan-back'() { ui.planTab = 'active'; render(); scrollTo(0, 0); },
  'plan-create': openPlanCreate,
  'plan-editor'(el) {
    const plan = el.dataset.id ? findPlan(el.dataset.id) : null;
    openPlanEditor(plan?.kind || el.dataset.kind, plan);
  },
  'plan-detail'(el) { openPlanDetail(findPlan(el.dataset.id)); },
  'plan-history'(el) {
    const plan = findPlan(el.dataset.id);
    const step = Number(el.dataset.step);
    const date = shiftDay(el.dataset.date, step);
    const range = plan.period === 'custom' ? limitOccurrence(plan, date) : periodBounds(plan.period, date);
    openPlanDetail(plan, range, step);
  },
  'plan-period-open': openPlanPeriod,
  'plan-period-close'() { $('#plan-period').close(); },
  'plan-period-choice'(el) {
    const form = el.form;
    form.elements.period.value = el.dataset.value;
    $('[data-custom-period]', form).hidden = el.dataset.value !== 'custom';
    form.querySelectorAll('[data-value]').forEach((button) => button.setAttribute('aria-pressed', String(button === el)));
    updatePlanPeriodPreview(form);
  },
  'plan-contribution'(el) {
    const plan = findPlan(el.dataset.id);
    $('#dialog').innerHTML = `<form class="tx-form plan-editor" data-form="plan-contribution" data-id="${esc(plan.id)}">
      ${planDialogHeader('Agregar aporte', 'plan-detail', plan.id)}
      <div class="tx-form-body">
        ${planAmountField('Monto del aporte', '', plan.currency)}
        <p class="inline-note">${ico('piggy')}<span>El aporte suma al avance de «${esc(plan.name)}». Tus saldos no cambian.</span></p>
      </div>
      <div class="tx-form-footer"><p class="form-error" role="alert"></p><button type="submit" class="btn primary block">Guardar aporte</button></div>
    </form>`;
    showDialog('transaction');
  },
  async 'plan-delete'(el) {
    const plan = findPlan(el.dataset.id);
    const copy = plan.kind === 'goal' ? T.confirm.goal(plan.name, plan.contributions.length) : T.confirm.plan(plan.category);
    if (!(await askConfirm(copy))) return;
    el.disabled = true;
    try {
      const legacy = plan.id.startsWith('legacy:');
      await api(legacy ? '/api/plans/legacy' : '/api/plans/' + plan.id, { method: 'DELETE', body: legacy ? { category: plan.category } : undefined });
      $('#dialog').close();
      await reload();
      toast(T.planDeleted);
    } finally { el.disabled = false; }
  },
  'filters-open': openFilters,
  'movement-type'(el) { ui.filters.type = el.dataset.type; render(); $(`[data-action="movement-type"][data-type="${el.dataset.type}"]`)?.focus({ preventScroll: true }); },
  'filters-clear'() { openFilters(null, emptyFilters()); },
  'filters-reset'() { ui.filters = { ...emptyFilters() }; render(); $('#q')?.focus({ preventScroll: true }); },
  'filter-remove'(el) {
    const f = ui.filters;
    const key = el.dataset.key;
    if (key === 'range') { f.from = ''; f.to = ''; } else if (key === 'amount') { f.min = ''; f.max = ''; } else f[key] = '';
    render();
    ($('.active-filters .chip') || $('[data-action="filters-open"]'))?.focus({ preventScroll: true });
  },
  'filter-choice'(el) {
    const group = el.closest('fieldset');
    const value = el.dataset.value;
    const field = $('input', group);
    field.value = value;
    group.querySelectorAll('[data-value]').forEach((btn) => btn.setAttribute('aria-pressed', String(btn === el)));
    if (field.name === 'period') {
      group.closest('form').querySelectorAll('[data-period]').forEach((panel) => { panel.hidden = panel.dataset.period !== value; });
    }
  },
  'choose-option'(el) { chooseOption(el.previousElementSibling); },
  'options-close'() { $('#option-sheet').close(); },
  'option-set'(el) {
    const target = optionsTarget;
    target.selectedIndex = Number(el.dataset.index);
    $('#option-sheet').close();
    target.dispatchEvent(new Event('change', { bubbles: true }));
  },
  'category-new'(el) { openCategory(el.dataset.fromOptions ? optionsTarget : null); },
  'category-close'() { $('#category-dialog').close(); },
  'appearance-open'(el) {
    const { icon, color } = el.form.elements;
    appearanceDraft = { form: el.form, tab: 'icon', icon: icon.value, color: color.value, query: '' };
    $('#appearance-sheet').innerHTML = `<section class="sheet-panel">
      <header class="sheet-head panel-head"><h2 id="appearance-title">Ícono y color</h2>
        <button type="button" class="btn icon" data-action="appearance-close" aria-label="Cerrar" autofocus>${ico('close')}</button></header>
      <div class="appearance-preview" id="appearance-preview"></div>
      <div class="appearance-tabs seg wide" role="group" aria-label="Apariencia de la categoría">
        <button type="button" data-action="appearance-tab" data-tab="icon">Ícono</button>
        <button type="button" data-action="appearance-tab" data-tab="color">Color</button>
      </div>
      <div class="sheet-search option-search">${ico('search')}<input type="search" id="icon-search" placeholder="Buscar ícono…" aria-label="Buscar ícono"></div>
      <div class="panel-body appearance-grid" id="appearance-grid"></div>
      <footer class="panel-footer"><button type="button" class="btn primary block" data-action="appearance-apply">Aplicar</button></footer>
    </section>`;
    renderAppearance();
    openSheet($('#appearance-sheet'));
  },
  'appearance-close'() { $('#appearance-sheet').close(); },
  'appearance-tab'(el) {
    appearanceDraft.tab = el.dataset.tab;
    renderAppearance();
  },
  'appearance-pick'(el) {
    appearanceDraft[appearanceDraft.tab] = el.dataset.value;
    renderAppearance();
    $('.appearance-choice[aria-pressed="true"]')?.focus({ preventScroll: true });
  },
  'appearance-apply'() {
    const { form, icon, color } = appearanceDraft;
    form.elements.icon.value = icon;
    form.elements.color.value = color;
    $('.category-preview', form).innerHTML = `${appearanceIcon(icon, color)} <span>Cambiar ícono y color</span>`;
    $('#appearance-sheet').close();
  },
  mic: toggleMic,
  new: (el) => openTxDialog(null, el.dataset.type),
  'transfer-new'() {
    if (S.accounts.length < 2) return notify('Crea otra cuenta para registrar una transferencia.', { type: 'info' });
    const fromId = S.settings.defaultAccountId;
    const toId = S.accounts.find((a) => a.id !== fromId)?.id;
    openFormDialog('Nueva transferencia', 'transfer', `<div class="fields dialog-fields">
      <label>Desde<select name="fromAccountId">${SEL}${accountOpts(fromId, cashAccounts())}</select></label>
      <label>Hacia<select name="toAccountId">${SEL}${accountOpts(toId)}</select></label>
      <label>Monto<input name="amount" ${moneyField()} required></label>
      <label>Moneda<select name="currency">${SEL}${currencyOpts(accountById(fromId)?.currency || base())}</select></label>
      <label>Fecha<input name="date" type="date" value="${today()}" required></label>
      <label>Descripción <span class="optional">(opcional)</span><input name="description" maxlength="120" placeholder="Ahorro del mes"></label>
    </div>
    <p class="inline-note">${ico('transfer')}<span>Una transferencia mueve saldo entre tus cuentas. No cuenta como gasto ni como ingreso.</span></p>`, 'Guardar transferencia', true);
  },
  'date-open'(el) {
    dateTarget = el.previousElementSibling;
    const selected = dateTarget.dataset.creditDay ? creditCalendarDate(dateTarget.value) : dateTarget.value || today();
    dateSelection = { selected, month: selected.slice(0, 7) };
    renderDatePicker();
    const picker = $('#date-picker');
    openSheet(picker);
    $('.date-day[aria-pressed="true"]', picker)?.focus();
  },
  'date-select'(el) {
    const date = el.dataset.date;
    selectDate(date, `.${el.className}[data-date="${date}"]`);
  },
  'date-step-day'(el) {
    const step = el.dataset.step;
    selectDate(shiftDay(dateSelection.selected, +step), `[data-action="date-step-day"][data-step="${step}"]`);
  },
  'date-month'(el) {
    const step = el.dataset.step;
    dateSelection.month = shiftMonth(dateSelection.month, +step);
    renderDatePicker(`[data-action="date-month"][data-step="${step}"]`);
  },
  'date-cancel'() { $('#date-picker').close(); },
  'date-clear'() { applyDate(''); },
  'date-confirm'() { applyDate(dateSelection.selected); },
  detail(el) {
    const id = el.dataset.id;
    if (ui.view === 'movimientos' && desktopSplit.matches && !ui.creditCardId && !ui.txDetailId && !ui.trDetailId && el.closest('.movements-master')) {
      ui.inlineSelectedKind = 'tx';
      ui.inlineSelectedId = id;
      $$('.movements-master .tx.is-selected').forEach((row) => row.classList.remove('is-selected'));
      el.classList.add('is-selected');
      const aside = $('#movements-aside');
      const tx = S.transactions.find((t) => t.id === id);
      if (aside && tx) aside.innerHTML = viewTxDetail(tx, { inline: true });
      return;
    }
    ui.trDetailId = null;
    ui.txDetailId = id;
    render();
    scrollTo(0, 0);
  },
  'tr-detail'(el) {
    const id = el.dataset.id;
    if (ui.view === 'movimientos' && desktopSplit.matches && !ui.creditCardId && !ui.txDetailId && !ui.trDetailId && el.closest('.movements-master')) {
      ui.inlineSelectedKind = 'tr';
      ui.inlineSelectedId = id;
      $$('.movements-master .tx.is-selected').forEach((row) => row.classList.remove('is-selected'));
      el.classList.add('is-selected');
      const aside = $('#movements-aside');
      const tr = (S.transfers || []).find((t) => t.id === id);
      if (aside && tr) aside.innerHTML = viewTransferDetail(tr, { inline: true });
      return;
    }
    ui.txDetailId = null;
    ui.trDetailId = id;
    render();
    scrollTo(0, 0);
  },
  'detail-back'() {
    ui.txDetailId = null;
    ui.trDetailId = null;
    if (ui.returnToCardId) {
      ui.creditCardId = ui.returnToCardId;
      ui.returnToCardId = null;
    }
    render();
  },
  'detail-hide'() {
    ui.hideDetailAmount = !ui.hideDetailAmount;
    if (ui.view === 'movimientos' && desktopSplit.matches && !ui.txDetailId && !ui.trDetailId) {
      const box = $('#tx-list');
      if (box) box.innerHTML = txListHtml();
      return;
    }
    render();
  },
  edit(el) { openTxDialog(S.transactions.find((t) => t.id === el.dataset.id)); },
  close() { $('#dialog').close(); },
  'tx-del': (el) => deleteTransaction(el.dataset.id || el.closest('form')?.dataset.id),
  'tr-del': (el) => deleteTransfer(el.dataset.id),
  'pv-type'(el) {
    syncPreview();
    const it = ui.preview[+el.dataset.i];
    it.type = el.dataset.type;
    if (it.type === 'transfer') {
      if (!it.fromAccountId && it.toAccountId !== S.settings.defaultAccountId) {
        it.fromAccountId = S.settings.defaultAccountId;
      }
      it.toAccountId ||= S.accounts.find((a) => a.id !== it.fromAccountId)?.id || '';
      if (!it.description) it.description = 'Transferencia';
    } else {
      if (it.type === 'income' && accountById(it.accountId)?.type === 'credito') {
        it.accountId = S.settings.defaultAccountId || '';
      }
      if (!S.categories[it.type].includes(it.category)) {
        const fallback = it.type === 'income' ? 'Otros ingresos' : 'Otros';
        it.category = S.categories[it.type].includes(fallback) ? fallback : S.categories[it.type].at(-1);
      }
    }
    renderPreview();
  },
  async 'pv-remove'(el) {
    syncPreview();
    const row = el.closest('.preview-item');
    await motion(row, { opacity: [1, 0], height: [`${row.offsetHeight}px`, '0px'], marginTop: 0 }, { duration: 0.2 })?.finished;
    ui.preview.splice(+el.dataset.i, 1);
    if (!ui.preview.length) {
      ui.preview = null;
      $('#capture-steps').innerHTML = captureSteps(1);
    }
    renderPreview();
  },
  'pv-cancel'() {
    ui.preview = null;
    renderPreview(false);
    $('#capture-steps').innerHTML = captureSteps(1);
    $('#capture')?.focus();
  },
  async 'pv-save'(el) {
    if (el.disabled) return;
    const invalidField = $('.preview-item input:invalid');
    if (invalidField) {
      invalidField.closest('details').open = true;
      invalidField.reportValidity();
      return;
    }
    syncPreview();
    const error = $('.preview-error');
    error.textContent = '';
    const missing = ui.preview.find((it) => it.creditAction === 'purchase' && !it.accountId
      || it.creditAction === 'payment' && (!it.toAccountId || !it.fromAccountId));
    if (missing) {
      error.textContent = creditAccounts().length ? T.pickCard : T.noCards;
      return;
    }
    const missingTransferIdx = ui.preview.findIndex((it) => it.type === 'transfer' && (!it.fromAccountId || !it.toAccountId));
    if (missingTransferIdx !== -1) {
      const row = $(`.preview-item[data-i="${missingTransferIdx}"]`);
      if (row) row.open = true;
      error.textContent = 'Elige la cuenta de origen y el destino de cada transferencia.';
      return;
    }
    el.disabled = true;
    el.classList.add('is-busy');
    const before = new Map((S.accounts || []).map((a) => [a.id, a.type === 'credito' ? a.creditStatus?.available ?? 0 : a.balance]));
    let saved;
    try {
      ({ saved } = await api('/api/transactions', { method: 'POST', body: { items: ui.preview, source: captureSource } }));
    } catch (e) {
      el.disabled = false;
      el.classList.remove('is-busy');
      if (error.isConnected) error.textContent = e.message;
      else throw e;
      return;
    }
    ui.preview = null;
    ui.captureText = '';
    saveDraft();
    await reload();
    if ($('#dialog').open && $('#preview')) showCaptureDone(saved, before);
    else toast(T.saved(saved.length), { action: { label: T.undo, run: () => undoSaved(saved) } });
    warnOverLimit(saved.map((tx) => tx.accountId));
  },
  'filter-cat'(el) {
    if (!S.categories.expense.includes(el.dataset.cat)) return;
    const month = ui.summaryMode === 'month' ? (ui.summaryMonth || today().slice(0, 7)) : '';
    ui.filters = { ...emptyFilters(), type: 'expense', category: el.dataset.cat, month };
    ui.view = 'movimientos';
    ui.txLimit = 80;
    render();
    scrollTo(0, 0);
  },
  import() { $('#csv-file').click(); },
  async logout() { await api('/api/session/logout', { method: 'POST' }); location.reload(); },
  async demo() { await api('/api/demo', { method: 'POST' }); await reload(); toast(T.demoLoaded); },
  async reset() {
    if (!(await askConfirm(T.confirm.reset()))) return;
    await api('/api/reset', { method: 'POST' }); await reload(); toast(T.resetDone);
  },
  async theme(el) { await api('/api/settings', { method: 'PUT', body: { theme: el.dataset.theme } }); await reload(); },
  async 'token-show'(el) {
    const i = $('#token');
    if (!i) return;
    const show = i.type === 'password';
    if (!show) {
      loadedToken = '';
      i.value = MASKED_TOKEN;
      i.type = 'password';
      el.setAttribute('aria-pressed', 'false');
      el.innerHTML = `${ico('eye')} Ver`;
      return;
    }
    el.disabled = true;
    try {
      const token = await fetchSettingsToken();
      if (!i.isConnected) return;
      i.value = token;
      i.type = 'text';
      el.setAttribute('aria-pressed', 'true');
      el.innerHTML = `${ico('eyeOff')} Ocultar`;
    } finally {
      if (el.isConnected) el.disabled = false;
    }
  },
  async 'notification-dismiss'(el) {
    await api('/api/notification-reviews/' + el.dataset.id, { method: 'DELETE' });
    await reload();
    toast('Aviso descartado');
  },
  async 'token-copy'(el) {
    el.disabled = true;
    try {
      const token = await fetchSettingsToken();
      try { await navigator.clipboard.writeText(token); toast(T.tokenCopied); } catch { showCopySheet('Copia tu token', token); }
    } finally {
      if (el.isConnected) el.disabled = false;
    }
  },
  async 'token-regen'() {
    if (!(await askConfirm(T.confirm.token()))) return;
    loadedToken = '';
    await api('/api/settings', { method: 'PUT', body: { regenerateToken: true } }); await reload(); toast(T.tokenNew);
  },
  'rec-new': () => openRecurringDialog(),
  'rec-edit'(el) {
    const rule = S.recurring.find((r) => r.id === el.dataset.id);
    if (rule) openRecurringDialog(rule);
  },
  'rec-detail'(el) {
    ui.view = 'plan';
    ui.planTab = 'recurrentes';
    ui.recurringDetailId = el.dataset.id;
    render();
    scrollTo(0, 0);
    $('#main').focus({ preventScroll: true });
  },
  'rec-back'() {
    ui.recurringDetailId = null;
    render();
    scrollTo(0, 0);
  },
  async 'rec-pay'(el) {
    el.disabled = true;
    try {
      const { transaction } = await api('/api/recurring/' + el.dataset.id + '/payments', {
        method: 'POST', body: { dueDate: el.dataset.date, date: today() },
      });
      await reload();
      toast(transaction.type === 'income' ? 'Ingreso registrado' : 'Pago registrado');
    } catch (error) {
      if (error.status === 409) await reload();
      throw error;
    } finally {
      el.disabled = false;
    }
  },
  async 'rec-toggle'(el) {
    const active = el.dataset.active !== 'true';
    await api('/api/recurring/' + el.dataset.id, { method: 'PUT', body: { active } });
    await reload();
    notify(active ? 'Recurrente reanudado' : 'Recurrente en pausa', { type: 'info' });
  },
  async 'rec-del'(el) {
    const rule = S.recurring.find((r) => r.id === el.dataset.id);
    if (!rule || !(await askConfirm(T.confirm.recurring(rule.description)))) return;
    await api('/api/recurring/' + rule.id, { method: 'DELETE' });
    if (ui.recurringDetailId === rule.id) ui.recurringDetailId = null;
    await reload();
    toast(T.recurringDeleted);
  },
  'acc-new': () => openAccountDialog(),
  'acc-edit': (el) => openAccountDialog(accountById(el.dataset.id)),
  'credit-new': () => openCreditEditor(),
  'credit-detail': (el) => openCreditDetail(accountById(el.dataset.id)),
  'credit-purchase': (el) => openTxDialog(null, 'expense', accountById(el.dataset.id)),
  'credit-refund'(el) {
    const tx = S.transactions.find((item) => item.id === el.dataset.id);
    openFormDialog('Registrar devolución', 'credit-refund', `<div class="fields dialog-fields"><input type="hidden" name="purchaseId" value="${esc(tx.id)}">
      ${creditAmountInput(`Monto en ${esc(tx.currency)}`, 'amount', Number(el.dataset.remaining), true)}
      <label>Fecha de devolución<input type="date" name="date" value="${today()}" min="${esc(tx.date)}" max="${today()}" required></label></div>`, 'Guardar devolución');
  },
  'credit-movement'(el) {
    if ($('#dialog').open) $('#dialog').close();
    ui.returnToCardId = ui.creditCardId;
    ui.creditCardId = null;
    ui.txDetailId = el.dataset.kind === 'tx' ? el.dataset.id : null;
    ui.trDetailId = el.dataset.kind === 'transfer' ? el.dataset.id : null;
    render();
    scrollTo(0, 0);
  },
  'credit-edit': (el) => openCreditEditor(accountById(el.dataset.id)),
  'credit-statement': (el) => openCreditStatement(accountById(el.dataset.id), el.dataset.fresh === 'true', el.dataset.cut),
  'credit-payment': (el) => openCreditPayment(accountById(el.dataset.id), el.dataset.cut),
  async 'credit-del'(el) {
    const card = accountById(el.dataset.id);
    if (!card) return;
    const n = S.transactions.filter((t) => t.accountId === card.id).length;
    if (!(await askConfirm(T.confirm.card(card.name, n)))) return;
    await api('/api/accounts/' + card.id, { method: 'DELETE' });
    $('#dialog').close(); await reload(); toast(T.cardDeleted);
  },
  async 'acc-del'(el) {
    const acc = accountById(el.closest('form').dataset.id);
    if (!acc) return;
    const n = S.transactions.filter((t) => t.accountId === acc.id).length;
    if (!(await askConfirm(T.confirm.account(acc.name, n)))) return;
    await api('/api/accounts/' + acc.id, { method: 'DELETE' });
    $('#dialog').close(); await reload(); toast(T.accountDeleted);
  },
  async 'cat-del'(el) {
    const { type, name } = el.dataset;
    if (!(await askConfirm(T.confirm.category(name, type)))) return;
    await api('/api/categories', { method: 'DELETE', body: { type, name } });
    await reload();
    toast(T.categoryDeleted);
  },
  'list-open': (el) => openList(el.dataset.code),
  'list-new': openListDialog,
  'list-expense-new': openListExpenseDialog,
  'list-member-new': () => openFormDialog('Agregar persona', 'list-member',
    '<label>Nombre<input name="name" placeholder="Nombre de la persona" required maxlength="40"></label>', 'Agregar persona'),
  'list-back'() { ui.list = null; render(); },
  async 'list-share'() {
    const link = `${location.origin}/?lista=${ui.list.code}`;
    const isCloud = Boolean(S?.cloud || ui.list?.cloud);
    const msg = isCloud
      ? `${T.linkCopied}. En modo en línea requiere la sesión del propietario para abrirse.`
      : `${T.linkCopied}. Funciona para quien pueda abrir esta dirección.`;
    try { await navigator.clipboard.writeText(link); toast(msg); } catch { showCopySheet(isCloud ? 'Enlace privado (requiere sesión del propietario)' : 'Comparte esta lista', link); }
  },
  async 'list-del'() {
    if (!(await askConfirm(T.confirm.list(ui.list.name)))) return;
    await api('/api/lists/' + ui.list.code, { method: 'DELETE' }); ui.list = null; await reload(); toast(T.listDeleted);
  },
  async 'list-settle'(el) {
    if (el.disabled) return;
    el.disabled = true;
    el.classList.add('is-busy');
    try {
      await listApi('/expenses', {
        method: 'POST',
        body: { description: 'Pago', amount: +el.dataset.amount, paidBy: el.dataset.from, participants: [el.dataset.to], settlement: true },
      });
    } finally {
      if (el.isConnected) {
        el.disabled = false;
        el.classList.remove('is-busy');
      }
    }
  },
  'list-exp-del': (el) => listApi('/expenses/' + el.dataset.id, { method: 'DELETE' }),
  ask: (el) => ask(el.dataset.q),
  'chat-back'() { ui.view = ui.prevView && ui.prevView !== 'asistente' ? ui.prevView : 'inicio'; render(); scrollTo(0, 0); },
  async 'chat-clear'() {
    if (ui.asking) return;
    applyChatState(await api('/api/assistant/messages', { method: 'DELETE' }));
    render();
  },
  'chat-memory': openChatMemory,
  'chat-memory-edit'(el) {
    const item = ui.chatMemory.find((entry) => entry.id === el.dataset.id);
    if (!item) return;
    $('#dialog').innerHTML = `<form class="sheet-form" data-form="chat-memory-edit" data-id="${esc(item.id)}"><h2 id="dialog-title">Editar preferencia</h2>
      <label>Preferencia<input name="text" minlength="3" maxlength="200" value="${esc(item.text)}" required autofocus></label>
      <p class="form-error" role="alert"></p><div class="row"><button type="button" class="btn ghost" data-action="chat-memory">Volver</button>
      <button class="btn primary" type="submit">Guardar preferencia</button></div></form>`;
    showDialog('credit');
  },
  async 'chat-forget'(el) {
    applyChatState(await api(`/api/assistant/memory/${el.dataset.id}`, { method: 'DELETE' }));
    openChatMemory();
  },
  'chat-decision': chatDecision,
  async 'chat-card'(el) {
    const message = ui.chat.find((m) => m.draft?.id === el.dataset.id);
    if (!message || message.draftBusy || message.draftStatus) return;
    (message.cardChoices ||= {})[el.dataset.index] = el.dataset.card;
    render();
    document.querySelector(`[data-action="chat-card"][data-id="${CSS.escape(el.dataset.id)}"][data-index="${el.dataset.index}"][aria-pressed="true"]`)?.focus({ preventScroll: true });
    const storeSelection = () => api(`/api/ask/proposals/${el.dataset.id}/select`, { method: 'POST', body: { index: Number(el.dataset.index), choice: el.dataset.card } });
    const request = Promise.resolve(ui.pendingChoice).then(storeSelection, storeSelection);
    ui.pendingChoice = request;
    try { await request; } finally { if (ui.pendingChoice === request) ui.pendingChoice = null; }
  },
};

const movementRequestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

const forms = {
  async 'chat-memory-edit'(data, form) {
    applyChatState(await api(`/api/assistant/memory/${form.dataset.id}`, { method: 'PUT', body: { text: data.text } }));
    openChatMemory();
  },
  filters(data, form) {
    const { period, historyMonth, from, to, min, max, ...rest } = data;
    const range = period === 'custom';
    const error = $('.form-error', form);
    if (range && from && to && from > to) {
      error.textContent = T.rangeOrder;
      return;
    }
    if (min !== '' && max !== '' && Number(min) > Number(max)) {
      error.textContent = T.amountOrder;
      return;
    }
    const month = range ? '' : period === 'history' ? historyMonth || '' : period;
    ui.filters = { ...emptyFilters(), ...rest, q: ui.filters.q, month, from: range ? from : '', to: range ? to : '', min, max };
    $('#dialog').close();
    render();
    $('[data-action="filters-open"]').focus({ preventScroll: true });
  },
  async tx(data, form) {
    const id = form.dataset.id;
    const submit = $('button[type="submit"]', form);
    const error = $('.form-error', form);
    if (submit.disabled) return;
    form.dataset.saving = 'true';
    submit.disabled = true;
    error.textContent = '';
    const { repeat, ...movement } = data;
    movement.installments ||= 1;
    submit.classList.add('is-busy');
    try {
      const out = await api(id ? '/api/transactions/' + id : '/api/transactions', { method: id ? 'PUT' : 'POST', body: movement });
      const saved = out.saved || [];
      const open = form.isConnected && $('#dialog').open;
      // Desde el panel de una tarjeta se regresa a la tarjeta donde quedó la compra (aunque se haya elegido otra)
      const backToCard = open && !id && !repeat && form.dataset.card && accountById(movement.accountId)?.type === 'credito';
      if (open && !backToCard) {
        if (!id && repeat) {
          openTxDialog(null, movement.type, form.dataset.card ? accountById(form.dataset.card) : null);
          $('[data-form="tx"]').elements.repeat.checked = true;
        } else $('#dialog').close();
      }
      await reload();
      if (backToCard && $('#dialog').open) openCreditDetail(accountById(movement.accountId), { highlight: saved[0]?.id });
      if (id) toast('Cambios guardados');
      else toast(T.savedOne, { action: { label: T.undo, run: () => undoSaved(saved) } });
      warnOverLimit([movement.accountId]);
    } catch (e) {
      if (form.isConnected && $('#dialog').open) error.textContent = e.message;
      else throw e;
    } finally {
      delete form.dataset.saving;
      submit.classList.remove('is-busy');
      syncTxSubmit(form);
    }
  },
  async transfer(data, form) {
    const submit = $('button[type="submit"]', form);
    const error = $('.form-error', form);
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      const tr = await api('/api/transfers', { method: 'POST', body: data });
      if (form.isConnected) $('#dialog').close();
      await reload();
      toast(T.transferSaved, { action: { label: T.undo, run: () => undoSaved([tr]) } });
    } catch (e) {
      if (form.isConnected && $('#dialog').open) error.textContent = e.message;
      else throw e;
    } finally { submit.disabled = false; }
  },
  'plan-period'(data, form) {
    const { start, end } = planPeriodRange(form);
    if (!start || !end || start > end) {
      $('.form-error', form).textContent = 'Elige una fecha inicial igual o anterior a la final.';
      return;
    }
    const editor = $('[data-form="plan"]');
    editor.elements.period.value = data.period;
    editor.elements.start.value = start;
    editor.elements.end.value = end;
    $('[data-plan-period-label]', editor).textContent = PLAN_PERIODS[data.period];
    $('[data-plan-range-label]', editor).textContent = planRangeLabel('custom', { start, end });
    $('#plan-period').close();
  },
  async plan(data, form) {
    const id = form.dataset.id;
    const legacy = id.startsWith('legacy:');
    const edit = id && !legacy;
    await saveSheetForm(form, () => api(edit ? '/api/plans/' + id : '/api/plans', {
      method: edit ? 'PUT' : 'POST',
      body: { ...data, repeat: Boolean(data.repeat), ...(legacy ? { legacyCategory: id.slice(7) } : {}) },
    }), (plan, open) => {
      if (legacy) delete S.budgets[id.slice(7)];
      S.plans = [plan, ...(S.plans || []).filter((existing) => existing.id !== plan.id)];
      ui.planTab = findPlan(plan.id).complete ? 'complete' : 'active';
      if (open) $('#dialog').close();
      render();
      toast(T.planSaved);
    });
  },
  async 'plan-contribution'(data, form) {
    const id = form.dataset.id;
    await saveSheetForm(form, () => api(`/api/plans/${id}/contributions`, { method: 'POST', body: data }), (updated, open) => {
      S.plans = (S.plans || []).map((plan) => plan.id === id ? updated : plan);
      const plan = findPlan(id);
      ui.planTab = plan.complete ? 'complete' : 'active';
      render();
      if (open) openPlanDetail(plan);
      else toast(T.contributionSaved);
      if (open && plan.complete) notify(`¡Meta cumplida! Completaste «${plan.name}».`, { type: 'success' });
    });
  },
  async recurring(data, form) {
    const id = form.dataset.id;
    if (id) data.expectedNextDate = form.dataset.nextDate;
    await saveSheetForm(form, () => api(id ? '/api/recurring/' + id : '/api/recurring', {
      method: id ? 'PUT' : 'POST', body: data,
    }), async (_rule, open) => {
      if (open) $('#dialog').close();
      await reload();
      toast(id ? 'Recurrente actualizado' : T.recurringSaved);
    });
  },
  async 'credit-card'(data, form) {
    const id = form.dataset.id;
    await saveSheetForm(form, async () => {
      if (!data.cutDay || !data.payDay) throw new Error(T.pickDays);
      try {
        return await api(id ? '/api/credit-cards/' + id : '/api/credit-cards', { method: id ? 'PUT' : 'POST', body: data });
      } catch (error) {
        if (!id && error.status === 409) {
          const existing = S.accounts.find((account) => searchKey(account.name) === searchKey(data.name.trim()));
          if (canConfigureCredit(existing)) throw new Error(`Ya tienes la cuenta «${existing.name}». Ábrela en Cuentas y tarjetas y elige «Configurar como tarjeta de crédito».`);
        }
        throw error;
      }
    }, (card, open) => { updateCreditCard(card, open); toast(T.cardSaved); });
  },
  async 'credit-statement'(data, form) {
    await saveSheetForm(form, () => api(`/api/accounts/${form.dataset.id}/statement`, { method: 'PUT', body: data }),
      (card, open) => { updateCreditCard(card, open); toast(T.statementSaved); });
  },
  async 'credit-refund'(data, form) {
    data.requestId = form.dataset.requestId ||= movementRequestId();
    await saveSheetForm(form, () => api(`/api/transactions/${data.purchaseId}/refunds`, { method: 'POST', body: data }), async (refund, open) => {
      if (open) $('#dialog').close();
      ui.txDetailId = refund.id;
      await reload();
      toast('Devolución registrada');
    });
  },
  async 'credit-payment'(data, form) {
    const card = accountById(form.dataset.id);
    if (data.fromAccountId === '__external__') {
      form.dataset.requestId ||= movementRequestId();
      data.requestId = form.dataset.requestId;
      data.includedInInitialDebt = Boolean(data.includedInInitialDebt);
    }
    await saveSheetForm(form, () => api('/api/transfers', {
      method: 'POST', body: { ...data, creditAction: 'payment', toAccountId: card.id, currency: card.currency },
    }), async (_payment, open) => {
      if (open) $('#dialog').close();
      await reload();
      toast(T.paymentSaved);
      if (open && !$('#dialog').open) openCreditDetail(accountById(card.id));
    });
  },
  async account(data, form) {
    const id = form.dataset.id;
    const body = { ...data, isDefault: Boolean(form.elements.isDefault?.checked) };
    await saveSheetForm(
      form,
      () => api(id ? '/api/accounts/' + id : '/api/accounts', { method: id ? 'PUT' : 'POST', body }),
      async (_, open) => {
        if (open) $('#dialog').close();
        await reload();
        toast(T.accountSaved);
      },
    );
  },
  async category(data, form) {
    const submit = $('button[type="submit"]', form);
    const error = $('.form-error', form);
    const select = categoryTarget;
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      const out = await api('/api/categories', { method: 'POST', body: data });
      S.categories = out.categories;
      S.customCategories = out.customCategories;
      S.settings.categoryAppearance = out.categoryAppearance;
      const sheet = $('#category-dialog');
      if (sheet.open && form.isConnected) sheet.close();
      if (select?.isConnected) {
        const name = data.name.trim();
        const option = new Option(name, name, false, true);
        option.dataset.categoryType = data.type;
        select.add(option);
        select.value = name;
        if ($('#option-sheet').open) $('#option-sheet').close();
        select.dispatchEvent(new Event('change', { bubbles: true }));
        select.nextElementSibling.focus({ preventScroll: true });
      } else if (!select && ui.view === 'ajustes') render();
      toast(T.categorySaved);
    } catch (e) {
      if (form.isConnected && $('#category-dialog').open) error.textContent = e.message;
      else throw e;
    } finally { submit.disabled = false; }
  },
  async 'list-new'(data) {
    const list = await api('/api/lists', { method: 'POST', body: { name: data.name, members: data.members.split(',') } });
    $('#dialog').close();
    S = await api('/api/state');
    await openList(list.code);
  },
  async 'list-expense'(data, form) {
    const participants = [...form.querySelectorAll('[name=p]:checked')].map((c) => c.value);
    await listApi('/expenses', { method: 'POST', body: { ...data, participants } });
    $('#dialog').close();
  },
  async 'list-member'(data) {
    await listApi('/members', { method: 'POST', body: data });
    $('#dialog').close();
  },
  ask: (data) => ask(data.question),
  async profile(data, form) {
    const button = $('button', form);
    button.disabled = true;
    try {
      S.settings = await api('/api/settings', { method: 'PUT', body: { userName: data.userName || '' } });
      toast(T.nameSaved);
    } finally { button.disabled = false; }
  },
  async convert(data) {
    const out = await api(`/api/convert?amount=${encodeURIComponent(data.amount)}&from=${data.from}`);
    $('#convert-out').textContent = `${money(out.amount, out.from)} = ${money(out.result, out.to)}${out.live ? '' : ' · con tasa de referencia'}`;
  },
  async 'notification-review'(data, form) {
    await api('/api/notification-reviews/' + form.dataset.id, { method: 'POST', body: { cardId: data.cardId } });
    await reload();
    toast('Movimiento registrado');
  },
  async 'ingest-test'(data, form) {
    const btn = $('button[type="submit"]', form);
    const outBox = $('#ingest-test-out');
    if (!outBox) return;
    btn.disabled = true;
    btn.classList.add('is-busy');
    try {
      const res = await api('/api/ingest/test', { method: 'POST', body: { title: data.title, text: data.text, packageName: data.packageName } });
      outBox.hidden = false;
      if (res.ignored || !res.items?.length) {
        outBox.innerHTML = `<p class="inline-note">${ico('info')}<span><strong>Notificación ignorada:</strong> No informa un movimiento real de dinero (código OTP, publicidad o alerta informativa).</span></p>`;
        return;
      }
      // El probador valida igual que el registro real: si el aviso no se podría guardar, lo dice antes de mostrar la lectura
      const failure = res.pendingReview ? '<p class="inline-note">El aviso quedaría pendiente hasta que elijas la tarjeta.</p>'
        : res.error ? `<p class="inline-alert bad">${ico('error')}<span><strong>No se registraría:</strong> ${esc(res.error)}</span></p>` : '';
      outBox.innerHTML = failure + res.items.map((item) => {
        const isInc = item.type === 'income';
        const isPay = item.creditAction === 'payment';
        const isTransfer = item.type === 'transfer' && !isPay;
        const kindLabel = isPay ? 'Abono a tarjeta' : isTransfer ? 'Transferencia' : isInc ? 'Ingreso' : 'Gasto';
        const accountLabel = (isPay || isTransfer)
          ? `${item.fromAccountName || 'Cuenta predeterminada'} → ${item.toAccountName || 'Destino'}`
          : (item.accountName || 'Sin cuenta');
        return `<div class="ingest-item">
          <div class="row between">
            <strong>${esc(item.description || kindLabel)}</strong>
            <strong class="num ${isInc ? 'pos' : isPay || isTransfer ? '' : 'out'}">${isInc ? '+' : isPay || isTransfer ? '' : '−'} ${safeMoney(item.amount, item.currency)}</strong>
          </div>
          <div class="chips">
            <span class="chip">${esc(kindLabel)}</span>
            ${item.recurringDescription ? `<span class="chip">${ico('repeat')} Paga el recurrente «${esc(item.recurringDescription)}»</span>` : ''}
            ${item.category ? `<span class="chip">${esc(item.category)}</span>` : ''}
            <span class="chip">${esc(accountLabel)}</span>
            ${item.installments > 1 ? `<span class="chip">${T.plural(item.installments, 'cuota', 'cuotas')}</span>` : ''}
          </div>
        </div>`;
      }).join('');
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-busy');
    }
  },
};

// ---------- Eventos ----------

const mobileNav = matchMedia('(max-width: 860px)');
const nav = $('#nav');
let navScrollAnchor = Math.max(0, scrollY);

mobileNav.addEventListener('change', () => {
  navScrollAnchor = Math.max(0, scrollY);
  nav.classList.remove('is-compact');
});

window.addEventListener('scroll', () => {
  document.body.classList.toggle('is-scrolled', scrollY > 8);
  if (!mobileNav.matches) return;
  const page = document.scrollingElement;
  const bottom = Math.max(0, page.scrollHeight - page.clientHeight);
  const position = Math.min(bottom, Math.max(0, scrollY));
  if (position <= 24) {
    navScrollAnchor = position;
    nav.classList.remove('is-compact');
    return;
  }
  const delta = position - navScrollAnchor;
  if (Math.abs(delta) < 10) return;
  navScrollAnchor = position;
  nav.classList.toggle('is-compact', delta > 0);
}, { passive: true });

let suppressClick = false;
document.addEventListener('click', (e) => {
  if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); return; }
  const el = e.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  if (el.tagName === 'BUTTON' && el.type === 'submit' && el.closest('form')) e.preventDefault();
  run(() => actions[el.dataset.action](el));
}, true);

document.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  // Si el formulario tiene dónde mostrarlo, el error queda junto a los campos y la hoja no se cierra
  run(async () => {
    const error = $('.form-error', form);
    try { await forms[form.dataset.form](formData(form), form); } catch (err) {
      if (!error || !form.isConnected || err.status === 401) throw err;
      error.textContent = userMessage(err);
      error.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    }
  });
});

/** El botón Guardar dice por qué está desactivado en vez de quedar gris sin explicación. */
function syncTxSubmit(form) {
  const submit = $('button[type="submit"]', form);
  if (!submit) return;
  const valid = form.elements.amount.validity.valid && form.elements.amount.value !== '';
  submit.disabled = Boolean(form.dataset.saving) || !valid;
  submit.textContent = valid ? submit.dataset.readyLabel : T.saveNeedsAmount;
}

// Borrador del registro inteligente: se conserva aunque se cierre la app o se pierda la conexión.
const DRAFT_KEY = 'bolsillo-borrador';
function saveDraft() {
  try {
    if (ui.captureText.trim()) localStorage.setItem(DRAFT_KEY, ui.captureText);
    else localStorage.removeItem(DRAFT_KEY);
  } catch { /* sin almacenamiento */ }
}
try { ui.captureText = localStorage.getItem(DRAFT_KEY) || ''; } catch { /* sin almacenamiento */ }

let searchTimer = 0;
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.matches('[data-grouped-amount]')) syncGroupedAmount(t);
  if (t.matches('[data-edit-amount]')) {
    const message = ui.chat.find((m) => m.draft?.id === t.dataset.id);
    if (message) (message.amounts ||= {})[t.dataset.index] = amountNumber(t.value);
  }
  if (t.id === 'capture') { ui.captureText = t.value; saveDraft(); setCaptureError(''); }
  if (t.id === 'q') {
    ui.filters.q = t.value;
    ui.txLimit = 80;
    const clearBtn = $('#q-clear');
    if (clearBtn) clearBtn.hidden = !t.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const box = $('#tx-list');
      if (box) box.innerHTML = txListHtml();
      syncUrlState(true);
    }, 120);
  }
  if (t.id === 'more-q') filterMore(t.value);
  if (t.form?.dataset.form === 'plan') updatePlanSave(t.form);
  if (t.id === 'option-search') renderOptions(t.value);
  if (t.id === 'icon-search') {
    appearanceDraft.query = t.value;
    renderAppearance();
  }
  if (t.name === 'amount' && t.form?.dataset.form === 'tx') syncTxSubmit(t.form);
  if (['amount', 'installments'].includes(t.name) && t.form?.dataset.form === 'tx') updateInstallmentHint(t.form);
});

document.addEventListener('focusin', (e) => {
  if (e.target.matches?.('[data-select-on-focus]')) e.target.select();
});

// El error del monto aparece al salir del campo, no mientras se escribe el primer dígito
document.addEventListener('focusout', (e) => {
  const t = e.target;
  if (!t.matches?.('[data-grouped-amount]')) return;
  // Al elegir la cuenta primero, el botón de guardar ya indica que falta el monto.
  if (t.form?.dataset.form === 'tx' && !t.value && !t.dataset.touched) return;
  t.dataset.touched = 'true';
  syncGroupedAmount(t);
});

document.addEventListener('beforeinput', (e) => {
  const input = e.target;
  if (!input.matches?.('[data-grouped-amount]') || input.selectionStart !== input.selectionEnd) return;
  const caret = input.selectionStart;
  if (e.inputType === 'deleteContentForward' && input.value[caret] === '.') input.setSelectionRange(caret, caret + 2);
  if (e.inputType === 'deleteContentBackward' && input.value[caret - 1] === '.') input.setSelectionRange(Math.max(0, caret - 2), caret);
});

document.addEventListener('paste', (e) => {
  const input = e.target;
  if (!input.matches('[data-grouped-amount]') || !e.clipboardData) return;
  let value = e.clipboardData.getData('text').trim();
  if (/^-?\d{1,3}(?:,\d{3})+\.\d+$/.test(value)) value = value.replace(/,/g, '').replace('.', ',');
  else if (/^-?\d+\.\d+$/.test(value) && !/^-?\d{1,3}\.\d{3}$/.test(value)) value = value.replace('.', ',');
  e.preventDefault();
  if (!/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/.test(value)) return;
  if (input.value && Number(input.selectionEnd) - input.selectionStart !== input.value.length) value = value.replace(/\./g, '');
  input.setRangeText(value, input.selectionStart, input.selectionEnd, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.name === 'type' || t.name === 'accountId' || t.dataset.f === 'accountId') {
    const root = t.closest('.preview-item') || t.form;
    const field = root?.querySelector('[data-installment-field]');
    if (field) {
      const type = root.elements?.type?.value || ui.preview?.[Number(root.dataset.i)]?.type;
      const id = root.querySelector('[name=accountId], [data-f=accountId]').value;
      const enabled = type === 'expense' && accountById(id)?.type === 'credito';
      field.hidden = !enabled;
      const input = field.querySelector('input');
      input.disabled = !enabled;
      if (!enabled) input.value = '1';
      if (t.form?.dataset.form === 'tx') updateInstallmentHint(t.form);
    }
  }
  if (t.name === 'fromAccountId' && t.form?.dataset.form === 'credit-payment') {
    const options = $('[data-external-options]', t.form);
    options.hidden = t.value !== '__external__';
    if (options.hidden) options.querySelectorAll('input').forEach((input) => { input.checked = false; });
  }
  if (t.matches('select')) updateSelectButton(t);
  if (t.form?.dataset.form === 'plan') updatePlanSave(t.form);
  if (t.form?.dataset.form === 'plan-period') updatePlanPeriodPreview(t.form);
  if (t.dataset.f && t.closest('.preview-item')) {
    // Refleja la corrección en el resumen y en la nota inferior de cada fila sin perder el foco
    syncPreview();
    const ctx = previewContext();
    const item = t.closest('.preview-item');
    item.querySelector('summary').innerHTML = previewSummary(ui.preview[+item.dataset.i], ctx);
    document.querySelectorAll('.preview-item').forEach((row) => {
      const i = +row.dataset.i;
      const noteBox = row.querySelector('[data-preview-note]');
      if (noteBox) noteBox.innerHTML = previewNoteHtml(ui.preview[i], i, ctx);
    });
  } else if (t.dataset.retype !== undefined) {
    // Al cambiar gasto/ingreso se actualizan las categorías y cuentas disponibles
    const sel = t.form.elements.category;
    const auto = sel.querySelector('option[value=""]') ? '<option value="">Automática</option>' : '';
    sel.innerHTML = SEL + auto + catOpts(t.value);
    updateSelectButton(sel);
    const accSel = t.form.elements.accountId;
    if (accSel) {
      const prev = accSel.value;
      const allowed = t.value === 'income' ? cashAccounts() : (S?.accounts || []);
      const nextVal = allowed.some((a) => a.id === prev) ? prev : '';
      const emptyOpt = accSel.querySelector('option[value=""]') ? '<option value="">Sin cuenta</option>' : '';
      accSel.innerHTML = SEL + emptyOpt + accountOpts(nextVal, allowed);
      accSel.value = nextVal;
      updateSelectButton(accSel);
      if (prev !== nextVal) accSel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  } else if (t.dataset.widget) {
    const widgets = [...document.querySelectorAll('[data-widget]:checked')].map((c) => c.dataset.widget);
    run(async () => { S.settings = await api('/api/settings', { method: 'PUT', body: { widgets } }); notify('Secciones actualizadas', { type: 'info' }); });
  } else if (t.dataset.setting === 'baseCurrency') {
    run(async () => { await api('/api/settings', { method: 'PUT', body: { baseCurrency: t.value } }); await reload(); toast(T.currencyChanged); });
  } else if (t.dataset.setting === 'defaultAccountId') {
    run(async () => { await api('/api/settings', { method: 'PUT', body: { defaultAccountId: t.value } }); await reload(); toast(T.defaultAccountChanged); });
  } else if (t.id === 'csv-file' && t.files[0]) {
    run(async () => {
      const file = t.files[0];
      t.value = '';
      const body = await file.text();
      const preview = await api('/api/import/preview', { method: 'POST', body });
      const details = `Omitiremos ${T.plural(preview.duplicates, 'posible duplicado', 'posibles duplicados')} y ${T.plural(preview.skipped, 'fila incompleta', 'filas incompletas')}.`;
      if (!preview.pending) { notify(T.importNothing(details), { type: 'info' }); return; }
      if (!(await askConfirm(T.confirm.import(preview.pending, details)))) return;
      const out = await api('/api/import', { method: 'POST', body });
      await reload();
      toast(T.imported(out.imported, out.duplicates, out.skipped));
    });
  }
});

document.addEventListener('keydown', (e) => {
  if (e.target.id === 'capture' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); run(() => analyze('manual')); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (!S || sharedCode) return;
    e.preventDefault();
    openCapture();
    return;
  }
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || document.activeElement?.isContentEditable) return;
    const q = $('#q') || $('#more-q');
    if (q && !$('#dialog')?.open) {
      e.preventDefault();
      q.focus();
    }
  }
});

window.addEventListener('popstate', () => {
  if (!S || sharedCode) return;
  const openDialogs = [...document.querySelectorAll('dialog[open]')];
  if (openDialogs.length) {
    openDialogs.at(-1).close();
  }
  syncingUrl = true;
  try {
    applyUrlState();
    render();
  } finally {
    syncingUrl = false;
  }
});

// Deslizar a la izquierda un movimiento lo elimina; el aviso permite deshacerlo
let swipe = null;
document.addEventListener('pointerdown', (e) => {
  const row = e.target.closest?.('[data-swipe]');
  if (!row || e.pointerType === 'mouse' || !mobileNav.matches) return;
  swipe = { row, x: e.clientX, y: e.clientY, dx: 0, active: false };
});
document.addEventListener('pointermove', (e) => {
  if (!swipe) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  if (!swipe.active) {
    if (Math.abs(dy) > 10) { swipe = null; return; }
    if (dx > -12) return;
    swipe.active = true;
    const group = swipe.row.parentElement;
    const bg = document.createElement('span');
    bg.className = 'swipe-bg';
    bg.innerHTML = `${ico('trash')}<span>Eliminar</span>`;
    bg.style.top = `${swipe.row.offsetTop}px`;
    bg.style.height = `${swipe.row.offsetHeight}px`;
    group.append(bg);
    swipe.bg = bg;
    swipe.row.classList.add('is-swiping');
  }
  swipe.dx = Math.min(0, dx);
  swipe.row.style.transform = `translateX(${swipe.dx}px)`;
  swipe.bg.classList.toggle('armed', swipe.dx < -96);
});
const endSwipe = () => {
  if (!swipe) return;
  const { row, bg, dx, active } = swipe;
  swipe = null;
  if (!active) return;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 350);
  row.classList.remove('is-swiping');
  if (dx < -96) {
    motion(row, { x: [dx, -row.offsetWidth] }, { duration: 0.18 })?.finished.then(() => {
      run(() => (row.dataset.swipe === 'tr' ? deleteTransfer(row.dataset.id) : deleteTransaction(row.dataset.id)));
    });
    if (reducedMotion.matches || !window.Motion) run(() => (row.dataset.swipe === 'tr' ? deleteTransfer(row.dataset.id) : deleteTransaction(row.dataset.id)));
  } else {
    row.style.transform = '';
    bg.remove();
  }
};
document.addEventListener('pointerup', endSwipe);
document.addEventListener('pointercancel', () => {
  if (!swipe) return;
  swipe.row.style.transform = '';
  swipe.row.classList.remove('is-swiping');
  swipe.bg?.remove();
  swipe = null;
});

// Tocar fuera de la hoja la cierra
document.querySelectorAll('dialog').forEach((dialog) => {
  let backdropDown = false;
  const onBackdrop = (e) => {
    if (e.target !== dialog) return false;
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dialog.addEventListener('pointerdown', (e) => { backdropDown = onBackdrop(e); });
  dialog.addEventListener('click', (e) => {
    if (backdropDown && onBackdrop(e) && dialog.id !== 'confirm-sheet') dialog.close();
    backdropDown = false;
  });
});
// Al cerrar la hoja se detiene el dictado en curso
$('#dialog').addEventListener('close', () => {
  if ($('#dialog').open) return;
  if (ui.listening) recognition?.stop();
  if ($('#date-picker').open) $('#date-picker').close();
  ui.lastSaved = null;
});
$('#option-sheet').addEventListener('close', () => {
  if ($('#option-sheet').open) return;
  optionsTarget?.nextElementSibling?.setAttribute('aria-expanded', 'false');
  optionsTarget = null;
});

// ---------- Inicio ----------

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (form.id !== 'login-form') return;
  event.preventDefault();
  const button = form.querySelector('button');
  const error = $('#login-error');
  const values = Object.fromEntries(new FormData(form));
  const show = (message) => { error.innerHTML = `${ico('error')}<span>${esc(message)}</span>`; error.hidden = false; };
  error.hidden = true;
  if (!values.email || !form.elements.email.validity.valid) { show('Escribe tu correo, por ejemplo nombre@correo.com.'); form.elements.email.focus(); return; }
  if (!values.password) { show('Escribe tu contraseña.'); form.elements.password.focus(); return; }
  button.disabled = true;
  button.classList.add('is-busy');
  button.textContent = 'Entrando…';
  try {
    await api('/api/session/login', { method: 'POST', body: values });
    location.reload();
  } catch (e) {
    show(e.status === 401 || e.status === 400 ? 'El correo o la contraseña no coinciden. Revísalos e inténtalo de nuevo.' : e.message);
    form.elements.password.value = '';
    form.elements.password.focus();
    button.disabled = false;
    button.classList.remove('is-busy');
    button.textContent = 'Entrar';
  }
});

async function start() {
  watchConnection(async () => { if (S) await reload(); else await start(); });
  if (sharedCode) {
    try { ui.list = await api('/api/lists/' + encodeURIComponent(sharedCode)); } catch (e) { if (e.status === 401) return; ui.list = null; }
    render();
    return;
  }
  applyUrlState();
  await reload();
  if (params.get('accion') === 'nuevo') openRegister();
}

// Al volver a la ventana (p. ej. tras registrar o editar datos desde Claude, ChatGPT o Antigravity), refresca en segundo plano
let lastFocusSyncAt = 0;
function syncOnReturn() {
  if (document.visibilityState === 'hidden' || !S || sharedCode || ui.asking || ui.listening) return;
  if ([...document.querySelectorAll('dialog')].some((d) => d.open)) return;
  const now = Date.now();
  if (now - lastFocusSyncAt < 3000) return;
  lastFocusSyncAt = now;
  reload().catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncOnReturn(); });
window.addEventListener('focus', syncOnReturn);

start().catch((error) => {
  if (error.status === 401) return;
  $('#main').innerHTML = `<div class="card start-error">${emptyState({
    title: T.startFailed,
    body: navigator.onLine ? error.message : T.startOffline,
    action: T.retry,
  }, { icon: navigator.onLine ? 'error' : 'offline', actionName: 'reload-app' })}</div>`;
});
actions['reload-app'] = () => location.reload();
