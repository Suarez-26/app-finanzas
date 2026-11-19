// Interfaz de la app de finanzas (sin dependencias).
import { PLAN_PERIODS, periodBounds, limitOccurrence } from './plan-periods.js';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const emptyFilters = () => ({ q: '', type: '', category: '', month: '', tag: '', accountId: '', recurring: '', from: '', to: '', min: '', max: '' });
function shiftDay(date, days) {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return iso(d);
}
const ZERO_DECIMAL = new Set(['COP', 'CLP', 'ARS', 'JPY', 'PYG']);

const params = new URLSearchParams(location.search);
const sharedCode = params.get('lista');

let S = null; // estado del servidor
const ui = {
  view: 'inicio',
  prevView: 'inicio',
  prevNavIdx: 0,
  txDetailId: null,
  trDetailId: null,
  hideDetailAmount: false,
  preview: null,
  engine: null,
  filters: emptyFilters(),
  chat: [],
  asking: false,
  chatEngine: null,
  list: null,
  tips: [],
  listening: false,
  planTab: 'active',
  captureText: '',
};

// Íconos de línea propios (trazo de 24 px). Se ven igual en todos los teléfonos.
const svg = (d, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const UI = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
  list: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  plan: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  users: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><circle cx="16.5" cy="9.5" r="2.2"/><path d="M16.5 14a4.5 4.5 0 0 1 4 4.5"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  logout: '<path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M16 14h2"/>',
  bank: '<path d="M3 9 12 4l9 5z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18M7 15h4"/>',
  eye: '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5"/><path d="M6.7 6.7C4.2 8.3 2 12 2 12s3.5 6.5 10 6.5c1.8 0 3.4-.4 4.8-1"/><path d="M19.8 16.5C21.2 14.7 22 12 22 12s-3.5-6.5-10-6.5c-.8 0-1.6.1-2.3.2"/>',
  pencil: '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  note: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
  trendSpark: '<path d="M3 17l5.5-5.5 4 4L20 8"/><circle cx="20" cy="8" r="2" fill="currentColor" stroke="none"/>',
  trendUp: '<path d="m3 17 6-6 4 4 7-8m-6 0h6v6"/>',
  trendDown: '<path d="m3 7 6 6 4-4 7 8m-6 0h6v-6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  tag: '<path d="M3 11V4h7l10 10-7 7z"/><circle cx="7" cy="8" r="1"/>',
  sliders: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="var(--surface)"/><circle cx="15" cy="17" r="2.5" fill="var(--surface)"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5h4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="m12 12 8-8m-4 0h4v4"/>',
  shield: '<path d="M12 3 5 6v5a10 10 0 0 0 7 10 10 10 0 0 0 7-10V6zM12 8v4m0 4h.01"/>',
  analytics: '<path d="M21 12A9 9 0 1 1 12 3v9z"/><path d="M21.2 9A9 9 0 0 0 15 2.8V9z"/>',
};
const ico = (name) => svg(UI[name]);
const UI_SOLID = {
  home: '<path fill="currentColor" stroke="none" fill-rule="evenodd" clip-rule="evenodd" d="M12 2.4 2.6 10a1 1 0 0 0 .6 1.8H4v8.2A1.8 1.8 0 0 0 5.8 21.8H9.5v-5.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v5.5h3.7a1.8 1.8 0 0 0 1.8-1.8V11.8h.8a1 1 0 0 0 .6-1.8L12 2.4z"/>',
  list: '<path fill="currentColor" stroke="none" fill-rule="evenodd" clip-rule="evenodd" d="M6.5 3A3.5 3.5 0 0 0 3 6.5v11A3.5 3.5 0 0 0 6.5 21h11a3.5 3.5 0 0 0 3.5-3.5v-11A3.5 3.5 0 0 0 17.5 3h-11zM7 8.5a1 1 0 0 1 1-1h8a1 1 0 1 1 0 2H8a1 1 0 0 1-1-1zm0 4a1 1 0 0 1 1-1h8a1 1 0 1 1 0 2H8a1 1 0 0 1-1-1zm1 3a1 1 0 1 0 0 2h5a1 1 0 1 0 0-2H8z"/>',
  analytics: '<path fill="currentColor" stroke="none" d="M11 3.05A9 9 0 1 0 20.95 13H11V3.05z"/><path fill="currentColor" stroke="none" d="M13 2.05V11h8.95A9 9 0 0 0 13 2.05z" opacity=".85"/>',
  plan: '<rect x="3" y="10" width="4.5" height="10" rx="1.5" fill="currentColor" stroke="none"/><rect x="9.75" y="4" width="4.5" height="16" rx="1.5" fill="currentColor" stroke="none"/><rect x="16.5" y="13" width="4.5" height="7" rx="1.5" fill="currentColor" stroke="none"/>',
  chat: '<path fill="currentColor" stroke="none" d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9.4L4.2 21.2A.7.7 0 0 1 3 20.7V6a2 2 0 0 1 2-2z"/>',
  users: '<circle cx="9" cy="8.5" r="3.2" fill="currentColor" stroke="none"/><path fill="currentColor" stroke="none" d="M3 19.5a6 6 0 0 1 12 0v.5H3v-.5z"/><circle cx="16.8" cy="9.5" r="2.4" fill="currentColor" stroke="none"/><path fill="currentColor" stroke="none" d="M16.2 14a5 5 0 0 1 4.8 5v1h-4.5v-.5a7.3 7.3 0 0 0-1.4-4.3c.3-.8.7-1.2 1.1-1.2z"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.6" fill="currentColor"/><circle cx="8" cy="17" r="2.6" fill="currentColor"/>',
};
const navIco = (name, active) => svg(active && UI_SOLID[name] ? UI_SOLID[name] : UI[name]);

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

// Cada categoría tiene su ícono y su color.
const CATS = {
  Comida: ['#f97316', '<path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3"/><path d="M17 21V3c-2 2-3 4.5-3 8h3"/>'],
  Mercado: ['#16a34a', '<circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/><path d="M3 4h2.5l2.2 11h10.3L20 7.5H6.6"/>'],
  Transporte: ['#2563eb', '<path d="M4 17v-5l2.2-5.5h11.6L20 12v5"/><path d="M4 12h16"/><circle cx="7.5" cy="17" r="1.8"/><circle cx="16.5" cy="17" r="1.8"/>'],
  Vivienda: ['#7c3aed', '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>'],
  Servicios: ['#ca8a04', '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'],
  Salud: ['#e11d48', '<path d="M12 21s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 6-8 11-8 11z"/>'],
  Entretenimiento: ['#c026d3', '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>'],
  Compras: ['#db2777', '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'],
  Educación: ['#0891b2', '<path d="M12 6v14M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2z"/>'],
  Viajes: ['#0d9488', '<path d="M21 3 3 10.5l7 2.5 2.5 7z"/><path d="m10 13 4-4"/>'],
  Mascotas: ['#a16207', '<circle cx="7" cy="9" r="1.8"/><circle cx="12" cy="6.5" r="1.8"/><circle cx="17" cy="9" r="1.8"/><path d="M12 12c-3 0-5 2.5-5 5 0 1.5 1.2 2.3 2.5 2 1-.3 1.6-.6 2.5-.6s1.5.3 2.5.6c1.3.3 2.5-.5 2.5-2 0-2.5-2-5-5-5z"/>'],
  Regalos: ['#dc2626', '<rect x="4" y="9" width="16" height="12" rx="1.5"/><path d="M3 9h18M12 9v12M12 9c-1.5-4-6-4-5-1 .5 1.2 3 1 5 1zm0 0c1.5-4 6-4 5-1-.5 1.2-3 1-5 1z"/>'],
  Finanzas: ['#4f46e5', '<path d="M3 9 12 3l9 6z"/><path d="M5 9v9M9.5 9v9M14.5 9v9M19 9v9M3 21h18"/>'],
  Otros: ['#64748b', '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/>'],
  Salario: ['#059669', '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>'],
  Freelance: ['#0891b2', '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M2.5 19h19"/>'],
  Ventas: ['#ea580c', '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/>'],
  Inversiones: ['#16a34a', '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>'],
  Reembolsos: ['#7c3aed', '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'],
  'Otros ingresos': ['#059669', '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.7.8-2.7 2s1 1.8 2.7 2 2.7.8 2.7 2-1.2 2-2.7 2c-1 0-2-.5-2.5-1.5M12 6v2M12 16v2"/>'],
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
// [vista, ícono, nombre, solo en escritorio]
const NAV = [
  ['inicio', 'home', 'Inicio'],
  ['movimientos', 'list', 'Movimientos'],
  ['resumen', 'analytics', 'Resumen'],
  ['plan', 'plan', 'Plan'],
  ['asistente', 'chat', 'Asistente'],
  ['listas', 'users', 'Listas', true],
  ['ajustes', 'settings', 'Ajustes', true],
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
const fullDateLabel = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }); };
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

const brandHtml = () => `<div class="brand"><img src="/bolsillo-logo-192.png" alt=""><span>Bols<span class="brand-i">ı</span>llo</span></div>`;

function showLogin() {
  S = null;
  ui.list = null;
  $('#nav').innerHTML = '';
  [...document.querySelectorAll('dialog[open]')].reverse().forEach((dialog) => dialog.close());
  $('#main').innerHTML = `<div class="login">${brandHtml()}
    <section class="card"><h2>Inicia sesión</h2>
    <p class="small muted">La app recordará tu sesión en este dispositivo.</p>
    <form class="stack" id="login-form">
    <label>Correo electrónico<input name="email" type="email" required autocomplete="username"></label>
    <label>Contraseña<input name="password" type="password" required autocomplete="current-password"></label>
    <button class="btn primary">Entrar</button><p role="alert" id="login-error"></p>
    </form></section></div>`;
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
  const input = form.elements.namedItem('amount');
  if (input?.hasAttribute('data-grouped-amount')) data.amount = amountNumber(input.value);
  return data;
}

function groupAmount(value) {
  const [whole, fraction] = value.replace(/\./g, '').split(',');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (fraction === undefined ? '' : ',' + fraction);
}

function amountNumber(value) {
  return /^\d*(?:\.\d+)*(?:,\d*)?$/.test(value) ? Number(value.replace(/\./g, '').replace(',', '.')) : NaN;
}

function formatSavedAmount(value) {
  return value === '' ? '' : groupAmount(Number(value).toLocaleString('es-CO', { useGrouping: false, maximumFractionDigits: 20 }));
}

