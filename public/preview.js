// Renderizado de la vista previa de movimientos parseados (sin depender de app.js).
import { esc, today, dayLabel } from './format.js';
import { T } from './texts.js';

export function previewSummary(it, ctx) {
  const amount = Number(it.amount);
  const when = /^\d{4}-\d{2}-\d{2}$/.test(it.date || '') ? (it.date === today() ? 'hoy' : dayLabel(it.date)) : 'hoy';
  if (it.type === 'transfer') {
    const fromAcc = ctx.accountById(it.fromAccountId);
    const toAcc = ctx.accountById(it.toAccountId);
    const toLabel = it.toAccountId === '__new__' && it.toAccountName ? `${it.toAccountName} (nuevo bolsillo)` : (toAcc?.name || 'Destino');
    return `<span class="cat" style="--cat:#2563eb" aria-hidden="true">${ctx.ico(toAcc?.type === 'credito' || it.creditAction ? 'card' : 'transfer')}</span>
      <span class="grow"><div class="item-title">${esc(it.description || 'Transferencia')}</div><div class="item-meta">${esc(fromAcc?.name || 'Elegir origen')} → ${esc(toLabel)} · ${esc(when)}</div></span>
      <span class="item-amount num">${Number.isFinite(amount) && amount > 0 ? ctx.safeMoney(amount, it.currency || fromAcc?.currency || ctx.baseCurrency) : ''}</span>
      ${ctx.chevIcon}`;
  }
  const acc = ctx.accountById(it.creditAction || it.recurringId ? it.accountId : it.accountId || ctx.defaultAccountId);
  const category = it.recurringId ? 'Recurrente' : it.category;
  return `${ctx.catIcon(it.category, '', it.type)}
    <span class="grow"><div class="item-title">${esc(it.description || it.category)}</div><div class="item-meta">${esc(category)}${acc ? ` · ${esc(acc.name)}` : it.creditAction ? ' · Elegir tarjeta' : ''} · ${esc(when)}</div></span>
    <span class="item-amount num ${it.type === 'income' ? 'pos' : 'out'}">${it.type === 'income' ? '+' : '−'} ${Number.isFinite(amount) ? ctx.safeMoney(amount, it.currency || ctx.baseCurrency) : ''}</span>
    ${ctx.chevIcon}`;
}

/** Nota de una compra con tarjeta; avisa si, sumada a las compras anteriores del mismo mensaje, supera el cupo disponible. */
export function creditPurchaseNote(card, index, ctx) {
  const status = card.creditStatus;
  const used = (ctx.preview || []).slice(0, index + 1)
    .filter((it) => it.type !== 'transfer' && it.type !== 'income' && it.accountId === card.id && (it.currency || ctx.baseCurrency) === card.currency)
    .reduce((total, it) => total + (Number(it.amount) || 0), 0);
  const over = status ? Math.round((used - status.available) * 100) / 100 : 0;
  return over > 0
    ? `<p class="inline-alert warn credit-preview-note">${ctx.ico('warning')}<span>Supera el cupo disponible de ${esc(card.name)} por <strong>${ctx.safeMoney(over, card.currency)}</strong>. Se registrará igual; revisa el monto o la tarjeta.</span></p>`
    : `<p class="inline-note credit-preview-note">${ctx.ico('card')}<span>La compra ocupa cupo de ${esc(card.name)} y se registra como gasto.</span></p>`;
}

