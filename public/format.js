// Utilidades puras de formato de moneda, fechas y montos (sin DOM ni estado global).

export const ZERO_DECIMAL = new Set(['COP', 'CLP', 'ARS', 'JPY', 'PYG']);

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function pad(n) {
  return String(n).padStart(2, '0');
}

export function iso(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function today() {
  return iso(new Date());
}

export function shiftDay(date, days) {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return iso(d);
}

export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('es', { month: 'long', year: 'numeric' });
}

export function dayLabel(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: y === new Date().getFullYear() ? undefined : 'numeric',
  });
}

export function fullDateLabel(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Fecha sin el año cuando es el año en curso: «15 de noviembre». */
export function niceDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es', {
    day: 'numeric',
    month: 'long',
    year: y === new Date().getFullYear() ? undefined : 'numeric',
  });
}

export function money(n, cur = 'COP') {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: cur,
    maximumFractionDigits: ZERO_DECIMAL.has(cur) ? 0 : 2,
  }).format(n);
}

export function safeMoney(n, cur, fallbackCur = 'COP') {
  try {
    return money(n, cur);
  } catch {
    return money(n, fallbackCur);
  }
}

export function compact(n) {
  return new Intl.NumberFormat('es-CO', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function groupAmount(value) {
  const [whole, fraction] = String(value).replace(/\./g, '').split(',');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (fraction === undefined ? '' : ',' + fraction);
}

export function amountNumber(value) {
  const s = String(value);
  if (!/^-?[\d.]*(?:,\d*)?$/.test(s)) return NaN;
  const raw = s.replace(/\./g, '').replace(',', '.');
  return /^-?(?:\d+\.?\d*|\.\d+)$/.test(raw) ? Number(raw) : NaN;
}

export function formatSavedAmount(value) {
  return value == null || value === ''
    ? ''
    : groupAmount(Number(value).toLocaleString('es-CO', { useGrouping: false, maximumFractionDigits: 20 }));
}

const monthAbbr = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
const registrationClock = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

export function movementDateRows({ date, createdAt }) {
  const label = (isoDay) => {
    const [year, month, day] = isoDay.split('-');
    return `${day} ${monthAbbr[Number(month) - 1]} ${year}`;
  };
  const row = (name, value) => `<div class="tx-ticket-row"><span class="tx-ticket-k">${name}</span><span class="tx-ticket-v">${esc(value)}</span></div>`;
  const day = label(date);
  const stamp = typeof createdAt === 'string' && /T\d{2}:\d{2}/.test(createdAt) ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(stamp)) return row('Fecha', day);
  const parts = Object.fromEntries(registrationClock.formatToParts(stamp).map(({ type, value }) => [type, value]));
  const registeredDay = `${parts.year}-${parts.month}-${parts.day}`;
  const dateTime = `${label(registeredDay)} ${parts.hour}:${parts.minute}`;
  return date === registeredDay ? row('Fecha', dateTime) : row('Fecha del movimiento', day) + row('Registrado', dateTime);
}
