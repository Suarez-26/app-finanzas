// Almacén temporal LRU/TTL de borradores propuestos por el asistente antes de confirmar.
import crypto from 'node:crypto';
import { httpError } from './security.js';
import { FALLBACK_RATES } from './rates.js';

export function createChatDraftStore({ ttlMs = 900_000, maxEntries = 100 } = {}) {
  const drafts = new Map();

  function prune(now = Date.now()) {
    for (const [id, entry] of drafts) {
      if (!entry.busy && entry.expires <= now) drafts.delete(id);
    }
  }

  function evictOldestIdle() {
    for (const [id, entry] of drafts) {
      if (!entry.busy) {
        drafts.delete(id);
        return true;
      }
    }
    return false;
  }

  function touch(id, entry) {
    drafts.delete(id);
    drafts.set(id, entry);
  }

  function stage(proposal, snapshot, today, { categories, categorize, resolveAccount, validDate, isoDate, maxMoney }) {
    if (!proposal || typeof proposal !== 'object') return null;
    const date = isoDate(today);
    const baseCurrency = snapshot.settings.baseCurrency;
    const expCats = categories?.expense || [];
    const draft = { action: proposal.action, baseCurrency };
    const positive = (amount) => typeof amount === 'number' && Number.isFinite(amount) && amount > 0 && amount <= maxMoney;

    if (draft.action === 'budget') {
      if (!Array.isArray(proposal.budgets) || !proposal.budgets.length || proposal.budgets.length > expCats.length) return null;
      const seen = new Set();
      draft.budgets = [];
      for (const row of proposal.budgets) {
        if (!expCats.includes(row?.category) || !positive(row.amount) || seen.has(row.category)) return null;
        seen.add(row.category);
        // El límite mensual vigente vive en Plan; el formato anterior (budgets) solo si aún no se migró
        const plan = (snapshot.plans || []).find((p) => p.kind === 'limit' && p.category === row.category && p.period === 'month' && p.repeat);
        const prev = plan ? plan.amount : Object.hasOwn(snapshot.budgets || {}, row.category) ? snapshot.budgets[row.category] : null;
        draft.budgets.push({ category: row.category, amount: row.amount, previous: prev });
      }
    } else if (draft.action === 'expense' || draft.action === 'recurring') {
      if (!Array.isArray(proposal.items) || !proposal.items.length || proposal.items.length > 10) return null;
      if (draft.action === 'recurring' && proposal.items.length !== 1) return null;
      draft.items = [];
      for (const row of proposal.items) {
        const description = typeof row?.description === 'string' ? row.description.trim().slice(0, 120) : '';
        const currency = typeof row?.currency === 'string' ? row.currency.trim().toUpperCase() || baseCurrency : baseCurrency;
        if (!description || !positive(row.amount) || !Object.hasOwn(FALLBACK_RATES, currency)) return null;
        const category = expCats.includes(row.category) ? row.category : categorize(description, 'expense');
        const defaultId = row.accountId || row.account ? null : snapshot.settings.defaultAccountId;
        const chooseCard = draft.action === 'expense' && row.creditAction === 'purchase' && !row.accountId && !row.account;
        const acc = chooseCard ? null : resolveAccount(row, snapshot.accounts, defaultId);
        if ((!acc && (row.accountId || row.account)) || (!chooseCard && row.creditAction === 'purchase' && acc?.type !== 'credito')) return null;
        const accountFields = acc ? { accountId: acc.id, account: acc.name } : {};
        if (draft.action === 'recurring') {
          if (!['daily', 'weekly', 'monthly', 'yearly'].includes(row.frequency) || !validDate(row.date) || row.date < date) return null;
          draft.items.push({
            description, amount: row.amount, currency, category, date: row.date,
            frequency: row.frequency, recordToday: row.date === date, ...accountFields,
          });
        } else {
          if (row.date && !validDate(row.date)) return null;
          const installments = row.installments ?? 1;
          if (!Number.isInteger(installments) || installments < 1 || installments > 120 || (installments > 1 && !chooseCard && acc?.type !== 'credito')) return null;
          draft.items.push({
            description, amount: row.amount, currency, category, date: row.date || date, ...accountFields,
            ...(acc?.type === 'credito' || chooseCard ? { creditAction: 'purchase', installments } : {}),
            ...(chooseCard ? { chooseCard: true, useCardCurrency: !row.currency } : {}),
          });
        }
      }
    } else {
      return null;
    }

    return store(draft);
  }

  /** Guarda un borrador ya validado (por ejemplo, los cambios que propone el asistente con herramientas). */
  function store(draft) {
    prune();
    while (drafts.size >= maxEntries) {
      if (!evictOldestIdle()) return null;
    }
    const id = crypto.randomBytes(20).toString('hex');
    drafts.set(id, { draft, expires: Date.now() + ttlMs, busy: false });
    return { id, ...draft };
  }

  function beginConfirm(id) {
    const entry = drafts.get(id);
    if (!entry || entry.expires <= Date.now()) {
      if (entry && !entry.busy) drafts.delete(id);
      throw httpError(404, 'La propuesta ya no está disponible. Pide una nueva si aún la necesitas.');
    }
    if (entry.busy) throw httpError(409, 'La propuesta se está guardando. Espera el resultado.');
    touch(id, entry);
    entry.busy = true;
    return entry;
  }

  function endConfirm(id, committed = false) {
    const entry = drafts.get(id);
    if (!entry) return;
    entry.busy = false;
    if (committed) drafts.delete(id);
  }

  function discard(id) {
    const entry = drafts.get(id);
    if (!entry || entry.expires <= Date.now()) {
      if (entry && !entry.busy) drafts.delete(id);
      throw httpError(404, 'La propuesta ya no está disponible. Pide una nueva si aún la necesitas.');
    }
    if (entry.busy) throw httpError(409, 'La propuesta se está guardando. Espera el resultado.');
    drafts.delete(id);
  }

  return {
    stage,
    store,
    beginConfirm,
    endConfirm,
    discard,
    has(id) {
      prune();
      return drafts.has(id);
    },
    clear: () => drafts.clear(),
    get size() { prune(); return drafts.size; },
  };
}