export function previewNoteHtml(it, index, ctx) {
  const isTransfer = it.type === 'transfer';
  const payment = it.creditAction === 'payment';
  const accId = it.creditAction === 'purchase' ? it.accountId : it.accountId || ctx.defaultAccountId;
  const acc = ctx.accountById(accId);
  const fromAcc = ctx.accountById(it.fromAccountId);
  const toAcc = ctx.accountById(it.toAccountId);
  const toLabel = it.toAccountId === '__new__' && it.toAccountName ? it.toAccountName : toAcc?.name;
  if (payment || (isTransfer && toAcc?.type === 'credito')) {
    return `<p class="inline-note credit-preview-note">${ctx.ico('card')}<span>El abono baja la deuda y resta saldo de la cuenta de origen.</span></p>`;
  }
  if (!isTransfer && it.type !== 'income' && acc?.type === 'credito') {
    return creditPurchaseNote(acc, index, ctx);
  }
  if (isTransfer) {
    if (!fromAcc || !toLabel) {
      return `<p class="inline-alert warn">${ctx.ico('warning')}<span>Elige la cuenta de origen y el destino para esta transferencia.</span></p>`;
    }
    return `<p class="inline-note">${ctx.ico('transfer')}<span>Moverá saldo de <strong>${esc(fromAcc.name)}</strong> a <strong>${esc(toLabel)}</strong> sin contarse como gasto ni ingreso.</span></p>`;
  }
  if (acc) {
    return `<p class="inline-note">${ctx.ico(it.type === 'income' ? 'trendUp' : 'trendDown')}<span>Se ${it.type === 'income' ? 'sumará a' : 'descontará de'} <strong>${esc(acc.name)}</strong> al guardar.</span></p>`;
  }
  return '';
}

