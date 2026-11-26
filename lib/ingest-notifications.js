// Utilidades para la ingesta de notificaciones bancarias desde Android / Atajos:
// 1. Detección automática de cuenta/tarjeta por título de notificación o paquete Android.
// 2. Deduplicación anti-doble cobro cuando llegan Push + SMS del mismo pago o reintentos offline.
import { BANK_PACKAGES, norm } from './parser.js';

export const APP_PACKAGE_HINTS = BANK_PACKAGES;

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const containsWord = (haystack, needle) => {
  const k = norm(String(needle || '')).trim();
  if (!k || k.length < 2) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escRe(k)}(?=$|[^a-z0-9])`).test(haystack);
};

export function resolveNotificationAccount({ title = '', app = '', accounts = [], type = 'expense' } = {}) {
  if (!Array.isArray(accounts) || !accounts.length) return null;
  const pkgHint = APP_PACKAGE_HINTS[String(app || '').trim().toLowerCase()] || '';
  const combined = norm([title, pkgHint].filter(Boolean).join(' ')).trim();
  if (!combined) return null;

  const eligible = accounts.filter((a) => (type === 'income' ? a.type !== 'credito' : true));
  const sorted = [...eligible].sort((a, b) => String(b.name || '').length - String(a.name || '').length);

  // 1. Coincidencia exacta contra nombre de la cuenta
  const exact = sorted.find((a) => norm(a.name || '').trim() === combined);
  if (exact) return exact;

  // 2. Coincidencia por límite de palabra contra nombre de la cuenta
  const byName = sorted.find((a) => containsWord(combined, a.name));
  if (byName) return byName;

  // 3. Coincidencia por emisor/banco cuando haya una única cuenta o tarjeta elegible de ese banco
  const byIssuer = eligible.filter((a) => a.issuer && containsWord(combined, a.issuer));
  if (byIssuer.length === 1) return byIssuer[0];

  return null;
}

export function applyNotificationAccountFallback(items = [], { title = '', app = '', accounts = [] } = {}) {
  return items.map((item) => {
    if (!item || item.type === 'transfer') return item;
    if (item.accountId) return item;
    if (item.creditAction === 'purchase') return item;

    const matched = resolveNotificationAccount({ title, app, accounts, type: item.type });
    if (!matched) return item;

    const updated = {
      ...item,
      accountId: matched.id,
      account: matched.name,
      currency: item.currency || matched.currency,
    };
    if (matched.type === 'credito' && updated.type === 'expense') {
      updated.creditAction = 'purchase';
    }
    return updated;
  });
}

function itemFingerprint(item, baseCurrency = 'COP') {
  const type = item.type || 'expense';
  const amountUnits = Math.round(Number(item.amount || 0) * 100);
  const currency = String(item.currency || baseCurrency).toUpperCase();
  const account = item.accountId || item.toAccountId || item.fromAccountId || '';
  const desc = norm(String(item.description || '')).replace(/\s+/g, ' ').trim().slice(0, 32);
  return `${type}|${amountUnits}|${currency}|${account}|${desc}`;
}

export function createIngestDedupCache({ ttlMs = 120_000, maxEntries = 500 } = {}) {
  const seenFingerprints = new Map();
  const seenNotificationIds = new Map();

  const prune = (map, now) => {
    for (const [k, exp] of map) {
      if (exp <= now) map.delete(k);
    }
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      map.delete(oldest);
    }
  };

  return {
    filterDuplicates(items = [], { baseCurrency = 'COP', notificationId = '' } = {}, now = Date.now()) {
      prune(seenFingerprints, now);
      prune(seenNotificationIds, now);
      const nid = String(notificationId || '').trim();
      if (nid && (seenNotificationIds.get(nid) || 0) > now) {
        return { fresh: [], duplicateCount: items.length };
      }
      const fresh = [];
      let duplicateCount = 0;
      for (const item of items) {
        const fp = itemFingerprint(item, baseCurrency);
        if ((seenFingerprints.get(fp) || 0) > now) {
          duplicateCount++;
        } else {
          fresh.push(item);
        }
      }
      return { fresh, duplicateCount };
    },
    remember(items = [], { baseCurrency = 'COP', notificationId = '' } = {}, now = Date.now()) {
      prune(seenFingerprints, now);
      prune(seenNotificationIds, now);
      const exp = now + ttlMs;
      const nid = String(notificationId || '').trim();
      if (nid) seenNotificationIds.set(nid, exp);
      for (const item of items) {
        seenFingerprints.set(itemFingerprint(item, baseCurrency), exp);
      }
    },
    clear() {
      seenFingerprints.clear();
      seenNotificationIds.clear();
    },
  };
}