function syncGroupedAmount(input) {
  const raw = input.value;
  if (/^[\d.]*(?:,\d*)?$/.test(raw)) {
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
  const valid = Number.isFinite(amount) && amount > 0;
  input.setCustomValidity(!input.value ? '' : tooPrecise ? 'Usa hasta dos decimales.' : valid ? '' : 'Escribe un monto mayor que cero.');
}

// ---------- Componentes ----------

/** Encabezado de cada pantalla. En el teléfono incluye el botón que abre Listas y Ajustes. */
function head(title, { extra = '', sub = '', cls = '' } = {}) {
  return `<div class="head ${cls}"><div>${sub ? `<div class="head-sub">${esc(sub)}</div>` : ''}<h1>${esc(title)}</h1></div>
    <div class="row">${extra}<button class="btn icon more" data-action="more" aria-label="Listas, ajustes y más">${ico('user')}</button></div></div>`;
}

function safeMoney(n, cur) {
  try { return money(n, cur); } catch { return money(n); }
}

function txRow(t) {
  const meta = [esc(t.category)];
  const acc = accountById(t.accountId);
  if (acc) meta.push(`<span class="chip">${esc(acc.name)}</span>`);
  if (SOURCES[t.source]) meta.push(`<span class="chip">${SOURCES[t.source]}</span>`);
  t.tags.forEach((g) => meta.push(`<span class="chip">#${esc(g)}</span>`));
  const foreign = t.currency !== base() ? `<div class="meta num">${safeMoney(t.amount, t.currency)}</div>` : '';
  return `<button class="tx" data-action="detail" data-id="${esc(t.id)}">
    ${catIcon(t.category, '', t.type)}
    <span class="grow"><div class="title">${esc(t.description)}</div><div class="meta">${meta.join(' · ')}</div></span>
    <span style="text-align:right"><div class="amount num ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '−'}${money(t.amountBase)}</div>${foreign}</span>
  </button>`;
}

function viewTxDetail(t) {
  const [catColor, catPath] = categoryLook(t.category, t.type);
  const acc = accountById(t.accountId);
  const isIncome = t.type === 'income';
  const sign = isIncome ? '+' : '−';
  const amountText = ui.hideDetailAmount ? `${sign}$ •••••` : `${sign}${safeMoney(t.amount, t.currency)}`;
  const foreign = !ui.hideDetailAmount && t.currency !== base() ? `<div class="tx-ticket-sub num">${money(t.amountBase)}</div>` : '';
  const isAi = t.source === 'chat';
  const originLabel = isAi ? 'IA' : t.source === 'voz' ? 'Voz' : (SOURCES[t.source] || 'Manual');
  return `<div class="detail-wrap">
    <header class="detail-head">
      <div class="detail-head-l">
        <button type="button" class="btn circle-btn" data-action="detail-back" aria-label="Volver">${ico('back')}</button>
        <h1>Detalle</h1>
      </div>
      <div class="detail-head-r">
        <button type="button" class="btn circle-btn" data-action="detail-hide" aria-label="${ui.hideDetailAmount ? 'Mostrar monto' : 'Ocultar monto'}" aria-pressed="${ui.hideDetailAmount}">${ico(ui.hideDetailAmount ? 'eyeOff' : 'eye')}</button>
        <button type="button" class="btn circle-btn" data-action="edit" data-id="${esc(t.id)}" aria-label="Editar movimiento">${ico('pencil')}</button>
      </div>
    </header>
    <article class="tx-ticket">
      <div class="tx-ticket-top">
        <span class="tx-ticket-cat" style="--cat:${catColor}" aria-hidden="true">${svg(catPath)}</span>
        <div class="tx-ticket-titles">
          <div class="tx-ticket-title">${esc(t.description)}</div>
          <div class="tx-ticket-kind ${isIncome ? 'pos' : 'neg'}">${isIncome ? 'INGRESO' : 'GASTO'}</div>
        </div>
        <div class="tx-ticket-amount-col">
          <div class="tx-ticket-amount num ${isIncome ? 'pos' : ''}">${esc(amountText)}</div>
          ${foreign}
        </div>
      </div>
      <div class="tx-ticket-sep" aria-hidden="true"></div>
      <div class="tx-ticket-meta">
        <div class="tx-ticket-row"><span class="tx-ticket-k">Categoría</span><span class="tx-ticket-v"><span class="tx-dot" style="--cat:${catColor}" aria-hidden="true"></span>${esc(t.category)}</span></div>
        <div class="tx-ticket-row"><span class="tx-ticket-k">Fecha</span><span class="tx-ticket-v">${esc(fullDateLabel(t.date))}</span></div>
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
        <button type="button" class="tag-pill add" data-action="edit" data-id="${esc(t.id)}">+ #</button>
      </div>
    </article>
  </div>`;
}

function meter(cat, used, limit) {
  const pct = limit ? (used / limit) * 100 : 0;
  const cls = pct > 100 ? 'over' : pct >= 80 ? 'warn' : '';
  const left = pct > 100 ? `excedido por ${money(used - limit)}` : `quedan ${money(limit - used)}`;
  const status = pct > 100 ? 'Límite superado' : pct >= 80 ? 'Cerca del límite' : '';
  return `<div class="meter ${cls}">
    <div class="budget-summary"><span class="budget-name">${catIcon(cat, 'sm')}${esc(cat)}</span><span class="budget-amount small muted">${money(used)} de ${money(limit)} · ${left}</span></div>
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
      <span class="name">${catIcon(c, 'sm')}<span>${esc(c)}</span></span>
      <span class="track"><span class="fill" style="width:${(v / max) * 100}%"></span></span>
      <span class="val num">${money(v)} · ${Math.round((v / total) * 100)}%</span>
    </button>`).join('')}</div>`;
}

// ---------- Vistas ----------

/** Monedas del selector; conserva la del movimiento aunque no esté en la lista corta. */
const currencyOpts = (sel) => opts([...new Set([...S.currencies, sel].filter(Boolean))], sel);
const creditAccounts = () => (S?.accounts || []).filter((a) => a.type === 'credito');
const cashAccounts = () => (S?.accounts || []).filter((a) => a.type !== 'credito');
const accountOpts = (sel, accounts = S?.accounts || []) => accounts.map((a) => `<option value="${esc(a.id)}"${a.id === sel ? ' selected' : ''}>${esc(a.name)} · ${a.type === 'credito' ? 'Cupo ' : ''}${safeMoney(a.creditStatus?.available ?? a.balance, a.currency)}</option>`).join('');
const creditOptionPrompt = '<option value="">Seleccionar tarjeta</option>';
const sourceOptionPrompt = '<option value="">Seleccionar cuenta de origen</option>';

function previewSummary(it) {
  const amount = Number(it.amount);
  const when = /^\d{4}-\d{2}-\d{2}$/.test(it.date || '') ? (it.date === today() ? 'hoy' : dayLabel(it.date)) : 'hoy';
  if (it.type === 'transfer') {
    const fromAcc = accountById(it.fromAccountId);
    const toAcc = accountById(it.toAccountId);
    const toLabel = it.toAccountId === '__new__' && it.toAccountName ? `${it.toAccountName} (nuevo bolsillo)` : (toAcc?.name || 'Destino');
    return `<span class="cat" style="--cat:#2563eb" aria-hidden="true">${ico(toAcc?.type === 'credito' || it.creditAction ? 'card' : 'repeat')}</span>
      <span class="grow"><div class="item-title">${esc(it.description || 'Transferencia')}</div><div class="item-meta">${esc(fromAcc?.name || 'Elegir origen')} → ${esc(toLabel)} · ${esc(when)}</div></span>
      <span class="item-amount num">${Number.isFinite(amount) && amount > 0 ? safeMoney(amount, it.currency || fromAcc?.currency || base()) : ''}</span>
      ${svg(UI.chev, 'i chev')}`;
  }
  const acc = accountById(it.creditAction ? it.accountId : it.accountId || S.settings.defaultAccountId);
  return `${catIcon(it.category, '', it.type)}
    <span class="grow"><div class="item-title">${esc(it.description || it.category)}</div><div class="item-meta">${esc(it.category)}${acc ? ` · ${esc(acc.name)}` : it.creditAction ? ' · Elegir tarjeta' : ''} · ${esc(when)}</div></span>
    <span class="item-amount num ${it.type === 'income' ? 'pos' : ''}">${it.type === 'income' ? '+' : '−'}${Number.isFinite(amount) ? safeMoney(amount, it.currency || base()) : ''}</span>
    ${svg(UI.chev, 'i chev')}`;
}

/** Tras guardar compras, avisa si alguna de esas tarjetas quedó por encima de su cupo. */
function warnOverLimit(accountIds) {
  const card = creditAccounts().find((a) => a.creditStatus?.overLimit > 0 && accountIds.includes(a.id));
  if (card) toast(`${card.name} supera el cupo por ${safeMoney(card.creditStatus.overLimit, card.currency)}`);
}

/** Nota de una compra con tarjeta; avisa si, sumada a las compras anteriores del mismo mensaje, supera el cupo disponible. */
function creditPurchaseNote(card, index) {
  const status = card.creditStatus;
  const used = ui.preview.slice(0, index + 1)
    .filter((it) => it.type !== 'transfer' && it.type !== 'income' && it.accountId === card.id && (it.currency || base()) === card.currency)
    .reduce((total, it) => total + (Number(it.amount) || 0), 0);
  const over = status ? Math.round((used - status.available) * 100) / 100 : 0;
  return over > 0
    ? `<p class="small credit-preview-note credit-over">Supera el cupo disponible de ${esc(card.name)} por <strong>${safeMoney(over, card.currency)}</strong>. Se registrará igual; revisa el monto o la tarjeta.</p>`
    : '<p class="muted small credit-preview-note">La compra ocupa cupo y se registra como gasto.</p>';
}

function previewHtml(open = new Set()) {
  if (!ui.preview) return '';
  if (!ui.preview.length) return '<p class="muted small" style="margin-top:12px">No encontré movimientos en ese texto. Prueba con algo como «almuerzo 20 mil».</p>';
  const n = ui.preview.length;
  return `<div class="preview">
    <div class="row between"><strong>${n} movimiento${n === 1 ? '' : 's'} detectado${n === 1 ? '' : 's'}</strong><span class="chip">${ui.engine === 'ia' ? 'Analizado con IA' : 'Analizador local'}</span></div>
    ${ui.preview.map((it, i) => {
      const isTransfer = it.type === 'transfer';
      const payment = it.creditAction === 'payment';
      const purchase = it.creditAction === 'purchase';
      const accId = purchase ? it.accountId : it.accountId || S.settings.defaultAccountId;
      const acc = accountById(accId);
      const fromAcc = accountById(payment ? it.fromAccountId : it.fromAccountId || S.settings.defaultAccountId);
      const toAcc = accountById(it.toAccountId);
      const newOpt = it.toAccountName ? `<option value="__new__"${it.toAccountId === '__new__' ? ' selected' : ''}>+ Crear bolsillo «${esc(it.toAccountName)}»</option>` : '';
      const toLabel = it.toAccountId === '__new__' && it.toAccountName ? it.toAccountName : toAcc?.name;
      const unresolved = purchase && !acc || payment && (!fromAcc || !toAcc);
      return `<details class="preview-item" data-i="${i}" ${open.has(i) || unresolved ? 'open' : ''}>
      <summary>${previewSummary(it)}</summary>
      <div class="preview-body">
        <div class="row between nowrap">
          ${it.creditAction ? `<strong>${payment ? 'Abono a tarjeta' : 'Compra con tarjeta'}</strong>` : `<div class="seg" role="group" aria-label="Tipo">
            <button type="button" data-action="pv-type" data-i="${i}" data-type="expense" aria-pressed="${it.type === 'expense' || (!isTransfer && it.type !== 'income')}">Gasto</button>
            <button type="button" data-action="pv-type" data-i="${i}" data-type="income" aria-pressed="${it.type === 'income'}">Ingreso</button>
            <button type="button" data-action="pv-type" data-i="${i}" data-type="transfer" aria-pressed="${isTransfer}" ${S.accounts.length < 2 && !it.toAccountName ? 'disabled' : ''}>Transferencia</button>
          </div>`}
          <button type="button" class="btn icon danger" data-action="pv-remove" data-i="${i}" aria-label="Quitar este movimiento">${ico('trash')}</button>
        </div>
        <div class="fields">
          <label style="grid-column:span 2">Descripción<input data-f="description" value="${esc(it.description)}"></label>
          <label>Monto<input data-f="amount" type="number" step="any" min="0" inputmode="decimal" value="${esc(it.amount)}"></label>
          <label>Moneda<select data-f="currency">${SEL}${currencyOpts(it.currency)}</select></label>
          ${isTransfer ? `
            <label>Desde<select data-f="fromAccountId">${SEL}${payment ? sourceOptionPrompt : ''}${accountOpts(payment ? it.fromAccountId : it.fromAccountId || S.settings.defaultAccountId, cashAccounts())}</select></label>
            <label>${payment ? 'Tarjeta' : 'Hacia'}<select data-f="toAccountId">${SEL}${payment ? creditOptionPrompt : newOpt}${accountOpts(it.toAccountId || (payment ? '' : S.accounts.find((a) => a.id !== (it.fromAccountId || S.settings.defaultAccountId))?.id), payment ? creditAccounts() : S.accounts)}</select></label>
            <label style="grid-column:span 2">Fecha<input data-f="date" type="date" value="${esc(it.date)}"></label>
          ` : `
            <label>Categoría<select data-f="category">${SEL}${catOpts(it.type, it.category)}</select></label>
            <label>Fecha<input data-f="date" type="date" value="${esc(it.date)}"></label>
            <label style="grid-column:span 2">${purchase ? 'Tarjeta' : 'Cuenta'}<select data-f="accountId">${SEL}${purchase ? creditOptionPrompt : ''}${accountOpts(accId, purchase ? creditAccounts() : S.accounts)}</select></label>
            <label style="grid-column:span 2">Etiquetas<input data-f="tags" value="${esc((it.tags || []).join(' '))}" placeholder="viaje trabajo"></label>
          `}
        </div>
        ${payment || toAcc?.type === 'credito'
          ? '<p class="muted small credit-preview-note">El abono baja la deuda y resta saldo de la cuenta de origen.</p>'
          : acc?.type === 'credito' ? creditPurchaseNote(acc, i) : isTransfer
          ? (fromAcc && toLabel ? `<p class="muted small" style="margin-top:8px">Moverá saldo de <strong>${esc(fromAcc.name)}</strong> a <strong>${esc(toLabel)}</strong> sin contarse como gasto ni ingreso.</p>` : '')
          : (acc ? `<p class="muted small" style="margin-top:8px">Se ${it.type === 'income' ? 'sumará a' : 'descontará de'} <strong>${esc(acc.name)}</strong> al guardar.</p>` : '')}
      </div>
    </details>`;
    }).join('')}
    <p class="muted small">Toca un movimiento para corregirlo antes de guardar.</p>
    <p class="form-error preview-error" role="alert"></p>
    <div class="preview-foot"><button class="btn primary grow" data-action="pv-save">Guardar ${n} movimiento${n === 1 ? '' : 's'}</button><button class="btn" data-action="pv-cancel">Descartar</button></div>
  </div>`;
}

function renderPreview(keepOpen = true) {
  const box = $('#preview');
  if (!box) return;
  const open = new Set(keepOpen ? [...box.querySelectorAll('.preview-item[open]')].map((el) => +el.dataset.i) : []);
  box.innerHTML = previewHtml(open);
  enhanceControls(box);
}

function openRegister() {
  $('#dialog').innerHTML = `<header class="sheet-head register-head">
      <h2 id="dialog-title">Registrar</h2>
      <button type="button" class="btn icon" data-action="close" aria-label="Cerrar registro">${ico('close')}</button>
    </header>
    <div class="register-options">
      <button type="button" class="register-option register-smart" data-action="capture-smart" autofocus>
        <span class="register-icon">${ico('spark')}</span>
        <span class="grow"><strong>Registro inteligente</strong><small>Dicta o escribe uno o varios movimientos</small></span>
        ${ico('next')}
      </button>
      <button type="button" class="register-option register-manual expense" data-action="new" data-type="expense">
        <span class="register-icon">${ico('trendDown')}</span><strong>Gasto</strong><small>Manual</small>
      </button>
      <button type="button" class="register-option register-manual income" data-action="new" data-type="income">
        <span class="register-icon">${ico('trendUp')}</span><strong>Ingreso</strong><small>Manual</small>
      </button>
      <button type="button" class="btn ghost register-transfer" data-action="transfer-new" ${S.accounts.length < 2 ? 'disabled title="Agrega otra cuenta para transferir"' : ''}>${ico('repeat')} Transferencia entre cuentas</button>
    </div>`;
  showDialog('register');
}

function openCapture() {
  const d = $('#dialog');
  d.innerHTML = `<div class="sheet-head register-subhead">
    <button type="button" class="btn icon" data-action="capture" aria-label="Volver a Registrar">${ico('back')}</button>
    <h2 id="dialog-title">Registro inteligente</h2>
    <button type="button" class="btn icon" data-action="close" aria-label="Cerrar">${ico('close')}</button></div>
    <div class="capture-box">
      <textarea id="capture" rows="3" placeholder="Ej.: almuerzo 25 mil en Nequi, o pasé 50 mil a bolsillo..." aria-label="Describe tus gastos, ingresos o transferencias"></textarea>
      <div class="capture-box-foot">
        <button type="button" class="btn icon mic-circle" data-action="mic" id="mic" aria-label="Dictar por voz">${ico('mic')}</button>
        <button type="button" class="btn primary small" data-action="analyze" id="analyze">Analizar</button>
      </div>
    </div>
    <div class="capture-hints">
      <button type="button" class="capture-hint" data-action="capture-hint" data-text="Almuerzo 20 mil">+ Almuerzo 20 mil</button>
      <button type="button" class="capture-hint" data-action="capture-hint" data-text="Uber 15 mil">+ Uber 15 mil</button>
      <button type="button" class="capture-hint" data-action="capture-hint" data-text="Pasé 50 mil a bolsillo de ahorros en Bancolombia">+ Pasé a bolsillo</button>
    </div>
    <div id="preview">${previewHtml()}</div>`;
  $('#capture').value = ui.captureText;
  showDialog('capture');
}

function openMore() {
  const item = (view, icon, label) => `<button type="button" data-action="go" data-view="${view}"><span class="cat" style="--cat:#2563eb">${ico(icon)}</span>${label}</button>`;
  $('#dialog').innerHTML = `<div class="sheet-head"><h2 id="dialog-title">Más</h2><button type="button" class="btn icon" data-action="close" aria-label="Cerrar">${ico('close')}</button></div>
    <div class="menu-list">
      ${item('listas', 'users', 'Listas compartidas')}
      ${item('ajustes', 'settings', 'Ajustes')}
      ${S.cloud ? `<button type="button" data-action="logout"><span class="cat" style="--cat:#64748b">${ico('logout')}</span>Cerrar sesión</button>` : ''}
    </div>`;
  showDialog();
}

const widgetBox = (title, body, extra = '', cls = 'half') => `<div class="widget ${cls}">
  <div class="widget-head"><h2>${esc(title)}</h2>${extra}</div>
  <section class="card">${body}</section>