export function previewHtml(ctx, open = new Set()) {
  if (!ctx.preview || !ctx.preview.length) return '';
  const n = ctx.preview.length;
  const confirmLabel = n === 1 && ctx.preview[0].recurringId ? 'Confirmar pago' : 'Guardar ' + T.plural(n, 'movimiento', 'movimientos');
  return `<div class="preview">
    <div class="step-title"><span class="step-dot">2</span><strong>Revisa ${n === 1 ? 'el movimiento' : `los ${n} movimientos`}</strong>
      <span class="chip">${ctx.engine === 'ia' ? `${ctx.ico('spark')} Con IA` : 'Analizador local'}</span></div>
    <div class="preview-list">
    ${ctx.preview.map((it, i) => {
      if (it.recurringId) return `<details class="preview-item" data-i="${i}" ${open.has(i) ? 'open' : ''}>
        <summary>${previewSummary(it, ctx)}</summary>
        <div class="preview-body">
          <div class="row between nowrap">
            <strong>Pago de recurrente</strong>
            <button type="button" class="btn icon danger" data-action="pv-remove" data-i="${i}" aria-label="Quitar «${esc(it.description)}» de la lista">${ctx.ico('trash')}</button>
          </div>
          <p class="muted small">Programado para el ${esc(dayLabel(it.recurringDueDate))}.</p>
          <div class="fields">
            <label>Monto en ${esc(it.currency)}<input data-f="amount" ${ctx.moneyField(it.amount)} required></label>
            <label>Fecha del pago<input data-f="date" type="date" value="${esc(it.date)}" max="${today()}" required></label>
          </div>
        </div>
      </details>`;
      const isTransfer = it.type === 'transfer';
      const payment = it.creditAction === 'payment';
      const purchase = it.creditAction === 'purchase';
      const accId = purchase ? it.accountId : it.accountId || ctx.defaultAccountId;
      const acc = ctx.accountById(accId);
      const fromAcc = ctx.accountById(it.fromAccountId);
      const toAcc = ctx.accountById(it.toAccountId);
      const newOpt = it.toAccountName ? `<option value="__new__"${it.toAccountId === '__new__' ? ' selected' : ''}>+ Crear bolsillo «${esc(it.toAccountName)}»</option>` : '';
      const hasNewPocket = it.toAccountId === '__new__' && Boolean(it.toAccountName);
      const unresolved = Boolean(
        (purchase && !acc) ||
        (payment && (!fromAcc || !toAcc)) ||
        (isTransfer && !payment && (!fromAcc || (!toAcc && !hasNewPocket)))
      );
      const transferDestinationDefault = payment
        ? ''
        : ctx.accounts.find((a) => a.id !== (it.fromAccountId || ctx.defaultAccountId))?.id || '';
      const transferToId = it.toAccountId || transferDestinationDefault;
      return `<details class="preview-item" data-i="${i}" ${open.has(i) || unresolved ? 'open' : ''}>
      <summary>${previewSummary(it, ctx)}</summary>
      <div class="preview-body">
        <div class="row between nowrap">
          ${it.creditAction ? `<strong>${payment ? 'Abono a tarjeta' : 'Compra con tarjeta'}</strong>` : `<div class="seg" role="group" aria-label="Tipo">
            <button type="button" data-action="pv-type" data-i="${i}" data-type="expense" aria-pressed="${it.type === 'expense' || (!isTransfer && it.type !== 'income')}">Gasto</button>
            <button type="button" data-action="pv-type" data-i="${i}" data-type="income" aria-pressed="${it.type === 'income'}">Ingreso</button>
            <button type="button" data-action="pv-type" data-i="${i}" data-type="transfer" aria-pressed="${isTransfer}" ${ctx.accounts.length < 2 && !it.toAccountName ? 'disabled' : ''}>Transferencia</button>
          </div>`}
          <button type="button" class="btn icon danger" data-action="pv-remove" data-i="${i}" aria-label="Quitar «${esc(it.description || 'este movimiento')}» de la lista">${ctx.ico('trash')}</button>
        </div>
        <div class="fields">
          <label style="grid-column:span 2">Descripción<input data-f="description" value="${esc(it.description)}"></label>
          <label>Monto<input data-f="amount" ${ctx.moneyField(it.amount)} required></label>
          <label>Moneda<select data-f="currency">${ctx.SEL}${ctx.currencyOpts(it.currency)}</select></label>
          ${isTransfer ? `
            <label>Desde<select data-f="fromAccountId">${ctx.SEL}${payment || !it.fromAccountId ? ctx.sourceOptionPrompt : ''}${ctx.accountOpts(it.fromAccountId || '', ctx.cashAccounts())}</select></label>
            <label>${payment ? 'Tarjeta' : 'Hacia'}<select data-f="toAccountId">${ctx.SEL}${payment ? ctx.creditOptionPrompt : newOpt}${ctx.accountOpts(transferToId, payment ? ctx.creditAccounts() : ctx.accounts)}</select></label>
            <label style="grid-column:span 2">Fecha<input data-f="date" type="date" value="${esc(it.date)}"></label>
          ` : `
            <label>Categoría<select data-f="category">${ctx.SEL}${ctx.catOpts(it.type, it.category)}</select></label>
            <label>Fecha<input data-f="date" type="date" value="${esc(it.date)}"></label>
            <label style="grid-column:span 2">${purchase ? 'Tarjeta' : 'Cuenta'}<select data-f="accountId">${ctx.SEL}${purchase ? ctx.creditOptionPrompt : ''}${ctx.accountOpts(accId, purchase ? ctx.creditAccounts() : it.type === 'income' ? ctx.cashAccounts() : ctx.accounts)}</select></label>
            ${ctx.installmentField(it.installments, it.type === 'expense' && acc?.type === 'credito', true)}
            <label style="grid-column:span 2">Etiquetas<input data-f="tags" value="${esc((it.tags || []).join(' '))}" placeholder="viaje trabajo"></label>
          `}
        </div>
        <div data-preview-note>${previewNoteHtml(it, i, ctx)}</div>
      </div>
    </details>`;
    }).join('')}
    </div>
    <p class="muted small preview-hint">Toca cualquier movimiento para corregirlo antes de guardar.</p>
    <p class="form-error preview-error" role="alert"></p>
    <div class="preview-foot"><button type="button" class="btn primary grow" data-action="pv-save">${ctx.ico('check')} ${confirmLabel}</button><button type="button" class="btn ghost" data-action="pv-cancel">Descartar</button></div>
  </div>`;
}
