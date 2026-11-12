// Interfaz de la app de finanzas (sin dependencias).
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const ZERO_DECIMAL = new Set(['COP', 'CLP', 'ARS', 'JPY', 'PYG']);

const params = new URLSearchParams(location.search);
const sharedCode = params.get('lista');

let S = null; // estado del servidor
const ui = {
  view: 'inicio',
  budgetMonth: today().slice(0, 7),
  preview: null,
  engine: null,
  filters: { q: '', type: '', category: '', month: '', tag: '' },
  chat: [],
  asking: false,
  chatEngine: null,
  list: null,
  tips: [],
  listening: false,
};

const ICONS = {
  Comida: '🍽️', Mercado: '🛒', Transporte: '🚕', Vivienda: '🏠', Servicios: '💡', Salud: '💊', Entretenimiento: '🎬',
  Compras: '🛍️', Educación: '📚', Viajes: '✈️', Mascotas: '🐾', Regalos: '🎁', Finanzas: '🏦', Otros: '📦',
  Salario: '💼', Freelance: '🧑‍💻', Ventas: '🏷️', Inversiones: '📈', Reembolsos: '↩️', 'Otros ingresos': '💰',
};
const CAT_TINT = {
  Comida: 'rgba(255, 149, 0, 0.14)', Mercado: 'rgba(52, 199, 89, 0.14)', Transporte: 'rgba(0, 122, 255, 0.13)',
  Vivienda: 'rgba(88, 86, 214, 0.14)', Servicios: 'rgba(255, 204, 0, 0.18)', Salud: 'rgba(255, 45, 85, 0.13)',
  Entretenimiento: 'rgba(175, 82, 222, 0.14)', Compras: 'rgba(255, 59, 48, 0.13)', Educación: 'rgba(50, 173, 230, 0.15)',
  Viajes: 'rgba(0, 199, 190, 0.15)', Mascotas: 'rgba(162, 132, 94, 0.16)', Regalos: 'rgba(255, 45, 85, 0.13)',
  Finanzas: 'rgba(0, 122, 255, 0.13)', Salario: 'rgba(52, 199, 89, 0.15)', Freelance: 'rgba(48, 176, 199, 0.15)',
  Ventas: 'rgba(255, 149, 0, 0.14)', Inversiones: 'rgba(52, 199, 89, 0.15)', Reembolsos: 'rgba(88, 86, 214, 0.14)',
  'Otros ingresos': 'rgba(52, 199, 89, 0.15)',
};
const sfIcon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const SOURCES = { voz: 'Voz', whatsapp: 'WhatsApp', notificacion: 'Notificación', atajo: 'Atajo', csv: 'CSV', recurrente: 'Recurrente', chat: 'Chat' };
const FREQ = { daily: 'Diario', weekly: 'Semanal', monthly: 'Mensual', yearly: 'Anual' };
const NAV = [
  ['inicio', sfIcon('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>'), 'Inicio'],
  ['movimientos', sfIcon('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>'), 'Movimientos'],
  ['presupuestos', sfIcon('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>'), 'Presupuestos'],
  ['recurrentes', sfIcon('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>'), 'Recurrentes'],
  ['listas', sfIcon('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="16.5" cy="9.5" r="2.2"/><path d="M16.5 14a4.5 4.5 0 0 1 4 4.5"/>'), 'Listas'],
  ['asistente', sfIcon('<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/><path d="M19 3v3M20.5 4.5h-3M5 17v3M6.5 18.5h-3"/>'), 'Asistente'],
  ['ajustes', sfIcon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c0 .69.4 1.31 1.03 1.58.3.13.62.2.95.2H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>'), 'Ajustes'],
];

// ---------- Utilidades ----------

const base = () => S?.settings.baseCurrency || ui.list?.baseCurrency || 'COP';
function money(n, cur = base()) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: cur, maximumFractionDigits: ZERO_DECIMAL.has(cur) ? 0 : 2 }).format(n);
}
const compact = (n) => new Intl.NumberFormat('es-CO', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const monthLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('es', { month: 'long', year: 'numeric' }); };
const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const dayLabel = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short', year: y === new Date().getFullYear() ? undefined : 'numeric' }); };
const sum = (a, f = (t) => t.amountBase) => a.reduce((s, t) => s + f(t), 0);

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'X-Finanzas-Request': '1' } };
  if (opts.body !== undefined) {
    if (typeof opts.body === 'string') { init.body = opts.body; init.headers['Content-Type'] = 'text/plain'; }
    else { init.body = JSON.stringify(opts.body); init.headers['Content-Type'] = 'application/json'; }
  }
  const r = await fetch(path, init);
  if (r.ok && !r.headers.get('content-type')?.includes('application/json')) {
    throw new Error('El servidor todavía no está listo. Intenta de nuevo en unos segundos.');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const error = new Error(data.error || `Error ${r.status}`);
    error.status = r.status;
    if (r.status === 401 && !path.startsWith('/api/session/')) showLogin();
    throw error;
  }
  return data;
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

async function run(fn) {
  try { await fn(); } catch (e) { toast(e.message || 'Algo salió mal'); }
}