</div>`;

function accountRow(a) {
  const [typeLabel] = ACCOUNT_TYPES[a.type] || ACCOUNT_TYPES.banco;
  const isDefault = a.id === S.settings.defaultAccountId;
  const credit = a.creditStatus;
  return `<button class="tx" data-action="${credit ? 'credit-detail' : 'acc-edit'}" data-id="${esc(a.id)}">
    ${accountIcon(a.type)}
    <span class="grow"><span class="title">${esc(a.name)}</span><span class="meta">${esc(typeLabel)}
      ${isDefault ? ' · <span class="chip">Predeterminada</span>' : ''}</span></span>
    <span class="account-value"><span class="amount num ${!credit && a.balance < 0 ? 'neg' : ''}">${safeMoney(credit ? credit.available : a.balance, a.currency)}</span>
      ${credit ? (credit.overLimit ? `<small class="neg">Sobrecupo ${safeMoney(credit.overLimit, a.currency)}</small>` : '<small class="muted">Cupo disponible</small>') : ''}</span>
  </button>`;
}

function accountsCard() {
  return widgetBox('Mis cuentas', `<div class="accounts-list">${(S.accounts || []).map(accountRow).join('')}</div>`,
    '<button type="button" class="btn ghost small" data-action="credit-new">+ Tarjeta</button>', '');
}

function creditReminders() {
  const cards = creditAccounts().filter((a) => a.creditStatus?.reminder)
    .sort((a, b) => a.creditStatus.reminder.daysLeft - b.creditStatus.reminder.daysLeft);
  return cards.map((a) => {
    const { dueDate, daysLeft, pending } = a.creditStatus.reminder;
    const when = daysLeft < 0 ? 'Venció' : daysLeft === 0 ? 'Vence hoy' : 'Próximo pago';
    return `<section class="card credit-reminder ${daysLeft < 0 ? 'overdue' : ''}">
      ${accountIcon('credito')}
      <div class="grow"><strong>${when} · ${esc(a.name)}</strong>
        <div class="muted small">${esc(fullDateLabel(dueDate))} · Pendiente del extracto</div>
        <div class="credit-reminder-amount num">${safeMoney(pending, a.currency)}</div>
      </div>
      <button type="button" class="btn ghost small" data-action="credit-detail" data-id="${esc(a.id)}">Ver tarjeta</button>
    </section>`;
  }).join('');
}

function viewInicio() {
  const w = new Set(S.settings.widgets);
  const currentMonth = today().slice(0, 7);
  const tx = S.transactions.filter((t) => t.date.startsWith(currentMonth));
  const exp = tx.filter((t) => t.type === 'expense');
  const inc = sum(tx.filter((t) => t.type === 'income'));
  const out = sum(exp);
  const accountsTotal = sum(cashAccounts(), (a) => a.balanceBase ?? a.balance ?? 0);
  const recent = [...S.transactions, ...(S.transfers || []).map((tr) => ({ ...tr, _kind: 'transfer' }))]
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 6);
  const hero = w.has('resumen') ? `<section class="hero home-hero" aria-labelledby="home-balance-title">
      <div class="label" id="home-balance-title">Disponible en tus cuentas</div>
      <div class="value num ${accountsTotal < 0 ? 'neg' : ''}">${money(accountsTotal)}</div>
      <div class="flows">
        <span class="in num"><small>${ico('trendUp')} Ingresos del mes</small>+${money(inc)}</span>
        <span class="out num"><small>${ico('trendDown')} Gastos del mes</small>−${money(out)}</span>
      </div>
    </section>` : '';

  const greeting = `Hola, ${S.settings.userName || 'Santiago'}`;
  return `${head(greeting, { sub: monthLabel(currentMonth), cls: 'home-head' })}
  <div class="grid home-grid">
    ${hero}
    ${creditReminders()}
    ${w.has('cuentas') ? accountsCard() : ''}
    ${w.has('recientes') ? `<section class="home-recent">
      <div class="widget-head"><h2>Movimientos</h2><button class="btn ghost small" data-action="go" data-view="movimientos">Ver todos</button></div>
      ${recent.length ? groupedTxHtml(recent) : '<div class="card"><p class="empty">Registra tu primer movimiento con el botón +.</p></div>'}
    </section>` : ''}
    ${!recent.length && !creditAccounts().length ? '<div class="section-action"><button class="btn ghost small" data-action="demo">Cargar datos de ejemplo</button></div>' : ''}
  </div>`;
}

function viewResumen() {
  const w = new Set(S.settings.widgets);
  const currentMonth = today().slice(0, 7);
  const exp = S.transactions.filter((t) => t.date.startsWith(currentMonth) && t.type === 'expense');
  const budgets = plansForToday().filter((plan) => plan.kind === 'limit' && !plan.complete && plan.range.start <= today());
  const upcoming = S.recurring.filter((r) => r.active).sort((a, b) => a.nextDate.localeCompare(b.nextDate)).slice(0, 4);

  const cards = [];
  if (w.has('presupuestos')) cards.push(widgetBox('Presupuestos',
    budgets.length ? budgets.map((plan) => meter(plan.category, plan.used, plan.amount)).join('') : '<p class="empty">Crea un límite de gasto para ver tu avance.</p>',
    '<button class="btn ghost small" data-action="go" data-view="plan" data-tab="active">Ver planes</button>'));
  if (w.has('categorias')) cards.push(widgetBox('Gastos por categoría', categoryBars(exp)));
  if (w.has('tendencia')) cards.push(widgetBox('Ingresos y gastos, últimos 6 meses', trendChart()));
  if (w.has('recurrentes') && upcoming.length) cards.push(widgetBox('Próximos cobros',
    upcoming.map((r) => `<div class="balance"><span class="row nowrap">${catIcon(r.category, 'sm')}<span>${esc(r.description)} <span class="muted small">· ${dayLabel(r.nextDate)}</span></span></span><span class="num">${r.type === 'income' ? '+' : '−'}${safeMoney(r.amount, r.currency)}</span></div>`).join(''),
    '<button class="btn ghost small" data-action="go" data-view="plan" data-tab="recurrentes">Ver todos</button>'));
  if (S.lists.length) cards.push(widgetBox('Listas compartidas',
    S.lists.slice(0, 3).map(listRow).join(''),
    '<button class="btn ghost small" data-action="go" data-view="listas">Ver todas</button>'));

  return `${head('Resumen', { sub: monthLabel(currentMonth) })}
  <div class="grid">
    ${cards.length ? cards.join('') : '<section class="card"><p class="empty">No hay tarjetas activas para mostrar. Puedes activarlas en Ajustes.</p></section>'}
  </div>`;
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
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

/** Detalle de una transferencia, con el mismo formato de tiquete que un movimiento. */
function viewTransferDetail(tr) {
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
        <button type="button" class="btn circle-btn" data-action="detail-back" aria-label="Volver">${ico('back')}</button>
        <h1>Detalle</h1>
      </div>
      <div class="detail-head-r">
        <button type="button" class="btn circle-btn" data-action="detail-hide" aria-label="${hidden ? 'Mostrar monto' : 'Ocultar monto'}" aria-pressed="${hidden}">${ico(hidden ? 'eyeOff' : 'eye')}</button>
        <button type="button" class="btn circle-btn danger" data-action="tr-del" data-id="${esc(tr.id)}" aria-label="Eliminar transferencia">${ico('trash')}</button>
      </div>
    </header>
    <article class="tx-ticket">
      <div class="tx-ticket-top">
        <span class="tx-ticket-cat" style="--cat:#2563eb" aria-hidden="true">${ico('repeat')}</span>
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
        <div class="tx-ticket-row"><span class="tx-ticket-k">Desde</span><span class="tx-ticket-v">${account(fromAcc)}</span></div>
        <div class="tx-ticket-row"><span class="tx-ticket-k">Hacia</span><span class="tx-ticket-v">${account(toAcc)}</span></div>
        ${converted ? `<div class="tx-ticket-row"><span class="tx-ticket-k">Llega</span><span class="tx-ticket-v num">${hidden ? '•••••' : safeMoney(tr.toAmount, tr.toCurrency)}</span></div>` : ''}
        <div class="tx-ticket-row"><span class="tx-ticket-k">Fecha</span><span class="tx-ticket-v">${esc(fullDateLabel(tr.date))}</span></div>
      </div>
      <div class="tx-ticket-sep" aria-hidden="true"></div>
      <div class="tx-ticket-note">
        ${ico('note')}
        <span>${payment ? 'Este abono reduce la deuda de la tarjeta y el saldo de la cuenta desde la que pagaste.' : 'Mueve saldo entre tus cuentas. No cuenta como gasto ni como ingreso.'}</span>
      </div>
    </article>
  </div>`;
}

