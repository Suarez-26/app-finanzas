import { esc, money as formatMoney } from './format.js';

let S;
const money = (n) => formatMoney(n, S.settings.baseCurrency);

function renderLoggedOut() {
  const root = document.getElementById('w');
  root.removeAttribute('aria-busy');
  root.innerHTML = '<section class="card"><p><a href="/">Entra a Bolsillo</a> para ver el widget.</p></section>';
}

async function request(url, opts = {}) {
  const headers = { 'X-Finanzas-Request': '1', ...(opts.headers || {}) };
  const init = { method: opts.method || 'GET', headers };
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  const response = await fetch(url, init);
  if (response.status === 401) {
    renderLoggedOut();
    const err = new Error('Inicia sesión para continuar.');
    err.status = 401;
    throw err;
  }
  const isJson = response.headers.get('content-type')?.includes('application/json');
  if (response.ok && !isJson) {
    throw new Error('Bolsillo se está iniciando. Inténtalo de nuevo en unos segundos.');
  }
  const data = isJson ? await response.json().catch(() => ({})) : {};
  if (!response.ok) {
    const err = new Error(data.error || 'No pudimos completar la acción. Inténtalo de nuevo en unos segundos.');
    err.status = response.status;
    throw err;
  }
  return data;
}

async function load(note = '') {
  const root = document.getElementById('w');
  S = await request('/api/state');
  const d = new Date();
  const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const tx = S.transactions.filter((t) => t.date.startsWith(ym));
  const sum = (a) => a.reduce((s, t) => s + t.amountBase, 0);
  const exp = tx.filter((t) => t.type === 'expense');
  const inc = sum(tx.filter((t) => t.type === 'income'));
  const by = Object.create(null);
  exp.forEach((t) => { by[t.category] = (by[t.category] || 0) + t.amountBase; });
  const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const max = top[0]?.[1] || 1;

  root.removeAttribute('aria-busy');
  root.innerHTML = `
    <section class="hero">
      <div class="row between"><span class="label">Balance de ${esc(d.toLocaleDateString('es', { month: 'long', year: 'numeric' }))}</span><a class="small" href="/" style="color:var(--hero-in)">Abrir Bolsillo</a></div>
      <div class="value num ${inc - sum(exp) < 0 ? 'neg' : ''}">${money(inc - sum(exp))}</div>
      <div class="flows"><span class="in num"><small>Ingresos</small>+ ${money(inc)}</span><span class="out num"><small>Gastos</small>− ${money(sum(exp))}</span></div>
    </section>
    <section class="card"><h2 style="margin-bottom:10px">Dónde más gastaste</h2>
      ${top.length ? `<div class="hbars">${top.map(([c, v]) => `<div class="hbar" style="cursor:default"><span class="name">${esc(c)}</span><span class="track"><span class="fill" style="--pct:${(v / max) * 100}%"></span></span><span class="val num">${money(v)}</span></div>`).join('')}</div>` : '<p class="muted small">Aún no hay gastos este mes.</p>'}
    </section>
    <form class="card" id="quick">
      <h2 style="margin-bottom:10px">Registro rápido</h2>
      <div class="quick-row"><input name="text" placeholder="almuerzo 20 mil" aria-label="Movimiento" required autocomplete="off"><button type="submit" class="btn primary">Guardar</button></div>
      <p class="small" style="margin-top:8px" id="note" role="status">${esc(note)}</p>
    </form>`;

  const form = document.getElementById('quick');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = new FormData(form).get('text');
    const noteEl = document.getElementById('note');
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      const { items } = await request('/api/parse', { method: 'POST', body: { text } });
      if (!items.length) {
        if (noteEl?.isConnected) noteEl.textContent = 'No encontré un monto. Prueba con «almuerzo 20 mil».';
        return;
      }
      const missingCredit = items.find(
        (it) =>
          (it.creditAction === 'purchase' && !it.accountId) ||
          (it.creditAction === 'payment' && (!it.toAccountId || !it.fromAccountId))
      );
      if (missingCredit) {
        const hasCards = (S.accounts || []).some((a) => a.type === 'credito');
        if (noteEl?.isConnected) {
          noteEl.textContent = hasCards
            ? 'No identificamos la tarjeta de crédito o la cuenta de origen. Indícala en el texto o regístralo desde Bolsillo.'
            : 'Primero agrega una tarjeta de crédito en Bolsillo para registrar compras o abonos con tarjeta.';
        }
        return;
      }
      const missingTransfer = items.find((it) => it.type === 'transfer' && (!it.fromAccountId || !it.toAccountId));
      if (missingTransfer) {
        if (noteEl?.isConnected) {
          noteEl.textContent = 'No identificamos la cuenta de origen o destino. Indícala en el texto o regístralo desde Bolsillo.';
        }
        return;
      }
      const newPockets = items.filter((it) => it.type === 'transfer' && it.toAccountId === '__new__');
      if (newPockets.length) {
        const names = [...new Set(newPockets.map((it) => it.toAccountName).filter(Boolean))];
        const label = names.length ? names.map((n) => `«${n}»`).join(', ') : 'un bolsillo nuevo';
        if (!window.confirm(`¿Crear ${names.length > 1 ? 'los bolsillos' : 'el bolsillo'} ${label} y guardar la transferencia?`)) {
          if (noteEl?.isConnected) noteEl.textContent = 'Registro cancelado. No se creó ningún bolsillo.';
          return;
        }
      }
      const { saved } = await request('/api/transactions', { method: 'POST', body: { items } });
      await load(`Guardado: ${saved.map((t) => t.description).join(', ')}. Puedes deshacerlo desde Bolsillo.`);
    } catch (err) {
      if (err?.status === 401) return;
      if (noteEl?.isConnected) {
        noteEl.textContent = navigator.onLine
          ? (err?.message || 'No pudimos guardar el movimiento.')
          : 'Sin conexión. Necesitas internet para guardar tus datos.';
      }
    } finally {
      if (submitBtn?.isConnected) submitBtn.disabled = false;
    }
  });
}

load().catch((err) => {
  if (err?.status === 401) return;
  const root = document.getElementById('w');
  root.removeAttribute('aria-busy');
  root.innerHTML = `<section class="card"><p>${esc(navigator.onLine ? err.message : 'Sin conexión. Necesitas internet para cargar tus datos; reintentaremos cuando vuelvas.')}</p>
    <button type="button" class="btn primary" id="widget-retry" style="margin-top:12px">Reintentar</button></section>`;
  document.getElementById('widget-retry')?.addEventListener('click', () => location.reload());
});

addEventListener('online', () => location.reload());

let lastWidgetSyncAt = 0;
function syncWidgetOnReturn() {
  if (document.visibilityState === 'hidden' || !S) return;
  const input = document.querySelector('#quick input[name="text"]');
  if (input && input.value.trim()) return;
  const now = Date.now();
  if (now - lastWidgetSyncAt < 3000) return;
  lastWidgetSyncAt = now;
  load().catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncWidgetOnReturn(); });
addEventListener('focus', syncWidgetOnReturn);