function showLogin() {
  S = null;
  ui.list = null;
  $('#nav').innerHTML = '';
  if ($('#dialog').open) $('#dialog').close();
  $('#main').innerHTML = `<div class="head"><h1>Finanzas</h1></div>
    <section class="card"><h2>Inicia sesión</h2>
    <p class="small muted">La app recordará tu sesión en este dispositivo.</p>
    <form class="stack" id="login-form">
    <label>Correo electrónico<input name="email" type="email" required autocomplete="username"></label>
    <label>Contraseña<input name="password" type="password" required autocomplete="current-password"></label>
    <button class="btn primary">Entrar</button><p role="alert" id="login-error"></p>
    </form></section>`;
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

const opts = (list, sel) => list.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
const catOpts = (type, sel) => opts(S.categories[type === 'income' ? 'income' : 'expense'], sel);
const formData = (form) => Object.fromEntries(new FormData(form).entries());

// ---------- Componentes ----------

function txRow(t) {
  const meta = [esc(t.category)];
  if (SOURCES[t.source]) meta.push(`<span class="chip">${SOURCES[t.source]}</span>`);
  t.tags.forEach((g) => meta.push(`<span class="chip">#${esc(g)}</span>`));
  const foreign = t.currency !== base() ? `<div class="meta num">${money(t.amount, t.currency)}</div>` : '';
  return `<button class="tx" data-action="edit" data-id="${t.id}">
    <span class="emoji" aria-hidden="true" style="--cat-bg:${CAT_TINT[t.category] || 'var(--surface-2)'}">${ICONS[t.category] || '📦'}</span>
    <span class="grow"><div class="title">${esc(t.description)}</div><div class="meta">${meta.join(' · ')}</div></span>
    <span style="text-align:right"><div class="amount num ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '−'}${money(t.amountBase)}</div>${foreign}</span>
  </button>`;
}

function monthPicker() {
  return `<div class="month">
    <button class="btn ghost icon" data-action="month" data-n="-1" aria-label="Mes anterior">‹</button>
    <strong aria-live="polite">${monthLabel(ui.budgetMonth)}</strong>
    <button class="btn ghost icon" data-action="month" data-n="1" aria-label="Mes siguiente">›</button>
  </div>`;
}

function meter(cat, used, limit) {
  const pct = limit ? (used / limit) * 100 : 0;
  const cls = pct > 100 ? 'over' : pct >= 80 ? 'warn' : '';
  const status = pct > 100 ? `⛔ Excedido por ${money(used - limit)}` : pct >= 80 ? '⚠️ Cerca del límite' : '';
  return `<div class="meter ${cls}">
    <div class="budget-summary"><span>${ICONS[cat] || ''} ${esc(cat)}</span><span class="budget-amount small muted">${money(used)} de ${money(limit)} · ${Math.round(pct)}%</span></div>
    <div class="bar" role="img" aria-label="${Math.round(pct)}% del presupuesto de ${esc(cat)}"><span style="width:${Math.min(100, pct)}%"></span></div>
    ${status ? `<div class="status">${status}</div>` : ''}
  </div>`;
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((x) => x >= v);
}

/** Barras agrupadas ingresos/gastos de los últimos 6 meses, sobre un único eje. */
function trendChart() {
  const currentMonth = today().slice(0, 7);
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(currentMonth, i - 5));
  const data = months.map((ym) => {
    const tx = S.transactions.filter((t) => t.date.startsWith(ym));
    return { ym, inc: sum(tx.filter((t) => t.type === 'income')), exp: sum(tx.filter((t) => t.type === 'expense')) };
  });
  if (!data.some((d) => d.inc || d.exp)) return '<p class="empty">Aún no hay datos para graficar.</p>';
  const W = 640, H = 230, L = 46, R = 6, T = 10, B = 26;
  const max = niceMax(Math.max(...data.flatMap((d) => [d.inc, d.exp])));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const gw = (W - L - R) / data.length;
  const bw = Math.min(26, gw * 0.3);
  const bar = (x, v, cls) => {
    if (v <= 0) return '';
    const top = y(v), bot = y(0), r = Math.min(4, (bot - top) / 2, bw / 2);
    return `<path class="${cls}" d="M${x},${bot}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${bot}Z"/>`;
  };
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    g += `<line class="${i ? 'gridline' : 'baseline'}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`;
  }
  ui.tips = [];
  data.forEach((d, i) => {
    const cx = L + gw * i + gw / 2;
    g += bar(cx - bw - 1, d.inc, 's1') + bar(cx + 1, d.exp, 's2');
    g += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${monthLabel(d.ym).slice(0, 3)}</text>`;
    ui.tips.push(`${monthLabel(d.ym)}\nIngresos  ${money(d.inc)}\nGastos    ${money(d.exp)}\nBalance   ${money(d.inc - d.exp)}`);
    g += `<rect class="hit" data-tip="${i}" x="${L + gw * i}" y="${T}" width="${gw}" height="${H - T - B}" rx="6"/>`;
  });
  return `<div class="legend"><span><i style="background:var(--series-1)"></i>Ingresos</span><span><i style="background:var(--series-2)"></i>Gastos</span></div>
    <div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingresos y gastos de los últimos seis meses">${g}</svg></div>`;
}

function categoryBars(expenses) {
  const by = {};
  expenses.forEach((t) => { by[t.category] = (by[t.category] || 0) + t.amountBase; });
  let rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return '<p class="empty">Sin gastos este mes.</p>';
  const total = sum(rows, (r) => r[1]);
  if (rows.length > 8) {
    const rest = rows.slice(7);
    rows = [...rows.slice(0, 7), ['Otras categorías', sum(rest, (r) => r[1])]];
  }
  const max = Math.max(...rows.map((r) => r[1]));
  return `<div class="hbars">${rows.map(([c, v]) => `<button class="hbar" data-action="filter-cat" data-cat="${esc(c)}" title="Ver movimientos de ${esc(c)}">
      <span class="name">${ICONS[c] || '📦'} ${esc(c)}</span>
      <span class="track"><span class="fill" style="width:${(v / max) * 100}%"></span></span>
      <span class="val num">${money(v)} · ${Math.round((v / total) * 100)}%</span>
    </button>`).join('')}</div>`;
}

// ---------- Vistas ----------

function previewHtml() {
  if (!ui.preview) return '';
  if (!ui.preview.length) return '<p class="muted small" style="margin-top:12px">No encontré movimientos en ese texto. Prueba con algo como «almuerzo 20 mil».</p>';
  return `<div class="preview">
    <div class="row between"><strong>${ui.preview.length} movimiento(s) detectado(s)</strong><span class="chip">${ui.engine === 'ia' ? '✨ Analizado con IA' : 'Analizador local'}</span></div>
    ${ui.preview.map((it, i) => `<div class="preview-item" data-i="${i}">
      <div class="row between nowrap">
        <div class="seg" role="group" aria-label="Tipo">
          <button type="button" data-action="pv-type" data-i="${i}" data-type="expense" aria-pressed="${it.type !== 'income'}">Gasto</button>
          <button type="button" data-action="pv-type" data-i="${i}" data-type="income" aria-pressed="${it.type === 'income'}">Ingreso</button>
        </div>
        <button class="btn ghost icon" data-action="pv-remove" data-i="${i}" aria-label="Quitar">✕</button>
      </div>
      <div class="fields">
        <label style="grid-column:span 2">Descripción<input data-f="description" value="${esc(it.description)}"></label>
        <label>Monto<input data-f="amount" type="number" step="any" min="0" inputmode="decimal" value="${it.amount}"></label>
        <label>Moneda<select data-f="currency">${opts(S.currencies, it.currency)}</select></label>
        <label>Categoría<select data-f="category">${catOpts(it.type, it.category)}</select></label>
        <label>Fecha<input data-f="date" type="date" value="${esc(it.date)}"></label>
        <label>Etiquetas<input data-f="tags" value="${esc((it.tags || []).join(' '))}" placeholder="viaje trabajo"></label>
      </div>
    </div>`).join('')}
    <div class="row"><button class="btn primary" data-action="pv-save">Guardar ${ui.preview.length} movimiento(s)</button><button class="btn ghost" data-action="pv-cancel">Descartar</button></div>
  </div>`;
}

function viewInicio() {
  const w = new Set(S.settings.widgets);
  const currentMonth = today().slice(0, 7);
  const tx = S.transactions.filter((t) => t.date.startsWith(currentMonth));
  const exp = tx.filter((t) => t.type === 'expense');
  const inc = sum(tx.filter((t) => t.type === 'income'));
  const out = sum(exp);
  const prevOut = sum(S.transactions.filter((t) => t.type === 'expense' && t.date.startsWith(shiftMonth(currentMonth, -1))));
  const delta = prevOut ? Math.round(((out - prevOut) / prevOut) * 100) : null;
  const byCat = {};
  exp.forEach((t) => { byCat[t.category] = (byCat[t.category] || 0) + t.amountBase; });
  const budgets = Object.entries(S.budgets);
  const recent = [...S.transactions].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  const upcoming = S.recurring.filter((r) => r.active).sort((a, b) => a.nextDate.localeCompare(b.nextDate)).slice(0, 4);

  const cards = [];
  if (w.has('resumen')) cards.push(`<section class="card">
      <div class="tiles">
        <div class="tile"><div class="label">Ingresos</div><div class="value">${money(inc)}</div></div>
        <div class="tile"><div class="label">Gastos</div><div class="value">${money(out)}</div><div class="delta">${delta === null ? '&nbsp;' : `${delta > 0 ? '▲' : delta < 0 ? '▼' : '='} ${Math.abs(delta)}% vs. mes anterior`}</div></div>
        <div class="tile"><div class="label">Balance</div><div class="value ${inc - out < 0 ? 'neg' : ''}">${money(inc - out)}</div></div>
      </div></section>`);
  if (w.has('categorias')) cards.push(`<section class="card half"><h2>Gastos por categoría</h2>${categoryBars(exp)}</section>`);
  if (w.has('tendencia')) cards.push(`<section class="card half"><h2>Ingresos y gastos, últimos 6 meses</h2>${trendChart()}</section>`);
  if (w.has('presupuestos')) cards.push(`<section class="card half"><div class="row between"><h2>Presupuestos</h2><button class="btn ghost small" data-action="go" data-view="presupuestos">Editar</button></div>
      ${budgets.length ? budgets.map(([c, lim]) => meter(c, byCat[c] || 0, lim)).join('') : '<p class="empty">Define un límite mensual por categoría para ver tu avance.</p>'}</section>`);
  if (w.has('recientes')) cards.push(`<section class="card half"><div class="row between"><h2>Últimos movimientos</h2><button class="btn ghost small" data-action="go" data-view="movimientos">Ver todos</button></div>
      ${recent.length ? recent.map(txRow).join('') : '<p class="empty">Todavía no hay movimientos.</p>'}</section>`);
  if (w.has('recurrentes') && upcoming.length) cards.push(`<section class="card half"><h2>Próximos recurrentes</h2>
      ${upcoming.map((r) => `<div class="balance"><span>${ICONS[r.category] || '🔁'} ${esc(r.description)} <span class="muted small">· ${dayLabel(r.nextDate)}</span></span><span class="num">${r.type === 'income' ? '+' : '−'}${money(r.amount, r.currency)}</span></div>`).join('')}</section>`);

  return `<div class="head"><h1>Inicio</h1></div>
  <div class="grid">
    <section class="card capture">
      <h2>Registrar con voz o texto</h2>
      <textarea id="capture" rows="2" placeholder="Ej.: ayer 25 mil en almuerzo y 12 mil en taxi #trabajo" aria-label="Describe tus gastos o ingresos"></textarea>
      <div class="actions">
        <button class="btn primary" data-action="analyze" id="analyze">Analizar</button>
        <button class="btn mic ${ui.listening ? 'rec' : ''}" data-action="mic" id="mic">🎙️ ${ui.listening ? 'Escuchando…' : 'Dictar'}</button>
        <button class="btn ghost" data-action="new">Formulario manual</button>
        <span class="muted small">Puedes decir varios movimientos en una sola frase.</span>
      </div>
      <div id="preview">${previewHtml()}</div>
    </section>
    ${S.transactions.length ? cards.join('') : `<section class="card"><p class="empty">Aún no tienes movimientos. Escribe o dicta el primero arriba, o <button class="btn" data-action="demo">carga datos de ejemplo</button></p></section>`}
  </div>`;
}

function filteredTx() {
  const f = ui.filters;
  const q = f.q.trim().toLowerCase();
  return S.transactions.filter((t) =>
    (!f.type || t.type === f.type) && (!f.category || t.category === f.category) && (!f.month || t.date.startsWith(f.month)) &&
    (!f.tag || t.tags.includes(f.tag)) &&
    (!q || [t.description, t.category, t.tags.map((g) => '#' + g).join(' '), String(t.amount)].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

function txListHtml() {
  const list = filteredTx();
  if (!list.length) return '<p class="empty">No hay movimientos con esos filtros.</p>';
  const inc = sum(list.filter((t) => t.type === 'income'));
  const exp = sum(list.filter((t) => t.type === 'expense'));
  let html = `<p class="small muted">${list.length} movimiento(s) · Ingresos ${money(inc)} · Gastos ${money(exp)}</p>`;
  let day = '';
  for (const t of list.slice(0, 400)) {
    if (t.date !== day) {
      day = t.date;
      const net = sum(list.filter((x) => x.date === day), (x) => (x.type === 'income' ? x.amountBase : -x.amountBase));
      html += `<div class="day"><span>${dayLabel(day)}</span><span class="num">${money(net)}</span></div>`;
    }
    html += txRow(t);
  }
  if (list.length > 400) html += '<p class="empty small">Se muestran los primeros 400. Usa los filtros para acotar.</p>';
  return html;
}

function viewMovimientos() {
  const f = ui.filters;
  const months = [...new Set(S.transactions.map((t) => t.date.slice(0, 7)))].sort().reverse();
  const tags = [...new Set(S.transactions.flatMap((t) => t.tags))].sort();
  const cats = [...S.categories.expense, ...S.categories.income];
  return `<div class="head"><h1>Movimientos</h1>
    <button class="btn primary" data-action="new">＋ Nuevo</button>
  </div>
  <section class="card">
    <div class="toolbar">
      <input type="search" id="q" placeholder="Buscar por descripción, #etiqueta o monto" value="${esc(f.q)}" aria-label="Buscar">
      <select data-filter="type" aria-label="Tipo">${opts([['', 'Todos los tipos'], ['expense', 'Gastos'], ['income', 'Ingresos']], f.type)}</select>
      <select data-filter="category" aria-label="Categoría">${opts([['', 'Todas las categorías'], ...cats], f.category)}</select>
      <select data-filter="month" aria-label="Mes">${opts([['', 'Todos los meses'], ...months.map((m) => [m, monthLabel(m)])], f.month)}</select>
    </div>
    ${tags.length ? `<div class="row" style="gap:6px;margin-bottom:6px">${tags.map((g) => `<button class="chip" data-action="tag" data-tag="${esc(g)}" aria-pressed="${f.tag === g}">#${esc(g)}</button>`).join('')}</div>` : ''}
    <div id="tx-list">${txListHtml()}</div>
  </section>`;
}

function viewPresupuestos() {
  const by = {};
  S.transactions.filter((t) => t.type === 'expense' && t.date.startsWith(ui.budgetMonth)).forEach((t) => { by[t.category] = (by[t.category] || 0) + t.amountBase; });
  const totalLimit = sum(Object.values(S.budgets), (v) => v);
  const totalUsed = sum(Object.keys(S.budgets), (c) => by[c] || 0);
  return `<div class="head budget-head"><h1>Presupuestos</h1>${monthPicker()}</div>
  <form class="card" data-form="budgets">
    <p class="muted small budget-intro">El mes seleccionado muestra el gasto de ese periodo. Los límites en ${base()} se aplican todos los meses.</p>
    ${totalLimit ? `<div style="margin-bottom:14px">${meter('Total presupuestado', totalUsed, totalLimit)}</div>` : ''}
    ${S.categories.expense.map((c) => `<div class="budget-row">
      <div>${S.budgets[c] ? meter(c, by[c] || 0, S.budgets[c]) : `<div class="budget-summary"><span>${ICONS[c]} ${esc(c)}</span><span class="budget-amount small muted">${money(by[c] || 0)} gastado</span></div>`}</div>
      <label>Límite mensual<input name="${esc(c)}" type="number" min="0" step="any" inputmode="decimal" placeholder="Sin límite" value="${S.budgets[c] ?? ''}" aria-label="Límite para ${esc(c)}"></label>
    </div>`).join('')}
    <div class="row" style="margin-top:14px"><button class="btn primary">Guardar presupuestos</button></div>
  </form>`;
}

function openRecurringDialog() {
  openFormDialog('Nueva transacción recurrente', 'recurring', `
      <div class="fields dialog-fields">
        <label>Tipo<select name="type" data-retype>${opts([['expense', 'Gasto'], ['income', 'Ingreso']], 'expense')}</select></label>
        <label class="full-field">Descripción<input name="description" required placeholder="Arriendo, Netflix, salario…"></label>
        <label>Monto<input name="amount" type="number" min="0" step="any" inputmode="decimal" required></label>
        <label>Moneda<select name="currency">${opts(S.currencies, base())}</select></label>
        <label>Categoría<select name="category"><option value="">Automática</option>${catOpts('expense')}</select></label>
        <label>Frecuencia<select name="frequency">${opts(Object.entries(FREQ), 'monthly')}</select></label>
        <label>Próxima fecha<input name="nextDate" type="date" value="${today()}" required></label>
      </div>
      <p class="muted small form-note">Si eliges hoy o una fecha anterior, se registrarán los movimientos pendientes al guardar.</p>`, 'Agregar recurrente');
}

function viewRecurrentes() {
  return `<div class="head"><h1>Recurrentes</h1></div>
  <div class="stack">
    <div class="section-action"><button class="btn primary" data-action="rec-new">＋ Agregar recurrente</button></div>
    <section class="card">
      <h2>Programadas</h2>
      ${S.recurring.length ? S.recurring.map((r) => `<div class="balance record-row">
        <span class="grow">${ICONS[r.category] || '🔁'} <strong>${esc(r.description)}</strong>
          <div class="small muted">${FREQ[r.frequency]} · ${r.active ? 'próxima: ' + dayLabel(r.nextDate) : 'en pausa'} · ${esc(r.category)}</div></span>
        <span class="row record-actions"><span class="num">${r.type === 'income' ? '+' : '−'}${money(r.amount, r.currency)}</span>
          <button class="btn ghost icon" data-action="rec-toggle" data-id="${r.id}" data-active="${r.active}" aria-label="${r.active ? 'Pausar' : 'Reanudar'}">${r.active ? '⏸' : '▶️'}</button>
          <button class="btn ghost icon danger" data-action="rec-del" data-id="${r.id}" aria-label="Eliminar">🗑</button></span>
      </div>`).join('') : '<p class="empty">No hay transacciones recurrentes.</p>'}
    </section>
  </div>`;
}

function balances(list) {
  const b = Object.fromEntries(list.members.map((m) => [m, 0]));
  for (const e of list.expenses) {
    b[e.paidBy] += e.amount;
    const share = e.amount / e.participants.length;
    e.participants.forEach((p) => { b[p] -= share; });
  }
  return b;
}

/** Pagos mínimos sugeridos para saldar: se empareja al mayor deudor con el mayor acreedor. */
function settlements(b) {
  const debt = Object.entries(b).filter(([, v]) => v < -0.5).map(([n, v]) => [n, -v]).sort((x, y) => y[1] - x[1]);
  const cred = Object.entries(b).filter(([, v]) => v > 0.5).sort((x, y) => y[1] - x[1]);
  const out = [];
  let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const pay = Math.min(debt[i][1], cred[j][1]);
    out.push({ from: debt[i][0], to: cred[j][0], amount: pay });
    debt[i][1] -= pay; cred[j][1] -= pay;
    if (debt[i][1] < 0.5) i++;
    if (cred[j][1] < 0.5) j++;
  }
  return out;
}

function viewLista() {
  const l = ui.list;
  const b = balances(l);
  const pays = settlements(b);
  const real = l.expenses.filter((e) => !e.settlement);
  return `<div class="head">
    <div class="row">${sharedCode ? '' : '<button class="btn ghost icon" data-action="list-back" aria-label="Volver">‹</button>'}<h1>${esc(l.name)}</h1></div>
    <div class="row"><button class="btn" data-action="list-share">🔗 ${S?.cloud || l.cloud ? 'Copiar enlace privado' : 'Copiar enlace'}</button>${sharedCode ? '' : '<button class="btn danger" data-action="list-del">Eliminar</button>'}</div>
  </div>
  <div class="grid">
    <div class="section-action"><button class="btn primary" data-action="list-expense-new">＋ Agregar gasto</button></div>
    <section class="card">
      <h2>Saldos</h2>
      ${l.members.map((m) => `<div class="balance"><span>${esc(m)}</span><span class="num ${b[m] > 0.5 ? 'pos' : b[m] < -0.5 ? 'neg' : 'muted'}">${b[m] > 0.5 ? 'le deben ' + money(b[m]) : b[m] < -0.5 ? 'debe ' + money(-b[m]) : 'al día'}</span></div>`).join('')}
      <h2 style="margin:16px 0 8px">Cómo saldar</h2>
      ${pays.length ? pays.map((p) => `<div class="balance"><span><strong>${esc(p.from)}</strong> le paga a <strong>${esc(p.to)}</strong> <span class="num">${money(p.amount)}</span></span>
        <button class="btn small" data-action="list-settle" data-from="${esc(p.from)}" data-to="${esc(p.to)}" data-amount="${p.amount}">Marcar pagado</button></div>`).join('') : '<p class="muted small">Todo está saldado. 🎉</p>'}
      <div class="row form-note"><button class="btn" data-action="list-member-new">Agregar persona</button></div>
    </section>
    <section class="card">
      <div class="row between"><h2>Gastos de la lista</h2><span class="muted small num">Total ${money(sum(real, (e) => e.amount))}</span></div>
      ${l.expenses.length ? [...l.expenses].reverse().map((e) => `<div class="balance record-row">
        <span class="grow">${e.settlement ? '🤝' : '🧾'} <strong>${esc(e.description)}</strong>
          <div class="small muted">${e.settlement ? `${esc(e.paidBy)} → ${esc(e.participants[0])}` : `Pagó ${esc(e.paidBy)} · entre ${e.participants.map(esc).join(', ')}`} · ${dayLabel(e.date)}</div></span>
        <span class="row record-actions"><span class="num">${money(e.amount)}</span><button class="btn ghost icon danger" data-action="list-exp-del" data-id="${e.id}" aria-label="Eliminar">🗑</button></span>
      </div>`).join('') : '<p class="empty">Aún no hay gastos en esta lista.</p>'}
    </section>
  </div>`;
}

function openListExpenseDialog() {
  const list = ui.list;
  openFormDialog('Agregar gasto compartido', 'list-expense', `
    <div class="fields dialog-fields">
      <label class="full-field">Descripción<input name="description" required placeholder="Cena, hospedaje…"></label>
      <label>Monto (${esc(list.baseCurrency || base())})<input name="amount" type="number" min="0" step="any" inputmode="decimal" required></label>
      <label>Pagó<select name="paidBy">${opts(list.members)}</select></label>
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

function viewListas() {
  if (ui.list) return viewLista();
  return `<div class="head"><h1>Listas compartidas</h1></div>
  <div class="stack">
    <div class="section-action"><button class="btn primary" data-action="list-new">＋ Nueva lista</button></div>
    <section class="card">
      <h2>Tus listas</h2>
      ${S.lists.length ? S.lists.map((l) => `<button class="tx" data-action="list-open" data-code="${l.code}">
        <span class="emoji" aria-hidden="true">👥</span>
        <span class="grow"><div class="title">${esc(l.name)}</div><div class="meta">${l.members} personas</div></span>
        <span class="amount num">${money(l.total)}</span></button>`).join('') : '<p class="empty">No tienes listas todavía.</p>'}
    </section>
  </div>`;
}

const SUGGESTIONS = ['¿Cuánto gasté este mes?', '¿En qué se me va más la plata?', 'Mis mayores gastos del mes pasado', '¿Cómo voy con mis presupuestos?', 'Balance de este año'];

function chatProposal(message) {
  const draft = message.draft;
  if (!draft) return '';
  const exactMoney = (amount, currency) => new Intl.NumberFormat('es-CO', {
    style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 20,
  }).format(amount);
  const titles = { expense: 'Gastos por registrar', budget: 'Límites mensuales', recurring: 'Pago recurrente' };
  const details = draft.action === 'budget'
    ? draft.budgets.map(row => `<li><strong>${esc(row.category)}</strong><br>${row.previous === null ? 'Sin límite' : exactMoney(row.previous, draft.baseCurrency)} → ${exactMoney(row.amount, draft.baseCurrency)} (${esc(draft.baseCurrency)})</li>`)
    : draft.items.map(row => `<li><strong>${esc(row.description)} · ${exactMoney(row.amount, row.currency)} (${esc(row.currency)})</strong><br>${esc(row.category)} · ${draft.action === 'recurring' ? esc(FREQ[row.frequency]) + ' · Desde ' : ''}${esc(row.date)}${row.recordToday ? '<br>También se registrará el primer gasto hoy.' : ''}</li>`);
  const status = { saved: 'Guardado.', discarded: 'Propuesta descartada.', expired: 'La propuesta ya no está disponible.' }[message.draftStatus];
  return `<div class="chat-proposal">
    <strong>${titles[draft.action]}</strong>
    <ul>${details.join('')}</ul>
    ${status ? `<p class="small">${status}</p>` : `<div class="row">
      <button type="button" class="btn primary" data-action="chat-decision" data-id="${esc(draft.id)}" data-decision="confirm" ${message.draftBusy ? 'disabled' : ''}>${message.draftBusy ? 'Procesando…' : 'Confirmar'}</button>
      <button type="button" class="btn" data-action="chat-decision" data-id="${esc(draft.id)}" data-decision="discard" ${message.draftBusy ? 'disabled' : ''}>Descartar</button>
    </div>`}
    ${message.draftError ? `<p class="small chat-warning" role="alert">${esc(message.draftError)}</p>` : ''}
  </div>`;
}

function viewAsistente() {
  const badge = ui.chatEngine === 'local' || !S.ai ? 'Modo local' : (S.aiProvider || 'IA configurada');
  return `<div class="head"><h1>Asistente</h1><span class="chip">${esc(badge)}</span></div>
  <section class="card">
    <div class="chat" id="chat" role="log" aria-label="Conversación con el asistente">
      ${ui.chat.length ? ui.chat.map((m) => `<div class="msg ${m.role}">${esc(m.text)}${chatProposal(m)}${m.warning ? `<div class="chat-warning">${esc(m.warning)} La respuesta es del modo local.</div>` : ''}</div>`).join('') : `<div class="msg bot">Hola 👋 Puedes preguntarme por tus movimientos, presupuestos, recurrentes y listas compartidas.${S.ai ? ' También puedes pedirme que prepare gastos, límites o pagos recurrentes para que los revises.' : '\n\nEstás en modo local. Las consultas son básicas.'}</div>`}
    </div>
    <div class="row" style="gap:6px;margin:12px 0">${SUGGESTIONS.map((s) => `<button class="chip" data-action="ask" data-q="${esc(s)}" ${ui.asking ? 'disabled' : ''}>${esc(s)}</button>`).join('')}</div>
    <form class="row nowrap" data-form="ask"><input name="question" placeholder="Escribe tu pregunta…" aria-label="Pregunta" autocomplete="off" maxlength="1000" required><button class="btn primary" ${ui.asking ? 'disabled' : ''}>Enviar</button></form>
  </section>`;
}

function viewAjustes() {
  const s = S.settings;
  const origin = location.origin;
  const W = [['resumen', 'Resumen del mes'], ['categorias', 'Gastos por categoría'], ['tendencia', 'Tendencia de 6 meses'], ['presupuestos', 'Presupuestos'], ['recientes', 'Últimos movimientos'], ['recurrentes', 'Próximos recurrentes']];
  return `<div class="head"><h1>Ajustes</h1></div>
  <div class="grid">
    <section class="card half">
      <h2>Apariencia</h2>
      <div class="seg" role="group" aria-label="Tema">${[['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([v, l]) => `<button data-action="theme" data-theme="${v}" aria-pressed="${s.theme === v}">${l}</button>`).join('')}</div>
      <h2 style="margin:18px 0 8px">Widgets del inicio</h2>
      <div class="stack" style="gap:8px">${W.map(([k, l]) => `<label class="check"><input type="checkbox" data-widget="${k}" ${s.widgets.includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div>
      <p class="small muted" style="margin-top:12px">Vista compacta para la pantalla de inicio del teléfono: <a href="/widget.html">abrir widget</a>. Instala la app desde el menú del navegador («Instalar» o «Agregar a inicio»).</p>
    </section>
    <section class="card half">
      <h2>Moneda</h2>
      <label>Moneda principal<select data-setting="baseCurrency">${opts(S.currencies, s.baseCurrency)}</select></label>
      <p class="small muted" style="margin-top:6px">Los movimientos en otra moneda se convierten solos. Tasas: ${S.rates?.live ? 'actualizadas el ' + new Date(S.rates.fetchedAt).toLocaleDateString('es') : 'de referencia aproximadas (sin conexión al servicio de tasas)'}.</p>
      <h2 style="margin:18px 0 8px">Conversor</h2>
      <form class="row nowrap" data-form="convert"><input name="amount" type="number" step="any" min="0" value="100" aria-label="Monto"><select name="from" aria-label="Moneda de origen">${opts(S.currencies, s.baseCurrency === 'USD' ? 'EUR' : 'USD')}</select><button class="btn">Convertir</button></form>
      <p id="convert-out" class="num" style="margin-top:8px"></p>
    </section>
    <section class="card">
      <h2>Inteligencia artificial</h2>
      <p>${S.ai ? `${esc(S.aiProvider || 'El proveedor')} recibe el texto que analizas y los datos de tus movimientos cuando consultas al asistente.` : 'El analizador local está activo. Para usar OpenAI o Gemini, configura el proveedor y su clave en <code>.env</code> y reinicia el servidor.'}</p>
    </section>
    <section class="card">
      <h2>Automatizaciones</h2>
      <p class="muted small">WhatsApp, notificaciones bancarias de Android y Atajos de Apple envían texto a esta app. El paso a paso completo está en el archivo README.md.</p>
      <div class="fields" style="margin:12px 0">
        <label>Dirección de entrada<input readonly value="${esc(origin)}/api/ingest" onfocus="this.select()"></label>
        <label>Token secreto<span class="row nowrap"><input readonly id="token" type="password" value="${esc(s.token)}"><button type="button" class="btn" data-action="token-show">Ver</button><button type="button" class="btn" data-action="token-copy">Copiar</button></span></label>
      </div>
      <details><summary>📱 Android: notificaciones bancarias</summary><ol>
        <li>Instala una app de automatización como MacroDroid o Tasker.</li>
        <li>Crea una regla con disparador «Notificación recibida» de la app de tu banco.</li>
        <li>Acción «Petición HTTP POST» a la dirección de entrada, con la cabecera <code>Authorization: Bearer TU_TOKEN</code>.</li>
        <li>Cuerpo JSON: <code>{"source":"notificacion","title":"[título]","text":"[texto de la notificación]"}</code>.</li>
      </ol></details>
      <details><summary>🍎 Apple Shortcuts (Atajos)</summary><ol>
        <li>Crea un atajo con «Solicitar entrada» o «Dictar texto».</li>
        <li>Agrega «Obtener contenido de URL»: método POST a la dirección de entrada, cabecera <code>Authorization: Bearer TU_TOKEN</code>.</li>
        <li>Cuerpo JSON: <code>{"source":"atajo","text":"[texto]"}</code>. Muestra el campo <code>message</code> de la respuesta.</li>
        <li>Opcional: lánzalo con Siri («Oye Siri, registrar gasto») o al usar Apple Pay con una automatización.</li>
      </ol></details>
      <details><summary>💬 WhatsApp ${S.whatsapp ? '<span class="chip">Configurado</span>' : ''}</summary><ol>
        <li>Crea una app en Meta for Developers con el producto WhatsApp (Cloud API).</li>
        <li>Webhook: <code>${esc(origin)}/webhook/whatsapp</code> (debe ser una URL pública HTTPS) y como token de verificación usa tu token secreto.</li>
        <li>Define <code>WHATSAPP_TOKEN</code>, <code>WHATSAPP_PHONE_ID</code> y <code>WHATSAPP_ALLOWED_NUMBERS</code> en <code>.env</code>.</li>
        <li>Escribe «almuerzo 20 mil y taxi 12 mil» para registrar, o «? cuánto gasté este mes» para consultar.</li>
      </ol></details>
      <div class="row" style="margin-top:12px"><button class="btn" data-action="token-regen">Generar token nuevo</button></div>
    </section>
    <section class="card">
      <h2>Datos</h2>
      <div class="row"><button class="btn" data-action="demo">Cargar datos de ejemplo</button><button class="btn" data-action="import">Importar CSV</button><a class="btn" href="/api/export.csv" download>Exportar CSV</a><a class="btn" href="/api/backup.json" download>Descargar respaldo completo</a><button class="btn danger" data-action="reset">Borrar todos los datos</button>${S.cloud ? '<button class="btn" data-action="logout">Cerrar sesión</button>' : ''}</div>
    </section>
  </div>`;
}

const VIEWS = { inicio: viewInicio, movimientos: viewMovimientos, presupuestos: viewPresupuestos, recurrentes: viewRecurrentes, listas: viewListas, asistente: viewAsistente, ajustes: viewAjustes };

function render() {
  document.body.classList.toggle('shared', !!sharedCode);
  if (sharedCode) { $('#main').innerHTML = ui.list ? viewLista() : '<p class="empty">Lista no encontrada.</p>'; return; }
  $('#nav').innerHTML = `<div class="brand"><img src="/bolsillo-logo-192.png" alt="">Finanzas</div>` +
    NAV.map(([v, ico, label]) => `<button data-action="go" data-view="${v}" aria-label="${label}" title="${label}" ${ui.view === v ? 'aria-current="page"' : ''}><span class="ico" aria-hidden="true">${ico}</span><span class="nav-lbl">${label}</span></button>`).join('');
  const draft = $('#capture')?.value;
  $('#main').innerHTML = VIEWS[ui.view]();
  if (draft && $('#capture')) $('#capture').value = draft;
  const chat = $('#chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
}

// ---------- Diálogo de movimiento ----------

function openFormDialog(title, formName, fields, submitLabel) {
  const dialog = $('#dialog');
  dialog.innerHTML = `<form data-form="${formName}">
    <h2 id="dialog-title">${title}</h2>
    ${fields}
    <div class="foot">
      <button type="button" class="btn" data-action="close">Cancelar</button>
      <button type="submit" class="btn primary">${submitLabel}</button>
    </div>
  </form>`;
  dialog.setAttribute('aria-labelledby', 'dialog-title');
  dialog.showModal();
}

function openTxDialog(t) {
  const isNew = !t;
  t ||= { type: 'expense', description: '', amount: '', currency: base(), category: 'Otros', date: today(), tags: [] };
  const d = $('#dialog');
  d.innerHTML = `<form data-form="tx" data-id="${t.id || ''}">
    <h2 id="dialog-title">${isNew ? 'Nuevo movimiento' : 'Editar movimiento'}</h2>
    <div class="fields dialog-fields">
      <label>Tipo<select name="type" data-retype>${opts([['expense', 'Gasto'], ['income', 'Ingreso']], t.type)}</select></label>
      <label>Fecha<input name="date" type="date" value="${esc(t.date)}" required></label>
      <label style="grid-column:1/-1">Descripción<input name="description" value="${esc(t.description)}" required></label>
      <label>Monto<input name="amount" type="number" min="0" step="any" inputmode="decimal" value="${t.amount}" required></label>
      <label>Moneda<select name="currency">${opts(S.currencies, t.currency)}</select></label>
      <label>Categoría<select name="category">${isNew ? '<option value="">Automática</option>' : ''}${catOpts(t.type, isNew ? '' : t.category)}</select></label>
      <label>Etiquetas<input name="tags" value="${esc(t.tags.join(' '))}" placeholder="viaje trabajo"></label>
    </div>
    ${!isNew && t.currency !== base() ? `<p class="small muted" style="margin-top:10px">Equivale a ${money(t.amountBase)} con la tasa actual.</p>` : ''}
    <div class="foot">
      ${isNew ? '' : '<button type="button" class="btn danger" data-action="tx-del" style="margin-right:auto">Eliminar</button>'}
      <button type="button" class="btn" data-action="close">Cancelar</button>
      <button class="btn primary">Guardar</button>
    </div>
  </form>`;
  d.setAttribute('aria-labelledby', 'dialog-title');
  d.showModal();
}

// ---------- Voz ----------

let recognition = null;
function toggleMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast('Tu navegador no permite dictado. Prueba con Chrome, Edge o Safari.');
  if (ui.listening) return recognition.stop();
  recognition = new SR();
  recognition.lang = 'es-CO';
  recognition.interimResults = true;
  recognition.continuous = false;
  const start = $('#capture').value.trim();
  recognition.onresult = (e) => {
    const text = [...e.results].map((r) => r[0].transcript).join(' ');
    const box = $('#capture');
    if (box) box.value = (start ? start + ' ' : '') + text;
  };
  recognition.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') toast(e.error === 'not-allowed' ? 'Permite el acceso al micrófono para dictar.' : 'No pude escucharte, intenta de nuevo.'); };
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
  b.textContent = ui.listening ? '🎙️ Escuchando…' : '🎙️ Dictar';
}

let captureSource = 'manual';
async function analyze(source = 'manual') {
  const text = $('#capture').value.trim();
  if (!text) return toast('Escribe o dicta un movimiento primero.');
  captureSource = source;
  const btn = $('#analyze');
  btn.disabled = true;
  btn.textContent = 'Analizando…';
  try {
    const out = await api('/api/parse', { method: 'POST', body: { text } });
    ui.preview = out.items;
    ui.engine = out.engine;
    if (out.warning) toast(out.warning);
    $('#preview').innerHTML = previewHtml();
  } finally { btn.disabled = false; btn.textContent = 'Analizar'; }
}

function syncPreview() {
  document.querySelectorAll('.preview-item').forEach((el) => {
    const it = ui.preview[+el.dataset.i];
    el.querySelectorAll('[data-f]').forEach((inp) => { it[inp.dataset.f] = inp.dataset.f === 'tags' ? inp.value.split(/[\s,]+/).filter(Boolean) : inp.value; });
  });
}

async function ask(question) {
  question = question.trim();
  if (!question || ui.asking) return;
  const history = ui.chat.slice(-12).filter(m => m.role === 'user' || m.completed).map(m => ({
    role: m.role === 'bot' ? 'assistant' : 'user', text: m.text,
  }));
  ui.asking = true;
  const reply = { role: 'bot', text: S.aiProvider ? `Esperando a ${S.aiProvider}…` : 'Pensando…' };
  ui.chat.push({ role: 'user', text: question }, reply);
  render();
  try {
    const out = await api('/api/ask', { method: 'POST', body: { question, history } });
    ui.chatEngine = out.engine;
    reply.text = out.answer;
    reply.warning = out.warning;
    reply.draft = out.draft;
    reply.completed = true;
  } catch (e) { reply.text = 'No pude responder: ' + e.message; }
  finally {
    ui.asking = false;
    if (S && ui.view === 'asistente') {
      const input = $('[data-form="ask"] input');
      const draft = input?.value;
      const focused = document.activeElement === input;
      render();
      const nextInput = $('[data-form="ask"] input');
      nextInput.value = draft || '';
      if (focused) nextInput.focus({ preventScroll: true });
    }
  }
}

async function chatDecision(el) {
  const { id, decision } = el.dataset;
  const message = ui.chat.find(m => m.draft?.id === id);
  if (!message || message.draftBusy || message.draftStatus) return;
  message.draftBusy = true;
  message.draftError = null;
  render();
  try {
    await api(`/api/ask/proposals/${id}/${decision}`, { method: 'POST' });
    message.draftStatus = decision === 'confirm' ? 'saved' : 'discarded';
  } catch (error) {
    message.draftError = error.message;
    if (error.status === 404) message.draftStatus = 'expired';
  } finally {
    message.draftBusy = false;
    if (S && ui.view === 'asistente') render();
  }
  if (message.draftStatus === 'saved') {
    try { await reload(); } catch (error) { toast(error.message); }
  }
}

async function openList(code) {
  ui.list = await api('/api/lists/' + code);
  render();
}
const listApi = async (path, o) => { ui.list = { ...(await api(`/api/lists/${ui.list.code}${path}`, o)), baseCurrency: ui.list.baseCurrency, cloud: ui.list.cloud }; if (!sharedCode) S = await api('/api/state'); render(); };

// ---------- Acciones ----------

const actions = {
  go(el) { ui.view = el.dataset.view; if (ui.view !== 'listas') ui.list = null; render(); $('#main').focus({ preventScroll: true }); scrollTo(0, 0); },
  month(el) {
    ui.budgetMonth = shiftMonth(ui.budgetMonth, +el.dataset.n);
    const draft = formData($('[data-form="budgets"]'));
    render();
    const form = $('[data-form="budgets"]');
    for (const [name, value] of Object.entries(draft)) form.elements.namedItem(name).value = value;
    $(`[data-action="month"][data-n="${el.dataset.n}"]`).focus({ preventScroll: true });
  },
  analyze: () => analyze('manual'),
  mic: toggleMic,
  new: () => openTxDialog(),
  edit(el) { openTxDialog(S.transactions.find((t) => t.id === el.dataset.id)); },
  close() { $('#dialog').close(); },
  async 'tx-del'(el) {
    await api('/api/transactions/' + el.closest('form').dataset.id, { method: 'DELETE' });
    $('#dialog').close(); toast('Movimiento eliminado'); await reload();
  },
  'pv-type'(el) { syncPreview(); const it = ui.preview[+el.dataset.i]; it.type = el.dataset.type; if (!S.categories[it.type].includes(it.category)) it.category = S.categories[it.type].at(-1); $('#preview').innerHTML = previewHtml(); },
  'pv-remove'(el) { syncPreview(); ui.preview.splice(+el.dataset.i, 1); if (!ui.preview.length) ui.preview = null; $('#preview').innerHTML = previewHtml(); },
  'pv-cancel'() { ui.preview = null; $('#preview').innerHTML = ''; },
  async 'pv-save'() {
    syncPreview();
    const { saved } = await api('/api/transactions', { method: 'POST', body: { items: ui.preview, source: captureSource } });
    ui.preview = null;
    $('#capture').value = '';
    toast(`${saved.length} movimiento(s) guardado(s)`);
    await reload();
  },
  'filter-cat'(el) { if (!S.categories.expense.includes(el.dataset.cat)) return; ui.filters = { q: '', type: 'expense', category: el.dataset.cat, month: today().slice(0, 7), tag: '' }; ui.view = 'movimientos'; render(); },
  tag(el) { ui.filters.tag = ui.filters.tag === el.dataset.tag ? '' : el.dataset.tag; render(); },
  import() { $('#csv-file').click(); },
  async logout() { await api('/api/session/logout', { method: 'POST' }); location.reload(); },
  async demo() { await api('/api/demo', { method: 'POST' }); toast('Datos de ejemplo cargados'); await reload(); },
  async reset() {
    if (!confirm('Se borrarán todos los movimientos, presupuestos, recurrentes y listas. Esta acción no se puede deshacer. ¿Continuar?')) return;
    await api('/api/reset', { method: 'POST' }); toast('Datos borrados'); await reload();
  },
  async theme(el) { await api('/api/settings', { method: 'PUT', body: { theme: el.dataset.theme } }); await reload(); },
  'token-show'(el) { const i = $('#token'); i.type = i.type === 'password' ? 'text' : 'password'; el.textContent = i.type === 'password' ? 'Ver' : 'Ocultar'; },
  async 'token-copy'() { await navigator.clipboard.writeText(S.settings.token); toast('Token copiado'); },
  async 'token-regen'() {
    if (!confirm('El token actual dejará de funcionar en tus automatizaciones. ¿Generar uno nuevo?')) return;
    await api('/api/settings', { method: 'PUT', body: { regenerateToken: true } }); toast('Token nuevo generado'); await reload();
  },
  'rec-new': openRecurringDialog,
  async 'rec-toggle'(el) { await api('/api/recurring/' + el.dataset.id, { method: 'PUT', body: { active: el.dataset.active !== 'true' } }); await reload(); },
  async 'rec-del'(el) { if (!confirm('¿Eliminar esta transacción recurrente? Los movimientos ya creados se conservan.')) return; await api('/api/recurring/' + el.dataset.id, { method: 'DELETE' }); await reload(); },
  'list-open': (el) => openList(el.dataset.code),
  'list-new': openListDialog,
  'list-expense-new': openListExpenseDialog,
  'list-member-new': () => openFormDialog('Agregar persona', 'list-member',
    '<label>Nombre<input name="name" placeholder="Nombre de la persona" required></label>', 'Agregar'),
  'list-back'() { ui.list = null; render(); },
  async 'list-share'() {
    const link = `${location.origin}/?lista=${ui.list.code}`;
    try { await navigator.clipboard.writeText(link); toast('Enlace copiado. Funciona para quien pueda abrir esta dirección.'); } catch { prompt('Copia el enlace:', link); }
  },
  async 'list-del'() {
    if (!confirm(`¿Eliminar la lista «${ui.list.name}» con todos sus gastos?`)) return;
    await api('/api/lists/' + ui.list.code, { method: 'DELETE' }); ui.list = null; await reload();
  },
  'list-settle': (el) => listApi('/expenses', { method: 'POST', body: { description: 'Pago', amount: +el.dataset.amount, paidBy: el.dataset.from, participants: [el.dataset.to], settlement: true } }),
  'list-exp-del': (el) => listApi('/expenses/' + el.dataset.id, { method: 'DELETE' }),
  ask: (el) => ask(el.dataset.q),
  'chat-decision': chatDecision,
};

const forms = {
  async tx(data, form) {
    const id = form.dataset.id;
    await api(id ? '/api/transactions/' + id : '/api/transactions', { method: id ? 'PUT' : 'POST', body: data });
    $('#dialog').close(); toast('Movimiento guardado'); await reload();
  },
  async budgets(data) { await api('/api/budgets', { method: 'PUT', body: data }); toast('Presupuestos guardados'); await reload(); },
  async recurring(data) { await api('/api/recurring', { method: 'POST', body: data }); $('#dialog').close(); toast('Recurrente agregado'); await reload(); },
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
  async convert(data) {
    const out = await api(`/api/convert?amount=${encodeURIComponent(data.amount)}&from=${data.from}`);
    $('#convert-out').textContent = `${money(out.amount, out.from)} = ${money(out.result, out.to)}${out.live ? '' : ' (tasa de referencia)'}`;
  },
};

// ---------- Eventos ----------

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  if (el.tagName === 'BUTTON' && el.type === 'submit' && el.closest('form')) e.preventDefault();
  run(() => actions[el.dataset.action](el));
});

document.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  run(() => forms[form.dataset.form](formData(form), form));
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { ui.filters.q = e.target.value; $('#tx-list').innerHTML = txListHtml(); }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.filter) { ui.filters[t.dataset.filter] = t.value; render(); }
  else if (t.dataset.retype !== undefined) {
    // Al cambiar gasto/ingreso se actualizan las categorías disponibles
    const sel = t.form.elements.category;
    const auto = sel.querySelector('option[value=""]') ? '<option value="">Automática</option>' : '';
    sel.innerHTML = auto + catOpts(t.value);
  } else if (t.dataset.widget) {
    const widgets = [...document.querySelectorAll('[data-widget]:checked')].map((c) => c.dataset.widget);
    run(async () => { S.settings = await api('/api/settings', { method: 'PUT', body: { widgets } }); });
  } else if (t.dataset.setting === 'baseCurrency') {
    run(async () => { await api('/api/settings', { method: 'PUT', body: { baseCurrency: t.value } }); toast('Moneda actualizada; se recalcularon los movimientos'); await reload(); });
  } else if (t.id === 'csv-file' && t.files[0]) {
    run(async () => {
      const file = t.files[0];
      t.value = '';
      const body = await file.text();
      const preview = await api('/api/import/preview', { method: 'POST', body });
      const details = `${preview.duplicates} posible(s) duplicado(s) y ${preview.skipped} fila(s) inválida(s) se omitirán.`;
      if (!preview.pending) { toast(`No hay movimientos nuevos. ${details}`); return; }
      if (!confirm(`¿Importar ${preview.pending} movimiento(s)?\n${details}`)) return;
      const out = await api('/api/import', { method: 'POST', body });
      toast(`${out.imported} movimiento(s) importado(s), ${out.duplicates} duplicado(s) y ${out.skipped} fila(s) inválida(s) omitidos.`);
      await reload();
    });
  }
});

document.addEventListener('keydown', (e) => {
  if (e.target.id === 'capture' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); run(() => analyze('manual')); }
});

// Tooltip del gráfico
const tip = $('#tip');
document.addEventListener('pointermove', (e) => {
  const hit = e.target.closest?.('[data-tip]');
  if (!hit) { tip.hidden = true; return; }
  tip.textContent = ui.tips[+hit.dataset.tip] || '';
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(e.clientX + 14, innerWidth - r.width - 8)) + 'px';
  tip.style.top = Math.max(8, e.clientY - r.height - 12) + 'px';
});

// ---------- Inicio ----------

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (form.id !== 'login-form') return;
  event.preventDefault();
  const button = form.querySelector('button');
  const values = Object.fromEntries(new FormData(form));
  button.disabled = true;
  $('#login-error').textContent = '';
  try {
    await api('/api/session/login', { method: 'POST', body: values });
    location.reload();
  } catch (e) {
    $('#login-error').textContent = e.message;
    form.elements.password.value = '';
    button.disabled = false;
  }
});

async function start() {
  if (sharedCode) {
    try { ui.list = await api('/api/lists/' + encodeURIComponent(sharedCode)); } catch (e) { if (e.status === 401) return; ui.list = null; }
    render();
    return;
  }
  await reload();
  if (params.get('accion') === 'nuevo') $('#capture')?.focus();
}

start().catch((error) => {
  if (error.status === 401) return;
  $('#main').innerHTML = `<section class="card">
    <h1>No pudimos abrir Finanzas</h1>
    <p>${esc(navigator.onLine ? error.message : 'Conéctate a internet para cargar tus datos.')}</p>
    <button class="btn primary" id="retry-start">Reintentar</button>
  </section>`;
  $('#retry-start').addEventListener('click', () => location.reload());
});
