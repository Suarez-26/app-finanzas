// Utilidades para la ingesta de notificaciones bancarias desde Android / Atajos:
// 1. Detección automática de la cuenta por título de notificación o paquete Android.
// 2. Deduplicación anti-doble cobro cuando llegan Push + SMS del mismo pago o reintentos offline.
import { BANK_PACKAGES, norm } from './parser.js';

export const APP_PACKAGE_HINTS = BANK_PACKAGES;

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const containsWord = (haystack, needle) => {
  const k = norm(String(needle || '')).trim();
  if (!k || k.length < 2) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escRe(k)}(?=$|[^a-z0-9])`).test(haystack);
};

/**
 * Cuenta con saldo (no tarjeta de crédito) que nombra el título de la notificación o la app que la publicó.
 * Las tarjetas se deducen en el analizador, que ve el texto completo: solo una compra explícita va a la tarjeta.
 */
export function resolveNotificationAccount({ title = '', app = '', accounts = [] } = {}) {
  if (!Array.isArray(accounts) || !accounts.length) return null;
  const pkgHint = APP_PACKAGE_HINTS[String(app || '').trim().toLowerCase()] || '';
  const combined = norm([title, pkgHint].filter(Boolean).join(' ')).trim();
  if (!combined) return null;

  const eligible = accounts.filter((a) => a.type !== 'credito');
  const sorted = [...eligible].sort((a, b) => String(b.name || '').length - String(a.name || '').length);

  // 1. Coincidencia exacta contra nombre de la cuenta
  const exact = sorted.find((a) => norm(a.name || '').trim() === combined);
  if (exact) return exact;

  // 2. Coincidencia por límite de palabra contra nombre de la cuenta
  return sorted.find((a) => containsWord(combined, a.name)) || null;
}

export function applyNotificationAccountFallback(items = [], { title = '', app = '', accounts = [] } = {}) {
  return items.map((item) => {
    if (!item || item.type === 'transfer') return item;
    if (item.accountId && !(item.type === 'income' && accounts.some((a) => a.id === item.accountId && a.type === 'credito'))) return item;
    if (item.creditAction === 'purchase') return item;

    const matched = resolveNotificationAccount({ title, app, accounts });
    if (!matched) return item;

    return {
      ...item,
      accountId: matched.id,
      account: matched.name,
      currency: item.currency || matched.currency,
    };
  });
}

// Palabras que no identifican a un recurrente («Pago del arriendo» → «arriendo»)
const RECURRING_STOPWORDS = new Set(['a', 'al', 'de', 'del', 'el', 'la', 'los', 'las', 'mi', 'un', 'una', 'y', 'en', 'con', 'por', 'para',
  'plan', 'servicio', 'servicios', 'recurrente', 'factura', 'pago', 'recibo', 'suscripcion', 'mensual', 'mes', 'cuota']);
const recurringWords = (value) => norm(String(value || '')).replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ')
  .filter((word) => word.length >= 3 && !RECURRING_STOPWORDS.has(word));
const shiftIsoDays = (iso, days) => {
  const date = new Date(iso + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
// Un pago atrasado se reconoce hasta este número de días después de su fecha programada
export const RECURRING_MATCH_DAYS = 45;

/**
 * Recurrente pendiente que paga este movimiento de una notificación, o null si no hay uno inequívoco.
 * Solo cuenta un recurrente activo, del mismo tipo y moneda, cuya fecha programada ya llegó (como al marcarlo a mano).
 * - Si el aviso nombra el recurrente (todas sus palabras aparecen), el monto puede variar entre la mitad y el doble:
 *   las facturas de servicios cambian cada mes.
 * - Un monto coincidente por sí solo deja el recurrente pendiente.
 * Con más de un candidato no se elige ninguno y el aviso se registra como un gasto o ingreso normal.
 */
export function matchRecurringPayment(item, { text = '', recurring = [], today, baseCurrency = 'COP', exclude = new Set() } = {}) {
  if (!item || !today || item.type === 'transfer' || item.creditAction === 'payment') return null;
  const amount = Number(item.amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const type = item.type === 'income' ? 'income' : 'expense';
  const currency = String(item.currency || baseCurrency).toUpperCase();
  const paymentDate = item.date || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || paymentDate > today) return null;
  const oldest = shiftIsoDays(today, -RECURRING_MATCH_DAYS);
  const due = recurring.filter((rule) => rule?.active && !exclude.has(rule.id)
    && (rule.type === 'income' ? 'income' : 'expense') === type
    && String(rule.currency || baseCurrency).toUpperCase() === currency
    && typeof rule.nextDate === 'string' && rule.nextDate <= paymentDate && rule.nextDate >= oldest
    && Number.isFinite(rule.amount) && rule.amount > 0);
  if (!due.length) return null;
  const said = new Set(recurringWords(text));
  const named = due.filter((rule) => {
    const words = recurringWords(rule.description);
    return words.length > 0 && words.every((word) => said.has(word)) && amount >= rule.amount / 2 && amount <= rule.amount * 2;
  });
  return named.length === 1 ? named[0] : null;
}

function itemFingerprint(item, baseCurrency = 'COP') {
  const type = item.type || 'expense';
  const amountUnits = Math.round(Number(item.amount || 0) * 100);
  const currency = String(item.currency || baseCurrency).toUpperCase();
  const account = type === 'transfer' ? [item.fromAccountId, item.toAccountId].join('>')
    : item.accountId || '';
  const desc = norm(String(item.description || '')).replace(/\s+/g, ' ').trim().slice(0, 32);
  return `${type}|${amountUnits}|${currency}|${account}|${item.cardLast4 || ''}|${desc}`;
}

/** Clave estable de una notificación de Android («key|postTime» → «key»): identifica las actualizaciones del mismo aviso. */
const notificationKey = (notificationId) => {
  const id = String(notificationId || '').trim();
  const cut = id.lastIndexOf('|');
  return cut > 0 ? id.slice(0, cut) : '';
};

/**
 * Recuerda durante unos minutos los movimientos ya registrados desde notificaciones.
 * Se considera el mismo pago cuando la huella coincide y llega desde otra app (Push del banco + SMS)
 * o como actualización del mismo aviso de Android. Dos compras iguales avisadas por la misma app
 * en notificaciones distintas son dos pagos reales y se registran ambas.
 * Debe usarse dentro del candado de escritura del servidor para que comprobar y recordar sea atómico.
 */
export function createIngestDedupCache({ ttlMs = 120_000, maxEntries = 500 } = {}) {
  const seenFingerprints = new Map();
  const seenNotificationIds = new Map();

  const prune = (map, now) => {
    for (const [k, entry] of map) {
      if ((typeof entry === 'number' ? entry : entry.exp) <= now) map.delete(k);
    }
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      map.delete(oldest);
    }
  };

  return {
    filterDuplicates(items = [], { baseCurrency = 'COP', notificationId = '', app = '' } = {}, now = Date.now()) {
      prune(seenFingerprints, now);
      prune(seenNotificationIds, now);
      const nid = String(notificationId || '').trim();
      if (nid && (seenNotificationIds.get(nid) || 0) > now) {
        return { fresh: [], duplicateCount: items.length };
      }
      const source = String(app || '').trim().toLowerCase();
      const key = notificationKey(nid);
      const fresh = [];
      let duplicateCount = 0;
      for (const item of items) {
        const seen = seenFingerprints.get(itemFingerprint(item, baseCurrency));
        const samePayment = seen && seen.exp > now && (seen.app !== source || (key && seen.key === key));
        if (samePayment) duplicateCount++;
        else fresh.push(item);
      }
      return { fresh, duplicateCount };
    },
    remember(items = [], { baseCurrency = 'COP', notificationId = '', app = '' } = {}, now = Date.now()) {
      prune(seenFingerprints, now);
      prune(seenNotificationIds, now);
      const exp = now + ttlMs;
      const nid = String(notificationId || '').trim();
      if (nid) seenNotificationIds.set(nid, exp);
      const entry = { exp, app: String(app || '').trim().toLowerCase(), key: notificationKey(nid) };
      for (const item of items) {
        seenFingerprints.set(itemFingerprint(item, baseCurrency), entry);
      }
    },
    clear() {
      seenFingerprints.clear();
      seenNotificationIds.clear();
    },
  };
}
