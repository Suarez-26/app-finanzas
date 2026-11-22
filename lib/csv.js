// Exportación e importación de movimientos en formato CSV con protección contra inyección de fórmulas.
import crypto from 'node:crypto';
import { norm } from './parser.js';

export const CSV_COLUMNS = [
  'fecha', 'tipo', 'descripcion', 'categoria', 'monto', 'moneda', 'monto_base',
  'etiquetas', 'origen', 'cuenta', 'cuotas', 'id_movimiento', 'compra_original',
];

export const HEADER_ALIASES = {
  date: ['fecha', 'date', 'dia'],
  description: ['descripcion', 'description', 'concepto', 'detalle', 'nombre', 'comercio'],
  amount: ['monto', 'amount', 'valor', 'importe', 'cantidad', 'total'],
  type: ['tipo', 'type'],
  category: ['categoria', 'category'],
  currency: ['moneda', 'currency', 'divisa'],
  tags: ['etiquetas', 'tags', 'etiqueta'],
  account: ['cuenta', 'account'],
  installments: ['cuotas'],
  exportId: ['id_movimiento'],
  refundOf: ['compra_original'],
};

export const csvCell = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function parseCsv(text) {
  text = String(text || '').replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

export function parseCsvAmount(s) {
  const neg = /^\s*(?:[^\d.,\s-]{1,4}\s*-\s*|[-(])/.test(s);
  const clean = s.replace(/[^\d.,]/g, '');
  if (!clean) return NaN;
  let n;
  if (/^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/.test(clean)) {
    const dec = clean.match(/[.,](\d{1,2})$/);
    n = Number((dec ? clean.slice(0, dec.index) : clean).replace(/[.,]/g, '') + (dec ? '.' + dec[1] : ''));
  } else {
    n = Number(clean.replace(',', '.'));
  }
  return neg ? -n : n;
}

export function parseCsvDate(s) {
  s = s.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

export const movementKey = (t) =>
  JSON.stringify([t.date, t.type, t.amount, t.currency, norm(t.description).trim().replace(/\s+/g, ' ')]);

export function exportCsv(db) {
  const rows = [...db.transactions].sort((a, b) => b.date.localeCompare(a.date)).map((t) =>
    [
      t.date,
      t.type === 'income' ? 'ingreso' : 'gasto',
      t.description,
      t.category,
      t.amount,
      t.currency,
      t.amountBase,
      t.tags.join(' '),
      t.source,
      db.accounts.find((a) => a.id === t.accountId)?.name ?? '',
      t.installments || '',
      t.id,
      t.refundOf || '',
    ].map(csvCell).join(','));
  return '\uFEFF' + [CSV_COLUMNS.join(','), ...rows].join('\r\n');
}

export async function buildCsvImportPlan(text, snapshot, { buildTx, makeRefund, validDate, httpError }) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw httpError(400, 'El archivo CSV está vacío. Revisa que tenga una fila por movimiento.');
  const header = rows[0].map((h) => norm(h.trim()).replace(/[^a-z_]/g, ''));
  const col = {};
  for (const [field, names] of Object.entries(HEADER_ALIASES)) col[field] = header.findIndex((h) => names.includes(h));
  if (col.amount < 0) throw httpError(400, 'El CSV necesita una columna de monto (monto, valor, importe o amount)');

  const data = rows.slice(1);
  const ownExport = header.includes('monto_base') && header.includes('origen');
  const unguard = (s) => (ownExport && /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);
  const parseAmount = (value) => (ownExport && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ? Number(value) : parseCsvAmount(value));
  const signed = data.some((r) => parseAmount((r[col.amount] || '').trim()) < 0);

  const items = [];
  let skipped = 0;
  for (const r of data) {
    const get = (f, rawText = false) => {
      const val = col[f] >= 0 ? (r[col[f]] || '') : '';
      return (rawText ? unguard(val) : val).trim();
    };
    const raw = parseAmount(get('amount'));
    if (!Number.isFinite(raw) || raw === 0) { skipped++; continue; }
    const t = norm(get('type'));
    const type = t ? (/ingreso|income|abono|credito/.test(t) ? 'income' : 'expense') : signed ? (raw < 0 ? 'expense' : 'income') : 'expense';
    const date = parseCsvDate(get('date'));
    if (get('date') && !validDate(date)) { skipped++; continue; }
    items.push({
      type,
      amount: Math.abs(raw),
      currency: get('currency', true) || undefined,
      description: get('description', true),
      installments: get('installments') || 1,
      exportId: get('exportId'),
      refundOf: ownExport && get('refundOf'),
      category: get('category', true),
      date: date || undefined,
      tags: get('tags', true),
      ...(get('account', true) ? { account: get('account', true) } : {}),
    });
  }

  const counts = new Map();
  const count = (key) => counts.set(key, (counts.get(key) || 0) + 1);
  for (const tx of snapshot.transactions) {
    count(movementKey(tx));
    if (tx.csvUndatedKey) count(tx.csvUndatedKey);
  }

  const additions = [];
  const linked = new Map();
  const referenced = new Set(items.filter((item) => item.refundOf).map((item) => item.refundOf));
  const matched = new Set();
  const ledger = [...snapshot.transactions];
  let duplicates = 0;

  for (const item of items.filter((row) => !row.refundOf)) {
    let tx;
    try {
      tx = await buildTx(item, 'csv');
    } catch (e) {
      if (e.status >= 400 && e.status < 500) { skipped++; continue; }
      throw e;
    }
    const key = item.date
      ? movementKey(tx)
      : 'sin-fecha:' + crypto.createHash('sha256').update(movementKey({ ...tx, date: null })).digest('hex');
    const remaining = counts.get(key) || 0;
    if (remaining) {
      if (referenced.has(item.exportId)) {
        const matches = snapshot.transactions.filter((entry) => !matched.has(entry.id) && movementKey(entry) === key);
        const match = matches.find((entry) => entry.id === item.exportId) || matches[0];
        if (match) { linked.set(item.exportId, match.id); matched.add(match.id); }
      }
      counts.set(key, remaining - 1);
      duplicates++;
      continue;
    }
    if (!item.date) tx.csvUndatedKey = key;
    additions.push(tx);
    ledger.push(tx);
    if (item.exportId) linked.set(item.exportId, tx.id);
  }

  for (const item of items.filter((row) => row.refundOf)) {
    const purchaseId = linked.get(item.refundOf) || item.refundOf;
    const match = snapshot.transactions.find((tx) => !matched.has(tx.id) && tx.refundOf === purchaseId && tx.amount === -item.amount && tx.date === item.date);
    if (match) { matched.add(match.id); duplicates++; continue; }
    if (!ledger.some((entry) => entry.id === purchaseId)) { skipped++; continue; }
    let refund;
    try {
      refund = makeRefund(purchaseId, item, ledger);
    } catch (e) {
      if (e.status >= 400 && e.status < 500) { skipped++; continue; }
      throw e;
    }
    additions.push(refund);
    ledger.push(refund);
  }

  return { additions, pending: additions.length, skipped, duplicates };
}
