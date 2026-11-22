import { norm } from './parser.js';
import { cardView, runQueryTool } from './assistant-tools.js';

const months = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ');

export function cardQuestion(question, db, today, fmt) {
  const q = norm(question).replace(/[¿?¡!.,]/g, '').trim();
  const active = db.assistant?.focus;
  const refersToCard = /\b(?:tarjeta|cupo|minimo|extracto)\b/.test(q);
  const focus = active?.cardId || !refersToCard ? active || {} : db.assistant?.lastCardFocus || active || {};
  const cards = (db.accounts || []).filter((a) => a.type === 'credito' && a.credit);
  const named = cards.filter((a) => (' ' + q + ' ').includes(' ' + norm(a.name) + ' '));
  const other = /\b(?:la otra|otra tarjeta)\b/.test(q);
  const moreLines = /^(?:ver mas movimientos|siguiente pagina)$/.test(q) && focus.metric === 'extracto';
  const olderCut = /^(?:ver (?:el )?corte anterior|corte anterior)$/.test(q) && focus.metric === 'extracto';
  const now = /^(?:y )?(?:ahora|ahorita|hoy)(?: cuanto(?: me queda)?)?$/.test(q);
  const follow = now || moreLines || olderCut || /^(?:y )?(?:(?:en |con |de )?(?:esa|la otra)(?: tarjeta)?|el mes pasado)$/.test(q) || named.some((a) => norm(a.name) === q);
  const metric = /\bminimo\b/.test(q) ? 'minimo' : /\bcupo\b/.test(q) ? 'cupo' : /\bextracto\b/.test(q) ? 'extracto'
    : /\b(?:vence|debo|deuda|pagar|proximo pago)\b/.test(q) ? 'pago' : follow ? focus.metric : null;
  if (!['cupo', 'extracto', 'pago', 'minimo'].includes(metric) || /\b(?:registra|registrar|compra|compre|abone|abona|transfiere|transferi|crea|elimina|corrige|aumenta|cambia|guarda|anota)\b/.test(q)) return null;
  if (!follow && !named.length && !/\b(?:tarjeta|esa|otra|cupo|extracto|vence)\b/.test(q) && !focus.cardId) return null;
  if (/\b(?:quiero pagar|paga|pagar con|registrar un pago)\b/.test(q)) return null;
  const previous = cards.find((c) => c.id === focus.cardId);
  const candidates = named.length ? named : other ? cards.filter((c) => c.id !== previous?.id) : previous ? [previous] : cards;
  const previousMonth = new Date(today.slice(0, 7) + '-01T00:00:00Z');
  previousMonth.setUTCDate(0);
  const month = months.findIndex((m) => q.split(' ').includes(m));
  const period = now ? '' : /mes pasado/.test(q) ? previousMonth.toISOString().slice(0, 7)
    : q.match(/\b\d{4}-\d\d(?:-\d\d)?\b/)?.[0] || (month >= 0 ? (q.match(/\b20\d\d\b/)?.[0] || today.slice(0, 4)) + '-' + String(month + 1).padStart(2, '0') : follow || other ? focus.period : '');
  const next = { metric, period: period || '' };
  if (candidates.length !== 1) return { engine: 'local', answer: candidates.length ? '¿Qué tarjeta quieres consultar?' : 'No encuentro otra tarjeta para consultar.',
    suggestions: candidates.map((a) => a.name), focus: { ...next, cardId: previous?.id || null } };
  const card = candidates[0];
  if (card.id === focus.cardId && focus.draftId) Object.assign(next, { draftId: focus.draftId, status: focus.status });
  const date = period?.length === 7 ? new Date(Date.UTC(+period.slice(0, 4), +period.slice(5), 0)).toISOString().slice(0, 10) : period || today;
  const asOf = date > today ? today : date;
  const v = cardView(card, db, asOf);
  const money = (n) => fmt(n, card.currency) + ' ' + card.currency;
  let answer;
  const suggestions = [];
  if (metric === 'extracto') {
    next.offset = olderCut ? (focus.offset || 0) + 1 : moreLines ? focus.offset || 0 : 0;
    next.linea = moreLines ? (focus.linea || 0) + 30 : 0;
    const result = runQueryTool('extractos_tarjeta', { tarjeta: card.name, fecha: period || '', offset: next.offset, linea: next.linea }, db, { today });
    const st = result.extracto;
    answer = st ? `${card.name} · corte ${st.corte}${st.estimado ? ' (estimado)' : ''}. Total ${money(st.total)}. Pendiente ${money(st.pendiente)}. Vence ${st.vence}.` : `No hay un extracto registrado de ${card.name} para ${period || 'ese período'}.`;
    if (st) answer += result.movimientos.map((r) => `\n• ${r.fecha} · ${r.tipo} · ${r.descripcion || card.name} · ${money(r.monto)}`).join('');
    if (st && result.totalLineas) answer += `\nRegistros ${next.linea + 1}–${next.linea + result.movimientos.length} de ${result.totalLineas}.`;
    if (result.siguienteLinea) suggestions.push('Ver más movimientos');
    if (result.siguiente !== null && st) suggestions.push('Ver corte anterior');
  } else if (metric === 'minimo') {
    const st = v.extractoActual;
    answer = st?.pagoMinimo == null || st.estimado
      ? `Falta el pago mínimo informado por el banco para ${card.name}. Puedes ingresarlo al confirmar el extracto.`
      : `Para ${card.name}, el mínimo del corte ${st.corte} es ${money(st.pagoMinimo)}. Quedan ${money(st.minimoPendiente)} del mínimo por pagar.`;
  } else if (metric === 'cupo') {
    answer = `Al ${asOf}, el cupo disponible de ${card.name} es ${money(v.disponible)}.` + (asOf < today ? ' Calculado con los movimientos registrados y el límite configurado actualmente.' : '');
  } else {
    answer = `${card.name} tiene una deuda total de ${money(v.deuda)}. ${v.extractoActual ? `El corte ${v.extractoActual.corte}${v.extractoActual.estimado ? ' (estimado)' : ''} vence el ${v.extractoActual.vence} y tiene ${money(v.extractoActual.pendiente)} pendientes.` : v.estadoExtracto}`;
    if (v.proximosPagos.length) answer += '\nPagos estimados de próximos cortes: ' + v.proximosPagos.map((p) => `${p.vence} · ${money(p.estimado)}`).join(', ') + '.';
  }
  return { engine: 'local', answer, suggestions, focus: { ...next, cardId: card.id } };
}
