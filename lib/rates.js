// Gestión de monedas, tasas de cambio en caché, conversión y formato monetario.
export const FALLBACK_RATES = { USD: 1, COP: 4000, EUR: 0.92, MXN: 18, PEN: 3.7, BRL: 5.5, GBP: 0.78, ARS: 1000, CLP: 950 };
export const ZERO_DECIMAL = new Set(['COP', 'CLP', 'ARS', 'JPY', 'PYG']);
export const RATE_TTL_MS = 12 * 3600e3;
export const RATE_RETRY_COOLDOWN_MS = 60_000;

export const isRatesFresh = (ratesState, ttlMs = RATE_TTL_MS, now = Date.now()) =>
  Boolean(ratesState && ratesState.live && now - ratesState.fetchedAt < ttlMs);

export function convertSync(amount, from, to, ratesState) {
  if (from === to) return amount;
  const map = ratesState?.rates || ratesState || FALLBACK_RATES;
  if (!map[from] || !map[to]) return amount;
  return Math.round(((amount / map[from]) * map[to]) * 100) / 100;
}

export function formatMoney(n, cur = 'COP') {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: cur,
    maximumFractionDigits: ZERO_DECIMAL.has(cur) ? 0 : 2,
  }).format(n);
}

export function createRatesService({
  getRatesState,
  setRatesState,
  needsLoad = () => false,
  runOperation,
  fetchImpl = fetch,
  httpError,
  ttlMs = RATE_TTL_MS,
  cooldownMs = RATE_RETRY_COOLDOWN_MS,
}) {
  let inFlightRates = null;
  let lastRateAttempt = 0;

  async function fetchLiveRates() {
    if (inFlightRates) return inFlightRates;
    lastRateAttempt = Date.now();
    inFlightRates = (async () => {
      try {
        const r = await fetchImpl('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(5000) });
        if (!r.ok) {
          await r.body?.cancel().catch(() => {});
          throw new Error('HTTP ' + r.status);
        }
        const j = await r.json();
        if (j.result !== 'success' || !j.rates || typeof j.rates !== 'object') throw new Error('respuesta inválida');
        return { rates: j.rates, fetchedAt: Date.now(), live: true };
      } catch {
        return null;
      } finally {
        inFlightRates = null;
      }
    })();
    return inFlightRates;
  }

  async function ensureRates({ insideOperation = false } = {}) {
    if (!insideOperation && needsLoad()) await runOperation(() => {});
    const current = getRatesState();
    if (isRatesFresh(current, ttlMs)) return current;
    if (insideOperation && Date.now() - lastRateAttempt < cooldownMs && current) return current;
    const live = await fetchLiveRates();
    const fallbackAllowed = !getRatesState();
    const next = live || (fallbackAllowed ? { rates: FALLBACK_RATES, fetchedAt: Date.now(), live: false } : null);
    if (!next) return getRatesState();
    if (insideOperation) {
      setRatesState(next);
      return getRatesState();
    }
    return runOperation(() => {
      const latest = getRatesState();
      if (isRatesFresh(latest, ttlMs)) return latest;
      if (live || !latest) setRatesState(next);
      return getRatesState();
    });
  }

  async function getRates() {
    return ensureRates({ insideOperation: true });
  }

  async function convert(amount, from, to) {
    if (from === to) return amount;
    const { rates } = await getRates();
    if (!rates[from] || !rates[to]) {
      throw httpError(400, `No tenemos la tasa de ${rates[from] ? to : from}. Elige otra moneda.`);
    }
    return (amount / rates[from]) * rates[to];
  }

  function needsPrewarm() {
    return !isRatesFresh(getRatesState(), ttlMs) && Date.now() - lastRateAttempt >= cooldownMs;
  }

  return { ensureRates, getRates, convert, needsPrewarm };
}