function transferRow(tr) {
  const toAcc = accountById(tr.toAccountId);
  return `<button class="tx" data-action="tr-detail" data-id="${esc(tr.id)}">
    <span class="cat" style="--cat:#2563eb" aria-hidden="true">${ico(tr.kind === 'creditPayment' ? 'card' : 'repeat')}</span>
    <span class="grow"><div class="title">${esc(tr.description || 'Transferencia')}</div><div class="meta"><span class="chip">→ ${esc(toAcc?.name || 'Destino')}</span></div></span>
    <span style="text-align:right"><div class="amount num">${safeMoney(tr.amount, tr.fromCurrency)}</div></span>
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
      html += `<div class="day"><span>${label}</span><span class="num ${net > 0 ? 'pos' : ''}">${net > 0 ? '+' : ''}${money(net)}</span></div><div class="group">`;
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

function txListHtml() {
  const list = filteredTx();
  const transfers = filteredTransfers();
  const combined = [...list, ...transfers].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  if (!combined.length) return '<p class="empty">No hay movimientos con esos filtros.</p>';
  const inc = sum(list.filter((t) => t.type === 'income'));
  const exp = sum(list.filter((t) => t.type === 'expense'));
  let html = `<p class="small muted tx-summary">${list.length} movimiento(s)${transfers.length ? ` · ${transfers.length} transferencia(s)` : ''} · Ingresos ${money(inc)} · Gastos ${money(exp)}</p>`;
  html += groupedTxHtml(combined.slice(0, 400));
  if (combined.length > 400) html += '<p class="empty small">Se muestran los primeros 400. Usa los filtros para acotar.</p>';
  return html;
}

function viewMovimientos() {
  const f = ui.filters;
  const count = [f.type, f.category, f.tag, f.accountId, f.recurring, f.month || f.from || f.to, f.min || f.max].filter(Boolean).length;
  return `${head('Movimientos')}
  <div class="movement-toolbar">
    <div class="sheet-search">${ico('search')}<input type="search" id="q" placeholder="Buscar movimientos" value="${esc(f.q)}" aria-label="Buscar movimientos"></div>
    <button type="button" class="btn movement-filter ${count ? 'is-active' : ''}" data-action="filters-open" aria-haspopup="dialog">
      ${ico('sliders')} Filtros${count ? ` <span aria-label="${count} activos">${count}</span>` : ''}
    </button>
  </div>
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
        <label>Mínimo<input name="min" type="number" min="0" step="any" inputmode="decimal" placeholder="0" value="${esc(f.min)}"></label>
        <label>Máximo<input name="max" type="number" min="0" step="any" inputmode="decimal" placeholder="Sin límite" value="${esc(f.max)}"></label>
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
  const pct = Math.round(plan.used / plan.amount * 100);
  const over = !goal && plan.used > plan.amount;
  const format = (amount) => safeMoney(amount, plan.currency);
  const left = goal && plan.complete ? 'Meta alcanzada' : over ? `Excediste el límite por ${format(plan.used - plan.amount)}`
    : `${goal ? 'Te faltan' : 'Te quedan'} ${format(Math.max(0, plan.amount - plan.used))}`;
  return `<div class="plan-progress ${over ? 'over' : ''}">
    <progress aria-label="${goal ? 'Progreso de ahorro' : 'Límite utilizado'}" max="100" value="${Math.min(100, pct)}"></progress>
    <div class="plan-figures"><span><b>${format(plan.used)}</b> <span class="muted">/ ${format(plan.amount)}</span></span><strong>${pct}%</strong></div>
    <div class="small muted">${left}</div>
  </div>`;
}

function planCard(plan) {
  const goal = plan.kind === 'goal';
  return `<article class="card plan-card">
    <button type="button" class="plan-card-open" data-action="plan-detail" data-id="${esc(plan.id)}">
      ${goal ? planBadge('target', 'savings') : catIcon(plan.category)}
      <span class="grow"><strong>${esc(goal ? plan.name : plan.category)}</strong>
        <span class="muted small">${goal ? 'Meta de ahorro' : 'Límite de gasto'}</span>
        ${goal ? '' : `<span class="muted small plan-period-label">${esc(planRangeLabel(plan.period, plan.range))}</span>`}
      </span>${ico('next')}
    </button>
    ${planProgress(plan)}
  </article>`;
}

function planRecurring() {
  const rows = [...S.recurring].sort((a, b) => Number(b.active) - Number(a.active) || a.nextDate.localeCompare(b.nextDate));
  const badge = (r) => {
    const [y, m, d] = r.nextDate.split('-').map(Number);
    const mon = new Date(y, m - 1, d).toLocaleDateString('es', { month: 'short' }).replace('.', '');
    return `<span class="date-badge ${r.active ? '' : 'off'}" aria-hidden="true"><b>${d}</b><small>${esc(mon)}</small></span>`;
  };
  return `<div class="stack">
    <div class="section-action"><button class="btn primary" data-action="rec-new">${ico('plus')} Agregar recurrente</button></div>
    <section class="card">
      <h2>Próximos cobros e ingresos</h2>
      ${rows.length ? rows.map((r) => `<div class="balance record-row">
        <span class="grow">${badge(r)}<span><strong>${esc(r.description)}</strong>
          <div class="small muted">${FREQ[r.frequency]} · ${r.active ? dayLabel(r.nextDate) : 'en pausa'} · ${esc(r.category)}</div></span></span>
        <span class="row record-actions"><span class="num">${r.type === 'income' ? '+' : '−'}${safeMoney(r.amount, r.currency)}</span>
          <button class="btn icon" data-action="rec-toggle" data-id="${esc(r.id)}" data-active="${r.active}" aria-label="${r.active ? 'Pausar' : 'Reanudar'}">${ico(r.active ? 'pause' : 'play')}</button>
          <button class="btn icon danger" data-action="rec-del" data-id="${esc(r.id)}" aria-label="Eliminar">${ico('trash')}</button></span>
      </div>`).join('') : '<p class="empty">No hay transacciones recurrentes.</p>'}
    </section>
  </div>`;
}

function viewPlan() {
  const recurring = ui.planTab === 'recurrentes';
  if (recurring) return `${head('Recurrentes', { extra: '<button type="button" class="btn ghost small" data-action="plan-tab" data-tab="active">Volver a Plan</button>' })}
    ${planRecurring()}`;
  const plans = plansForToday();
  const complete = ui.planTab === 'complete';
  const tab = (v, label, icon) => `<button type="button" data-action="plan-tab" data-tab="${v}" aria-pressed="${ui.planTab === v}">${ico(icon)}${label}</button>`;
  const header = head('Plan', { extra: '<button type="button" class="btn ghost small" data-action="plan-tab" data-tab="recurrentes">Recurrentes</button>' });
  if (!plans.length) return `${header}<section class="card plan-empty">
    <span class="plan-empty-icon" aria-hidden="true">${ico('plus')}</span>
    <h2>No tienes ningún plan</h2><p class="muted">Crea límites de gasto o metas de ahorro para organizar tu dinero.</p>
    <button type="button" class="btn ghost" data-action="plan-create" aria-haspopup="dialog">Crear mi primer plan</button>
  </section>`;
  const visible = plans.filter((plan) => plan.complete === complete);
  return `${header}<div class="plan-tabs" role="group" aria-label="Estado de los planes">
    ${tab('active', 'Activos', 'clock')}${tab('complete', 'Completados', 'check')}
  </div><div class="plan-cards">${visible.length ? visible.map(planCard).join('') :
    `<p class="card empty">${complete ? 'Aún no tienes planes completados.' : 'No hay planes activos.'}</p>`}</div>`;
}

function openPlanCreate() {
  $('#dialog').innerHTML = `<div class="sheet-head">
    <h2 id="dialog-title">Crear plan</h2><button type="button" class="btn icon" data-action="close" aria-label="Cerrar" autofocus>${ico('close')}</button>
    </div><div class="plan-create-menu">
    <button type="button" data-action="plan-editor" data-kind="limit">${planBadge('shield', 'limit')}
      <span class="grow"><strong>Controlar un gasto</strong><small>Tope para una categoría</small></span>${ico('next')}</button>
    <button type="button" data-action="plan-editor" data-kind="goal">${planBadge('target', 'savings')}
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
      <input id="plan-amount" name="amount" type="text" inputmode="decimal" lang="es-CO" data-grouped-amount data-two-decimals autocomplete="off"
        value="${esc(formatSavedAmount(value))}" placeholder="0" required>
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
        ${goal ? `<label class="plan-field">${planBadge('target', 'savings')}<span><span class="small muted">Nombre de la meta</span>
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
  sheet.showModal();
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
  const periodButton = (step, label, disabled) => `<button type="button" class="btn ghost icon" data-action="plan-history"
    data-id="${id}" data-step="${step}" data-date="${step < 0 ? range.start : range.end}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${ico(step < 0 ? 'back' : 'next')}</button>`;
  $('#dialog').innerHTML = `<div class="sheet-head"><h2 id="dialog-title">${esc(goal ? plan.name : plan.category)}</h2>
    <button type="button" class="btn icon" data-action="close" aria-label="Cerrar" autofocus>${ico('close')}</button></div>
    <div class="plan-detail">
      <p class="muted small">${goal ? 'Meta de ahorro' : `Límite de gasto · ${history ? 'Recurrente' : esc(planRangeLabel(plan.period, range))}`}</p>
      ${history ? `<div class="plan-history">
        ${periodButton(-1, 'Período anterior', !plan.id.startsWith('legacy:') && range.start <= plan.start)}
        <strong aria-live="polite">${esc(planRangeLabel(plan.period, range))}</strong>
        ${periodButton(1, 'Período siguiente', range.end >= plan.range.end)}
      </div>` : ''}
      ${planProgress(history ? { ...plan, used: spendingInPlanRange(plan, range, today()) } : plan)}
      ${goal && plan.contributions.length ? `<div class="plan-contributions"><h3>Últimos aportes</h3>
        ${plan.contributions.slice(-6).reverse().map((entry) => `<div class="row between"><span>${esc(dayLabel(entry.date))}</span><strong>${safeMoney(entry.amount, plan.currency)}</strong></div>`).join('')}</div>` : ''}
      <div class="row">
        ${goal ? `<button type="button" class="btn primary" data-action="plan-contribution" data-id="${id}">${ico('plus')} Agregar aporte</button>` : ''}
        <button type="button" class="btn" data-action="plan-editor" data-id="${id}">Editar</button>
        <button type="button" class="btn icon danger" data-action="plan-delete" data-id="${id}" aria-label="Eliminar plan">${ico('trash')}</button>
      </div>
    </div>`;
  showDialog('plan-detail', focusStep === undefined);
  if (focusStep !== undefined) {
    const target = $(`[data-action="plan-history"][data-step="${focusStep}"]:enabled`) || $('[data-action="plan-history"]:enabled');
    target?.focus({ preventScroll: true });
  }
}

function openRecurringDialog() {
  openFormDialog('Nueva transacción recurrente', 'recurring', `
      <div class="fields dialog-fields">
        <label>Tipo<select name="type" data-retype>${SEL}${opts([['expense', 'Gasto'], ['income', 'Ingreso']], 'expense')}</select></label>
        <label class="full-field">Descripción<input name="description" required placeholder="Arriendo, Netflix, salario…"></label>
        <label>Monto<input name="amount" type="number" min="0" step="any" inputmode="decimal" required></label>
        <label>Moneda<select name="currency">${SEL}${opts(S.currencies, base())}</select></label>
        <label>Cuenta<select name="accountId">${SEL}${accountOpts(S.settings.defaultAccountId)}</select></label>
        <label>Categoría<select name="category">${SEL}<option value="">Automática</option>${catOpts('expense')}</select></label>
        <label>Frecuencia<select name="frequency">${SEL}${opts(Object.entries(FREQ), 'monthly')}</select></label>
        <label>Próxima fecha<input name="nextDate" type="date" value="${today()}" required></label>
      </div>
      <p class="muted small form-note">Si eliges hoy o una fecha anterior, se registrarán los movimientos pendientes al guardar.</p>`, 'Agregar recurrente');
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
  const who = (name) => avatar(name, Math.max(0, l.members.indexOf(name)));
  return `<div class="head">
    <div class="row nowrap">${sharedCode ? '' : `<button class="btn icon" data-action="list-back" aria-label="Volver a las listas">${ico('back')}</button>`}<h1>${esc(l.name)}</h1></div>
    <div class="row"><button class="btn" data-action="list-share">${ico('link')} ${S?.cloud || l.cloud ? 'Copiar enlace privado' : 'Copiar enlace'}</button>${sharedCode ? '' : `<button class="btn icon danger" data-action="list-del" aria-label="Eliminar lista">${ico('trash')}</button>`}</div>
  </div>
  <p class="muted" style="margin:-10px 0 16px">${l.members.length} personas · total ${money(sum(real, (e) => e.amount))}</p>
  <div class="grid">
    <div class="section-action"><button class="btn primary" data-action="list-expense-new">${ico('plus')} Agregar gasto compartido</button></div>
    <section class="card half">
      <h2>Saldos</h2>
      ${l.members.map((m) => `<div class="balance"><span class="row nowrap">${who(m)}<strong>${esc(m)}</strong></span><span class="num ${b[m] > 0.5 ? 'pos' : b[m] < -0.5 ? 'neg' : 'muted'}">${b[m] > 0.5 ? 'le deben ' + money(b[m]) : b[m] < -0.5 ? 'debe ' + money(-b[m]) : 'al día'}</span></div>`).join('')}
      <h2 style="margin:18px 0 4px">Cómo saldar</h2>
      ${pays.length ? pays.map((p) => `<div class="balance"><span><strong>${esc(p.from)}</strong> le paga a <strong>${esc(p.to)}</strong> <span class="num">${money(p.amount)}</span></span>
        <button class="btn small" data-action="list-settle" data-from="${esc(p.from)}" data-to="${esc(p.to)}" data-amount="${p.amount}">Marcar pagado</button></div>`).join('') : '<p class="muted small">Todo está saldado.</p>'}
      <div class="row form-note"><button class="btn" data-action="list-member-new">${ico('plus')} Agregar persona</button></div>
    </section>
    <section class="card half">
      <h2>Gastos de la lista</h2>
      ${l.expenses.length ? [...l.expenses].reverse().map((e) => `<div class="balance record-row">
        <span class="grow"><span class="cat" style="--cat:${e.settlement ? '#059669' : '#64748b'}" aria-hidden="true">${ico(e.settlement ? 'check' : 'receipt')}</span><span><strong>${esc(e.description)}</strong>
          <div class="small muted">${e.settlement ? `${esc(e.paidBy)} le pagó a ${esc(e.participants[0])}` : `Pagó ${esc(e.paidBy)} · entre ${e.participants.map(esc).join(', ')}`} · ${dayLabel(e.date)}</div></span></span>
        <span class="row record-actions"><span class="num">${money(e.amount)}</span><button class="btn icon danger" data-action="list-exp-del" data-id="${esc(e.id)}" aria-label="Eliminar">${ico('trash')}</button></span>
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
    <span class="grow"><div class="title">${esc(l.name)}</div><div class="meta">${l.members} personas</div></span>
    <span class="amount num">${money(l.total)}</span></button>`;
}

function viewListas() {
  if (ui.list) return viewLista();
  return `${head('Listas compartidas')}
  <div class="stack">
    <div class="section-action"><button class="btn primary" data-action="list-new">${ico('plus')} Nueva lista</button></div>
    <section class="card">
      <h2>Tus listas</h2>
      ${S.lists.length ? S.lists.map(listRow).join('') : '<p class="empty">No tienes listas todavía.</p>'}
    </section>
  </div>`;
}

const SUGGESTIONS = [
  '¿Cuál fue mi gasto más grande este mes?',
  '¿En qué se me va más la plata?',
  '¿Cómo voy con mis presupuestos?',
  '¿Qué puedo hacer para ahorrar más?',
];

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
  const hasChat = ui.chat.length > 0;
  return `<div class="chat-screen">
    <header class="detail-head chat-head">
      <div class="detail-head-l">
        <button type="button" class="btn circle-btn" data-action="chat-back" aria-label="Volver">${ico('back')}</button>
        <h1>${hasChat ? 'Asistente' : 'Nueva conversación'}</h1>
      </div>
      ${hasChat ? `<button type="button" class="btn small" data-action="chat-clear" ${ui.asking ? 'disabled' : ''}>Nueva</button>` : ''}
    </header>
    ${hasChat
      ? `<div class="chat" id="chat" role="log" aria-label="Conversación con el asistente">
          ${ui.chat.map((m) => `<div class="msg ${m.role}">${esc(m.text)}${chatProposal(m)}${m.warning ? `<div class="chat-warning">${esc(m.warning)} La respuesta es del modo local.</div>` : ''}</div>`).join('')}
        </div>`
      : `<div class="chat-welcome">
          <div class="chat-hero-ico" aria-hidden="true">${ico('trendSpark')}</div>
          <h2 class="chat-hero-title">Hola, soy Bolsillo.</h2>
          <p class="chat-hero-sub">Pregúntame lo que quieras sobre tu dinero: cuánto gastaste y en qué, si te alcanza para algo o cómo ahorrar más. Respondo con tus propios números.</p>
          <div class="chat-suggestions">
            ${SUGGESTIONS.map((s) => `<button type="button" class="chat-sug" data-action="ask" data-q="${esc(s)}" ${ui.asking ? 'disabled' : ''}>${esc(s)}</button>`).join('')}
          </div>
        </div>`}
    <form class="chat-pill" data-form="ask">
      <input name="question" placeholder="Pregunta sobre tu dinero..." aria-label="Pregunta" autocomplete="off" maxlength="1000" required>
      <button type="submit" class="chat-send" ${ui.asking ? 'disabled' : ''} aria-label="Enviar">${ico('send')}</button>
    </form>
  </div>`;
}

function viewAjustes() {
  const s = S.settings;
  const origin = location.origin;
  const W = [['resumen', 'Resumen del mes'], ['cuentas', 'Mis cuentas'], ['categorias', 'Gastos por categoría'], ['tendencia', 'Tendencia de 6 meses'], ['presupuestos', 'Presupuestos'], ['recientes', 'Últimos movimientos'], ['recurrentes', 'Próximos recurrentes']];
  return `${head('Ajustes')}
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
      <label>Moneda principal<select data-setting="baseCurrency">${SEL}${opts(S.currencies, s.baseCurrency)}</select></label>
      <p class="small muted" style="margin-top:6px">Los movimientos en otra moneda se convierten solos. Tasas: ${S.rates?.live ? 'actualizadas el ' + new Date(S.rates.fetchedAt).toLocaleDateString('es') : 'de referencia aproximadas (sin conexión al servicio de tasas)'}.</p>
      <h2 style="margin:18px 0 8px">Conversor</h2>
      <form class="row nowrap" data-form="convert"><input name="amount" type="number" step="any" min="0" value="100" aria-label="Monto"><select name="from" aria-label="Moneda de origen">${SEL}${opts(S.currencies, s.baseCurrency === 'USD' ? 'EUR' : 'USD')}</select><button class="btn">Convertir</button></form>
      <p id="convert-out" class="num" style="margin-top:8px"></p>
    </section>
    <section class="card half">
      <div class="row between"><h2>Cuentas</h2><div class="row">
        <button class="btn small" data-action="acc-new">${ico('plus')} Cuenta</button>
        <button class="btn small" data-action="credit-new">${ico('plus')} Tarjeta</button>
      </div></div>
      <div class="accounts-list">
        ${(S.accounts || []).map(accountRow).join('')}
      </div>
      <label style="margin-top:12px">Cuenta predeterminada<select data-setting="defaultAccountId">${SEL}${opts(cashAccounts().map((a) => [a.id, a.name]), s.defaultAccountId)}</select></label>
    </section>
    <section class="card half">
      <h2>Categorías</h2>
      <button type="button" class="btn ghost create-category" data-action="category-new">${ico('plus')} Nueva categoría</button>
      ${(() => {
        const exp = S.customCategories?.expense || [];
        const inc = S.customCategories?.income || [];
        if (!exp.length && !inc.length) return '<p class="small muted" style="margin-top:10px">Aún no has creado categorías personalizadas.</p>';
        return `<div class="chips" style="margin-top:12px">${[
          ...exp.map((c) => `<button type="button" class="chip" data-action="cat-del" data-type="expense" data-name="${esc(c)}" title="Eliminar categoría">${catIcon(c, 'sm')} ${esc(c)} (Gasto) ×</button>`),
          ...inc.map((c) => `<button type="button" class="chip" data-action="cat-del" data-type="income" data-name="${esc(c)}" title="Eliminar categoría">${catIcon(c, 'sm', 'income')} ${esc(c)} (Ingreso) ×</button>`),
        ].join('')}</div>`;
      })()}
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
      <details><summary>Android: notificaciones bancarias</summary><ol>
        <li>Instala una app de automatización como MacroDroid o Tasker.</li>
        <li>Crea una regla con disparador «Notificación recibida» de la app de tu banco.</li>
        <li>Acción «Petición HTTP POST» a la dirección de entrada, con la cabecera <code>Authorization: Bearer TU_TOKEN</code>.</li>
        <li>Cuerpo JSON: <code>{"source":"notificacion","title":"[título]","text":"[texto de la notificación]"}</code>.</li>
      </ol></details>
      <details><summary>Apple Shortcuts (Atajos)</summary><ol>
        <li>Crea un atajo con «Solicitar entrada» o «Dictar texto».</li>
        <li>Agrega «Obtener contenido de URL»: método POST a la dirección de entrada, cabecera <code>Authorization: Bearer TU_TOKEN</code>.</li>
        <li>Cuerpo JSON: <code>{"source":"atajo","text":"[texto]"}</code>. Muestra el campo <code>message</code> de la respuesta.</li>
        <li>Opcional: lánzalo con Siri («Oye Siri, registrar gasto») o al usar Apple Pay con una automatización.</li>
      </ol></details>
      <details><summary>WhatsApp ${S.whatsapp ? '<span class="chip">Configurado</span>' : ''}</summary><ol>
        <li>Crea una app en Meta for Developers con el producto WhatsApp (Cloud API).</li>
        <li>Webhook: <code>${esc(origin)}/webhook/whatsapp</code> (debe ser una URL pública HTTPS) y como token de verificación usa tu token secreto.</li>
        <li>Define <code>WHATSAPP_TOKEN</code>, <code>WHATSAPP_PHONE_ID</code>, <code>WHATSAPP_APP_SECRET</code> y <code>WHATSAPP_ALLOWED_NUMBERS</code> en <code>.env</code>.</li>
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

const VIEWS = { inicio: viewInicio, movimientos: viewMovimientos, resumen: viewResumen, plan: viewPlan, listas: viewListas, asistente: viewAsistente, ajustes: viewAjustes };

function navHtml() {
  const item = ([v, icon, label, desk]) => {
    const active = ui.view === v;
    return `<button class="${desk ? 'desk' : ''}" data-action="go" data-view="${v}" aria-label="${label}" ${active ? 'aria-current="page"' : ''}><span class="ico">${navIco(icon, active)}</span><span class="nav-lbl">${label}</span></button>`;
  };
  return `${brandHtml()}<span class="nav-pill" aria-hidden="true"></span>${NAV.map(item).join('')}`;
}

function syncNavPill() {
  const pill = $('#nav .nav-pill');
  if (!pill) return;
  const mobileTabs = NAV.filter(([, , , desk]) => !desk).map(([v]) => v);
  const idx = mobileTabs.indexOf(ui.view);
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

function render() {
  document.body.classList.toggle('shared', !!sharedCode);
  const fab = $('#fab-add');
  if (sharedCode) {
    if (fab) fab.hidden = true;
    $('#main').innerHTML = ui.list ? viewLista() : '<p class="empty">Lista no encontrada.</p>';
    enhanceControls($('#main'));
    return;
  }
  const detailTx = ui.txDetailId ? S.transactions.find((t) => t.id === ui.txDetailId) : null;
  if (ui.txDetailId && !detailTx) ui.txDetailId = null;
  const detailTr = !detailTx && ui.trDetailId ? (S.transfers || []).find((t) => t.id === ui.trDetailId) : null;
  if (ui.trDetailId && !detailTr) ui.trDetailId = null;
  const isSubview = !!(detailTx || detailTr || ui.view === 'asistente');
  document.body.classList.toggle('subview', isSubview);
  if (fab) {
    if (!fab.innerHTML) fab.innerHTML = ico('plus');
    const onPlan = ui.view === 'plan' && ui.planTab !== 'recurrentes';
    fab.hidden = isSubview || (ui.view !== 'inicio' && (!onPlan || !(S.plans?.length || Object.keys(S.budgets).length)));
    fab.dataset.action = onPlan ? 'plan-create' : 'capture';
    fab.setAttribute('aria-label', onPlan ? 'Crear plan' : 'Registrar movimiento');
  }
  $('#nav').innerHTML = navHtml();
  syncNavPill();
  const main = $('#main');
  main.innerHTML = detailTx ? viewTxDetail(detailTx) : detailTr ? viewTransferDetail(detailTr) : VIEWS[ui.view]();
  enhanceControls(main);
  const nextView = detailTx ? `tx:${detailTx.id}` : detailTr ? `tr:${detailTr.id}` : ui.view === 'listas' && ui.list ? `lista:${ui.list.code}` : ui.view;
  if (nextView !== renderedView) {
    main.classList.remove('view-slide-up');
    if (renderedView) {
      void main.offsetWidth;
      main.classList.add('view-slide-up');
    }
    renderedView = nextView;
  }
  const chat = $('#chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
}

function showDialog(view = '', animate = true) {
  const d = $('#dialog');
  d.dataset.view = view;
  d.setAttribute('aria-labelledby', 'dialog-title');
  d.scrollTop = 0;
  enhanceControls(d);
  if (!d.open) d.showModal();
  else if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    d.getAnimations().filter((a) => !a.effect?.pseudoElement).forEach((a) => a.cancel());
    d.animate([{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }],
      { duration: 310, easing: 'cubic-bezier(.2,.75,.25,1)' });
  }
  $('[autofocus], .register-subhead button, .tx-form-head button, [data-action="capture"]', d)?.focus({ preventScroll: true });
}

function updatePlanSave(form) {
  const fields = form.elements;
  const complete = fields.kind.value === 'limit' ? fields.category.value : fields.name.value.trim();
  $('button[type="submit"]', form).disabled = Boolean(form.dataset.saving) || !complete || !fields.amount.validity.valid;
}

async function saveSheetForm(form, save, after) {
  if (form.dataset.saving) return;
  const btn = $('button[type="submit"]', form);
  const error = $('.form-error', form);
  form.dataset.saving = 'true';
  btn.disabled = true;
  error.textContent = '';
  try {
    const result = await save();
    await after(result, form.isConnected && $('#dialog').open);
  } catch (e) {
    if (form.isConnected && $('#dialog').open) error.textContent = e.message;
    else throw e;
  } finally {
    delete form.dataset.saving;
    if (form.dataset.form === 'plan') updatePlanSave(form);
    else btn.disabled = false;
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
  const shown = category && !select.value ? 'Seleccionar categoría' : option?.label || 'Seleccionar';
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
  sheet.showModal();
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
  sheet.showModal();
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
  dialog.innerHTML = `<form data-form="${formName}">
    <h2 id="dialog-title">${title}</h2>
    ${fields}
    <div class="foot">
      <button type="button" class="btn" data-action="${backToRegister ? 'capture' : 'close'}">${backToRegister ? 'Volver' : 'Cancelar'}</button>
      <button type="submit" class="btn primary">${submitLabel}</button>
    </div>
    ${backToRegister ? '<p class="form-error" role="alert"></p>' : ''}
  </form>`;
  showDialog(backToRegister ? 'capture' : '');
}

function openTxDialog(t, type = 'expense') {
  const isNew = !t;
  t ||= { type, description: '', amount: '', currency: base(), accountId: S.settings.defaultAccountId, category: '', date: today(), tags: [] };
  const title = isNew ? (t.type === 'income' ? 'Nuevo ingreso' : 'Nuevo gasto') : 'Editar movimiento';
  const d = $('#dialog');
  d.innerHTML = `<form class="tx-form" data-form="tx" data-id="${esc(t.id)}">
    <header class="tx-form-head">
      <button type="button" class="btn icon" data-action="${isNew ? 'capture' : 'close'}" aria-label="${isNew ? 'Volver a Registrar' : 'Cancelar edición'}">${ico('back')}</button>
      <h2 id="dialog-title">${title}</h2>
    </header>
    <div class="tx-form-body">
      <div class="tx-form-main">
        <select name="currency" aria-label="Moneda">${SEL}${currencyOpts(t.currency)}</select>
        <input name="amount" class="num" type="text" inputmode="decimal" lang="es-CO" data-grouped-amount autocomplete="off"
          value="${esc(formatSavedAmount(t.amount))}" placeholder="0" aria-label="Monto" required>
      </div>
      <input type="hidden" name="date" data-sheet-date value="${esc(t.date)}">
      <div class="tx-form-fields">
        <label>Descripción <span class="optional">(opcional)</span><input name="description" value="${esc(t.description)}" maxlength="120" placeholder="${t.type === 'income' ? '¿De dónde viene el ingreso?' : '¿En qué gastaste?'}"></label>
        ${isNew ? `<input type="hidden" name="type" value="${t.type}">` : `<label>Tipo<select name="type" data-retype>${SEL}${opts([['expense', 'Gasto'], ['income', 'Ingreso']], t.type)}</select></label>`}
        <label>Categoría<select name="category">${SEL}${isNew ? '<option value="">Automática</option>' : ''}${catOpts(t.type, t.category)}</select></label>
        <label>Cuenta<select name="accountId">${SEL}<option value="">Sin cuenta</option>${accountOpts(accountById(t.accountId) ? t.accountId : '')}</select></label>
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
      ${isNew ? '<label class="tx-save-another">Guardar y agregar otro <input name="repeat" type="checkbox" role="switch"></label>' : '<button type="button" class="btn danger" data-action="tx-del">Eliminar</button>'}
      <p class="form-error" role="alert"></p>
      <button type="submit" class="btn primary block" ${isNew ? 'disabled' : ''}>Guardar</button>
    </div>
  </form>`;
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
  const dateButton = (date, label, cls) => `<button type="button" class="${cls}" data-action="date-select" data-date="${date}" aria-pressed="${date === selected}" ${cls === 'date-day' ? `aria-label="${esc(fullDateLabel(date))}"` : ''}>${label}</button>`;
  const now = today();
  const recurringDay = dateTarget?.dataset.creditDay;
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
      <button type="button" class="btn primary" data-action="date-confirm">Aplicar</button>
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

const creditAmountInput = (label, name, value = '', required = false) => `<label>${label}<input type="number" name="${name}"
  inputmode="decimal" min="0" step="0.01" value="${esc(value)}" ${required ? 'required' : ''}></label>`;

function openCreditEditor(card) {
  const config = card?.credit;
  creditForm(config ? 'Editar tarjeta' : card ? 'Configurar tarjeta de crédito' : 'Nueva tarjeta de crédito', 'credit-card', card, `
    <label>Nombre o apodo<input name="name" maxlength="40" placeholder="Ej. Visa" value="${esc(card?.name)}" required></label>
    <label>Banco<input name="issuer" maxlength="40" placeholder="Ej. Bancolombia" value="${esc(card?.issuer)}" required></label>
    <label>Últimos 4 dígitos (opcional)<input name="last4" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="1234"
      value="${esc(card?.last4)}" title="Los 4 dígitos finales de la tarjeta"></label>
    <p class="full-field small muted">Con los últimos 4 dígitos, Bolsillo reconoce la tarjeta en las notificaciones del banco.</p>
    ${card ? `<div class="full-field muted small">Moneda: ${esc(card.currency)}</div>`
      : `<label>Moneda<select name="currency">${SEL}${currencyOpts(base())}</select></label>`}
    ${creditAmountInput('Cupo total', 'limit', config?.limit ?? '', true)}
    ${config ? '' : creditAmountInput('Deuda inicial', 'initialDebt', 0)}
    <div class="credit-day-field"><span>Día de corte</span>
      <input type="hidden" name="cutDay" data-credit-day="Día de corte" value="${config?.cutDay ?? ''}"></div>
    <div class="credit-day-field"><span>Día límite de pago</span>
      <input type="hidden" name="payDay" data-credit-day="Día límite de pago" value="${config?.payDay ?? ''}"></div>
    <label>Avisar desde (días antes)<input name="remindDays" type="number" min="0" max="30" inputmode="numeric" value="${config?.remindDays ?? 3}" required></label>
    ${config && S.accounts.length > 1 ? `<button type="button" class="btn danger full-field credit-delete" data-action="credit-del" data-id="${esc(card.id)}"
      ${card.creditStatus?.debt ? 'disabled aria-describedby="credit-delete-note"' : ''}>${ico('trash')} Eliminar tarjeta</button>
      ${card.creditStatus?.debt ? `<p class="full-field small muted" id="credit-delete-note">Para eliminarla, primero registra el abono de la deuda (${safeMoney(card.creditStatus.debt, card.currency)}).</p>` : ''}` : ''}
    `, 'Guardar tarjeta');
}

function openCreditDetail(card) {
  const { credit, creditStatus: status } = card;
  const statement = status.statement;
  const amount = (n) => safeMoney(n, card.currency);
  const date = (value) => esc(fullDateLabel(value));
  const id = esc(card.id);
  const usage = Math.round(status.debt / credit.limit * 100);
  $('#dialog').innerHTML = `<div class="sheet-head"><div><p class="small muted">Tarjeta de crédito ${card.issuer ? '· ' + esc(card.issuer) : ''}</p>
    <h2 id="dialog-title">${esc(card.name)}</h2></div>
    <button type="button" class="btn icon" data-action="close" aria-label="Cerrar tarjeta" autofocus>${ico('close')}</button></div>
    <div class="credit-detail">
      <section class="credit-available">
        <div class="small">Cupo disponible</div><strong class="num">${amount(status.available)}</strong>
        <div class="plan-progress ${status.overLimit ? 'over' : ''}"><progress aria-label="Cupo utilizado" max="100" value="${Math.min(100, usage)}"></progress></div>
        <div class="row between small"><span>Deuda actual <b>${amount(status.debt)}</b></span><span>Cupo total <b>${amount(credit.limit)}</b></span></div>
        ${status.overLimit ? `<div class="credit-over-badge small" role="status">Sobrecupo <b>${amount(status.overLimit)}</b></div>` : ''}
        ${status.surplus ? `<div class="small">Saldo a favor <b>${amount(status.surplus)}</b></div>` : ''}
      </section>
      <div class="credit-cycle small"><span>Próximo corte previsto <strong>${date(status.nextCut)}</strong></span>
        <span>Pago habitual <strong>Día ${credit.payDay}</strong></span></div>
      <section class="card credit-statement">
        <div class="row between"><h3>Extracto vigente</h3>${statement ? `<span class="chip">${statement.pending === 0 ? 'Cubierto' : statement.daysLeft < 0 ? 'Vencido' : 'Pendiente'}</span>` : ''}</div>
        ${statement ? `<div class="credit-statement-dates small muted">Corte ${date(statement.cutDate)} · Vence ${date(statement.dueDate)}</div>
          <dl class="credit-statement-values">
            <div><dt>Total del extracto</dt><dd>${amount(statement.total)}</dd></div>
            <div><dt>Abonos aplicados</dt><dd>${amount(statement.paid)}</dd></div>
            <div class="credit-pending"><dt>Pendiente</dt><dd>${amount(statement.pending)}</dd></div>
            ${statement.minimumPending === null ? '' : `<div><dt>Mínimo pendiente</dt><dd>${amount(statement.minimumPending)}</dd></div>`}
          </dl>` : '<p class="small muted">Confirma el extracto de tu banco para activar el recordatorio con el monto a pagar.</p>'}
        <div class="row credit-actions">
          <button type="button" class="btn ghost small" data-action="credit-statement" data-id="${id}">${statement ? 'Editar extracto' : 'Confirmar extracto'}</button>
          ${statement && status.lastCut > statement.cutDate ? `<button type="button" class="btn ghost small" data-action="credit-statement" data-id="${id}" data-fresh="true">Nuevo extracto</button>` : ''}
        </div>
      </section>
      <div class="row credit-actions">
        <button type="button" class="btn primary" data-action="credit-payment" data-id="${id}" ${cashAccounts().length ? '' : 'disabled'}>Registrar abono</button>
        <button type="button" class="btn" data-action="credit-edit" data-id="${id}">Editar tarjeta</button>
      </div>
    </div>`;
  showDialog('credit');
}

function openCreditStatement(card, fresh) {
  const status = card.creditStatus;
  const statement = !fresh && status.statement;
  creditForm(statement ? 'Editar extracto' : 'Confirmar extracto', 'credit-statement', card, `
    <p class="full-field small muted">Usa el corte, la fecha límite y el valor original del extracto del banco. Bolsillo resta los abonos registrados después del corte.</p>
    <label>Fecha de corte<input type="date" name="cutDate" value="${esc(statement?.cutDate || status.lastCut)}" required></label>
    <label>Fecha límite de pago<input type="date" name="dueDate" value="${esc(statement?.dueDate || status.suggestedPayment)}" required></label>
    ${creditAmountInput('Total del extracto', 'total', statement ? statement.total : '', true)}
    ${creditAmountInput('Pago mínimo (opcional)', 'minimum', statement?.minimum ?? '')}
    ${creditAmountInput('Abonos fuera de Bolsillo', 'externalPaid', statement?.externalPaid ?? 0)}
    `, 'Guardar extracto');
}

function openCreditPayment(card) {
  creditForm('Registrar abono', 'credit-payment', card, `
    <p class="full-field small muted">Registra un pago que ya hiciste a <strong>${esc(card.name)}</strong>.</p>
    <label>Desde<select name="fromAccountId" required>${sourceOptionPrompt}${accountOpts(S.settings.defaultAccountId, cashAccounts())}</select></label>
    ${creditAmountInput(`Monto en ${esc(card.currency)}`, 'amount', '', true)}
    <label>Fecha<input type="date" name="date" value="${today()}" required></label>
    `, 'Guardar abono');
}

function updateCreditCard(card, open) {
  if (card?.type !== 'credito' || !card.credit || !card.creditStatus) {
    throw new Error('El servidor no devolvió una tarjeta de crédito. Reinícialo y vuelve a cargar Bolsillo.');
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
  d.innerHTML = `<form data-form="account" data-id="${esc(acc.id)}">
    <h2 id="dialog-title">${isNew ? 'Nueva cuenta' : 'Editar cuenta'}</h2>
    <div class="fields dialog-fields">
      <label class="full-field">Nombre<input name="name" value="${esc(acc.name)}" placeholder="Bancolombia, Nequi, Efectivo…" required maxlength="40"></label>
      <label>Tipo<select name="type">${SEL}${opts(Object.entries(ACCOUNT_TYPES).filter(([k]) => k !== 'credito').map(([k, [l]]) => [k, l]), acc.type)}</select></label>
      <label>Moneda<select name="currency" ${isNew ? '' : 'disabled'}>${SEL}${opts(S.currencies, acc.currency)}</select></label>
      <label class="full-field">Saldo actual (${esc(acc.currency)})<input name="balance" type="number" step="any" inputmode="decimal" value="${acc.balance}" required></label>
    </div>
    <label class="check" style="margin-top:12px"><input type="checkbox" name="isDefault" ${isDef ? 'checked' : ''}> Usar como cuenta predeterminada</label>
    ${canConfigureCredit(acc) ? `<button type="button" class="btn ghost credit-convert" data-action="credit-edit" data-id="${esc(acc.id)}">${ico('card')} Configurar como tarjeta de crédito</button>` : ''}
    <div class="foot">
      ${!isNew && S.accounts.length > 1 ? '<button type="button" class="btn danger" data-action="acc-del" style="margin-right:auto">Eliminar</button>' : ''}
      <button type="button" class="btn" data-action="close">Cancelar</button>
      <button class="btn primary">Guardar</button>
    </div>
  </form>`;
  showDialog();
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
    if (box) ui.captureText = box.value = (start ? start + ' ' : '') + text;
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
  b.setAttribute('aria-label', ui.listening ? 'Detener dictado' : 'Dictar por voz');
  b.innerHTML = ico('mic');
}

let captureSource = 'manual';
async function analyze(source = 'manual') {
  const box = $('#capture');
  if (!box) return;
  const text = box.value.trim();
  if (!text) return toast('Escribe o dicta un movimiento primero.');
  captureSource = source;
  const btn = $('#analyze');
  btn.disabled = true;
  btn.textContent = 'Analizando…';
  try {
    const out = await api('/api/parse', { method: 'POST', body: { text } });
    if ($('#capture') !== box || !$('#dialog').open) return;
    ui.preview = out.items;
    ui.engine = out.engine;
    if (out.warning) toast(out.warning);
    renderPreview(false);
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
  go(el) {
    if (ui.view !== el.dataset.view) ui.prevView = ui.view;
    ui.view = el.dataset.view;
    ui.txDetailId = null;
    ui.trDetailId = null;
    if (el.dataset.tab) ui.planTab = el.dataset.tab;
    if (ui.view !== 'listas') ui.list = null;
    if ($('#dialog').open) $('#dialog').close();
    render(); $('#main').focus({ preventScroll: true }); scrollTo(0, 0);
  },
  analyze: () => analyze('manual'),
  capture: openRegister,
  'capture-smart': openCapture,
  'capture-hint'(el) {
    const box = $('#capture');
    if (!box) return;
    ui.captureText = box.value = el.dataset.text || '';
    box.focus();
  },
  more: openMore,
  'plan-tab'(el) {
    ui.planTab = el.dataset.tab;
    render();
    const target = $(`[data-action="plan-tab"][data-tab="${ui.planTab}"]`) || $('[data-action="plan-tab"]');
    target?.focus({ preventScroll: true });
  },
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
        <p class="muted small">El aporte actualiza el avance de la meta sin cambiar tus saldos.</p>
      </div>
      <div class="tx-form-footer"><p class="form-error" role="alert"></p><button type="submit" class="btn primary block">Guardar aporte</button></div>
    </form>`;
    showDialog('transaction');
  },
  async 'plan-delete'(el) {
    const plan = findPlan(el.dataset.id);
    if (!confirm('¿Eliminar este plan?')) return;
    el.disabled = true;
    try {
      const legacy = plan.id.startsWith('legacy:');
      await api(legacy ? '/api/plans/legacy' : '/api/plans/' + plan.id, { method: 'DELETE', body: legacy ? { category: plan.category } : undefined });
      $('#dialog').close();
      await reload();
      toast('Plan eliminado');
    } finally { el.disabled = false; }
  },
  'filters-open': openFilters,
  'filters-clear'() { openFilters(null, emptyFilters()); },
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
      <header class="sheet-head panel-head"><h2 id="appearance-title">Apariencia</h2>
        <button type="button" class="btn icon" data-action="appearance-close" aria-label="Cerrar apariencia" autofocus>${ico('close')}</button></header>
      <div class="appearance-preview" id="appearance-preview"></div>
      <div class="appearance-tabs" role="group" aria-label="Apariencia de la categoría">
        <button type="button" data-action="appearance-tab" data-tab="icon">Ícono</button>
        <button type="button" data-action="appearance-tab" data-tab="color">Color</button>
      </div>
      <div class="sheet-search option-search">${ico('search')}<input type="search" id="icon-search" placeholder="Buscar ícono…" aria-label="Buscar ícono"></div>
      <div class="panel-body appearance-grid" id="appearance-grid"></div>
      <footer class="panel-footer"><button type="button" class="btn primary block" data-action="appearance-apply">Aplicar</button></footer>
    </section>`;
    renderAppearance();
    $('#appearance-sheet').showModal();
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
    $('.category-preview', form).innerHTML = `${appearanceIcon(icon, color)} <span>Ícono y color</span>`;
    $('#appearance-sheet').close();
  },
  mic: toggleMic,
  new: (el) => openTxDialog(null, el.dataset.type),
  'transfer-new'() {
    if (S.accounts.length < 2) return toast('Crea otra cuenta para registrar una transferencia.');
    const fromId = S.settings.defaultAccountId;
    const toId = S.accounts.find((a) => a.id !== fromId)?.id;
    openFormDialog('Nueva transferencia', 'transfer', `<div class="fields dialog-fields">
      <label>Desde<select name="fromAccountId">${SEL}${accountOpts(fromId, cashAccounts())}</select></label>
      <label>Hacia<select name="toAccountId">${SEL}${accountOpts(toId)}</select></label>
      <label>Monto<input name="amount" type="number" step="any" min="0" inputmode="decimal" required></label>
      <label>Moneda<select name="currency">${SEL}${currencyOpts(accountById(fromId)?.currency || base())}</select></label>
      <label>Fecha<input name="date" type="date" value="${today()}" required></label>
      <label>Descripción<input name="description" maxlength="120" placeholder="Opcional"></label>
    </div>`, 'Guardar', true);
  },
  'date-open'(el) {
    dateTarget = el.previousElementSibling;
    const selected = dateTarget.dataset.creditDay ? creditCalendarDate(dateTarget.value) : dateTarget.value || today();
    dateSelection = { selected, month: selected.slice(0, 7) };
    renderDatePicker();
    const picker = $('#date-picker');
    picker.showModal();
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
  detail(el) { ui.trDetailId = null; ui.txDetailId = el.dataset.id; render(); scrollTo(0, 0); },
  'tr-detail'(el) { ui.txDetailId = null; ui.trDetailId = el.dataset.id; render(); scrollTo(0, 0); },
  'detail-back'() { ui.txDetailId = null; ui.trDetailId = null; render(); },
  'detail-hide'() { ui.hideDetailAmount = !ui.hideDetailAmount; render(); },
  edit(el) { openTxDialog(S.transactions.find((t) => t.id === el.dataset.id)); },
  close() { $('#dialog').close(); },
  async 'tx-del'(el) {
    await api('/api/transactions/' + el.closest('form').dataset.id, { method: 'DELETE' });
    ui.txDetailId = null;
    $('#dialog').close(); toast('Movimiento eliminado'); await reload();
  },
  async 'tr-del'(el) {
    if (!confirm('¿Eliminar esta transferencia? El saldo vuelve a la cuenta de origen.')) return;
    await api('/api/transfers/' + el.dataset.id, { method: 'DELETE' });
    ui.trDetailId = null;
    toast('Transferencia eliminada'); await reload();
  },
  'pv-type'(el) {
    syncPreview();
    const it = ui.preview[+el.dataset.i];
    it.type = el.dataset.type;
    if (it.type === 'transfer') {
      it.fromAccountId ||= S.settings.defaultAccountId;
      it.toAccountId ||= S.accounts.find((a) => a.id !== it.fromAccountId)?.id || '';
      if (!it.description) it.description = 'Transferencia';
    } else if (!S.categories[it.type].includes(it.category)) {
      it.category = S.categories[it.type].at(-1);
    }
    renderPreview();
  },
  'pv-remove'(el) { syncPreview(); ui.preview.splice(+el.dataset.i, 1); if (!ui.preview.length) ui.preview = null; renderPreview(false); },
  'pv-cancel'() { ui.preview = null; renderPreview(false); },
  async 'pv-save'(el) {
    if (el.disabled) return;
    syncPreview();
    const error = $('.preview-error');
    error.textContent = '';
    const missing = ui.preview.find((it) => it.creditAction === 'purchase' && !it.accountId
      || it.creditAction === 'payment' && (!it.toAccountId || !it.fromAccountId));
    if (missing) {
      const message = creditAccounts().length ? 'Elige la tarjeta y, si es un abono, la cuenta de origen.' : 'Primero agrega una tarjeta de crédito en Mis cuentas.';
      error.textContent = message;
      return;
    }
    el.disabled = true;
    let saved;
    try {
      ({ saved } = await api('/api/transactions', { method: 'POST', body: { items: ui.preview, source: captureSource } }));
    } catch (e) {
      el.disabled = false;
      if (error.isConnected) error.textContent = e.message;
      else throw e;
      return;
    }
    ui.preview = null;
    ui.captureText = '';
    $('#dialog').close();
    toast(`${saved.length} movimiento(s) guardado(s)`);
    await reload();
    warnOverLimit(saved.map((tx) => tx.accountId));
  },
  'filter-cat'(el) { if (!S.categories.expense.includes(el.dataset.cat)) return; ui.filters = { ...emptyFilters(), type: 'expense', category: el.dataset.cat, month: today().slice(0, 7) }; ui.view = 'movimientos'; render(); },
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
  'acc-new': () => openAccountDialog(),
  'acc-edit': (el) => openAccountDialog(accountById(el.dataset.id)),
  'credit-new': () => openCreditEditor(),
  'credit-detail': (el) => openCreditDetail(accountById(el.dataset.id)),
  'credit-edit': (el) => openCreditEditor(accountById(el.dataset.id)),
  'credit-statement': (el) => openCreditStatement(accountById(el.dataset.id), el.dataset.fresh === 'true'),
  'credit-payment': (el) => openCreditPayment(accountById(el.dataset.id)),
  async 'credit-del'(el) {
    const card = accountById(el.dataset.id);
    if (!card || !confirm(`¿Eliminar la tarjeta «${card.name}»? Sus compras se conservan sin cuenta y sus abonos mostrarán «Cuenta eliminada».`)) return;
    await api('/api/accounts/' + card.id, { method: 'DELETE' });
    $('#dialog').close(); toast('Tarjeta eliminada'); await reload();
  },
  async 'acc-del'(el) {
    if (!confirm('¿Eliminar esta cuenta? Los movimientos ya registrados se conservan.')) return;
    await api('/api/accounts/' + el.closest('form').dataset.id, { method: 'DELETE' });
    $('#dialog').close(); toast('Cuenta eliminada'); await reload();
  },
  async 'cat-del'(el) {
    const { type, name } = el.dataset;
    if (!confirm(`¿Eliminar la categoría «${name}»? Sus movimientos pasarán a «${type === 'income' ? 'Otros ingresos' : 'Otros'}» y se quitará su presupuesto.`)) return;
    await api('/api/categories', { method: 'DELETE', body: { type, name } });
    toast('Categoría eliminada');
    await reload();
  },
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
  'chat-back'() { ui.view = ui.prevView && ui.prevView !== 'asistente' ? ui.prevView : 'inicio'; render(); scrollTo(0, 0); },
  'chat-clear'() { if (ui.asking) return; ui.chat = []; render(); },
  'chat-decision': chatDecision,
};

const forms = {
  filters(data, form) {
    const { period, historyMonth, from, to, min, max, ...rest } = data;
    const range = period === 'custom';
    const error = $('.form-error', form);
    if (range && from && to && from > to) {
      error.textContent = 'La fecha de inicio debe ser anterior o igual a la fecha final.';
      return;
    }
    if (min !== '' && max !== '' && Number(min) > Number(max)) {
      error.textContent = 'El monto mínimo no puede superar al máximo.';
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
    try {
      await api(id ? '/api/transactions/' + id : '/api/transactions', { method: id ? 'PUT' : 'POST', body: movement });
      if (form.isConnected && $('#dialog').open) {
        if (!id && repeat) {
          openTxDialog(null, movement.type);
          $('[data-form="tx"]').elements.repeat.checked = true;
        } else $('#dialog').close();
      }
      toast('Movimiento guardado');
      await reload();
      warnOverLimit([movement.accountId]);
    } catch (e) {
      if (form.isConnected && $('#dialog').open) error.textContent = e.message;
      else throw e;
    } finally {
      delete form.dataset.saving;
      submit.disabled = !form.elements.amount.validity.valid;
    }
  },
  async transfer(data, form) {
    const submit = $('button[type="submit"]', form);
    const error = $('.form-error', form);
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      await api('/api/transfers', { method: 'POST', body: data });
      if (form.isConnected) $('#dialog').close();
      toast('Transferencia guardada');
      await reload();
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
      toast('Plan guardado');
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
      else toast('Aporte guardado');
    });
  },
  async recurring(data) { await api('/api/recurring', { method: 'POST', body: data }); $('#dialog').close(); toast('Recurrente agregado'); await reload(); },
  async 'credit-card'(data, form) {
    const id = form.dataset.id;
    await saveSheetForm(form, async () => {
      if (!data.cutDay || !data.payDay) throw new Error('Elige el día de corte y el día límite de pago.');
      try {
        return await api(id ? '/api/credit-cards/' + id : '/api/credit-cards', { method: id ? 'PUT' : 'POST', body: data });
      } catch (error) {
        if (error.status === 404 && error.message === 'Ruta no encontrada') {
          throw new Error('El servidor todavía usa una versión anterior. Reinícialo y vuelve a cargar Bolsillo.');
        }
        if (!id && error.status === 409) {
          const existing = S.accounts.find((account) => searchKey(account.name) === searchKey(data.name.trim()));
          if (canConfigureCredit(existing)) throw new Error(`Abre «${existing.name}» en Mis cuentas y elige Configurar como tarjeta de crédito.`);
        }
        throw error;
      }
    }, updateCreditCard);
  },
  async 'credit-statement'(data, form) {
    await saveSheetForm(form, () => api(`/api/accounts/${form.dataset.id}/statement`, { method: 'PUT', body: data }), updateCreditCard);
  },
  async 'credit-payment'(data, form) {
    const card = accountById(form.dataset.id);
    await saveSheetForm(form, () => api('/api/transfers', {
      method: 'POST', body: { ...data, creditAction: 'payment', toAccountId: card.id, currency: card.currency },
    }), async (_payment, open) => {
      if (open) $('#dialog').close();
      toast('Abono guardado');
      await reload();
      if (open && !$('#dialog').open) openCreditDetail(accountById(card.id));
    });
  },
  async account(data, form) {
    const id = form.dataset.id;
    const body = { ...data, isDefault: form.elements.isDefault?.checked || false };
    await api(id ? '/api/accounts/' + id : '/api/accounts', { method: id ? 'PUT' : 'POST', body });
    $('#dialog').close(); toast('Cuenta guardada'); await reload();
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
      toast('Categoría agregada');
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
  async convert(data) {
    const out = await api(`/api/convert?amount=${encodeURIComponent(data.amount)}&from=${data.from}`);
    $('#convert-out').textContent = `${money(out.amount, out.from)} = ${money(out.result, out.to)}${out.live ? '' : ' (tasa de referencia)'}`;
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
  if (e.target.matches('[data-grouped-amount]')) syncGroupedAmount(e.target);
  if (e.target.id === 'capture') ui.captureText = e.target.value;
  if (e.target.id === 'q') { ui.filters.q = e.target.value; $('#tx-list').innerHTML = txListHtml(); }
  if (e.target.form?.dataset.form === 'plan') updatePlanSave(e.target.form);
  if (e.target.id === 'option-search') renderOptions(e.target.value);
  if (e.target.id === 'icon-search') {
    appearanceDraft.query = e.target.value;
    renderAppearance();
  }
  if (e.target.name === 'amount' && e.target.form?.dataset.form === 'tx') {
    const submit = $('button[type="submit"]', e.target.form);
    submit.disabled = !!e.target.form.dataset.saving || !e.target.validity.valid;
  }
});

document.addEventListener('paste', (e) => {
  const input = e.target;
  if (!input.matches('[data-grouped-amount]') || !e.clipboardData) return;
  let value = e.clipboardData.getData('text').trim();
  if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(value)) value = value.replace(/,/g, '').replace('.', ',');
  else if (/^\d+\.\d+$/.test(value) && !/^\d{1,3}\.\d{3}$/.test(value)) value = value.replace('.', ',');
  e.preventDefault();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/.test(value)) return;
  if (input.value && Number(input.selectionEnd) - input.selectionStart !== input.value.length) value = value.replace(/\./g, '');
  input.setRangeText(value, input.selectionStart, input.selectionEnd, 'end');
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.matches('select')) updateSelectButton(t);
  if (t.form?.dataset.form === 'plan') updatePlanSave(t.form);
  if (t.form?.dataset.form === 'plan-period') updatePlanPeriodPreview(t.form);
  if (t.dataset.f && t.closest('.preview-item')) {
    // Refleja la corrección en el resumen de la fila sin perder el foco
    syncPreview();
    const item = t.closest('.preview-item');
    item.querySelector('summary').innerHTML = previewSummary(ui.preview[+item.dataset.i]);
    // El aviso de cupo depende del monto y la tarjeta de todas las compras anteriores del mensaje
    document.querySelectorAll('.preview-item').forEach((row) => {
      const i = +row.dataset.i;
      const it = ui.preview[i];
      const card = !it.creditAction || it.creditAction === 'purchase' ? accountById(it.accountId) : null;
      const note = $('.credit-preview-note', row);
      if (note && card?.type === 'credito' && it.type !== 'transfer') note.outerHTML = creditPurchaseNote(card, i);
    });
  } else if (t.dataset.retype !== undefined) {
    // Al cambiar gasto/ingreso se actualizan las categorías disponibles
    const sel = t.form.elements.category;
    const auto = sel.querySelector('option[value=""]') ? '<option value="">Automática</option>' : '';
    sel.innerHTML = SEL + auto + catOpts(t.value);
    updateSelectButton(sel);
  } else if (t.dataset.widget) {
    const widgets = [...document.querySelectorAll('[data-widget]:checked')].map((c) => c.dataset.widget);
    run(async () => { S.settings = await api('/api/settings', { method: 'PUT', body: { widgets } }); });
  } else if (t.dataset.setting === 'baseCurrency') {
    run(async () => { await api('/api/settings', { method: 'PUT', body: { baseCurrency: t.value } }); toast('Moneda actualizada; se recalcularon los movimientos'); await reload(); });
  } else if (t.dataset.setting === 'defaultAccountId') {
    run(async () => { await api('/api/settings', { method: 'PUT', body: { defaultAccountId: t.value } }); toast('Cuenta predeterminada actualizada'); await reload(); });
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

// Al cerrar la hoja se detiene el dictado en curso
document.querySelectorAll('dialog').forEach((dialog) => {
  let backdropDown = false;
  const onBackdrop = (e) => {
    if (e.target !== dialog) return false;
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dialog.addEventListener('pointerdown', (e) => { backdropDown = onBackdrop(e); });
  dialog.addEventListener('click', (e) => {
    if (backdropDown && onBackdrop(e)) dialog.close();
    backdropDown = false;
  });
});
$('#dialog').addEventListener('close', () => {
  if ($('#dialog').open) return;
  if (ui.listening) recognition?.stop();
  if ($('#date-picker').open) $('#date-picker').close();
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
  if (params.get('accion') === 'nuevo') openRegister();
}

start().catch((error) => {
  if (error.status === 401) return;
  $('#main').innerHTML = `<section class="card">
    <h1>No pudimos abrir Bolsillo</h1>
    <p>${esc(navigator.onLine ? error.message : 'Conéctate a internet para cargar tus datos.')}</p>
    <button class="btn primary" id="retry-start">Reintentar</button>
  </section>`;
  $('#retry-start').addEventListener('click', () => location.reload());
});
