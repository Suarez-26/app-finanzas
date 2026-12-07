// Generación de datos de ejemplo coherentes para explorar Bolsillo sin datos previos.
import crypto from 'node:crypto';

export async function loadDemoData(db, { uid, isoDate, norm, advance, convert, addTransactions, save, httpError }) {
  const hasForeignAccount = db.accounts.some((a) =>
    a.type === 'credito' || (a.id !== 'efectivo' && !['bancolombia', 'nequi'].includes(norm(a.name))));
  if (db.transactions.length || db.transfers.length || hasForeignAccount || Object.keys(db.budgets).length
    || db.plans.length || db.recurring.length || db.lists.length) {
    throw httpError(409, 'Los datos de ejemplo solo se cargan cuando no hay datos registrados');
  }
  const today = new Date();
  const day = (offset) => isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset));
  const k = { COP: 1, USD: 1 / 4000, EUR: 1 / 4300, MXN: 1 / 220 }[db.settings.baseCurrency] ?? 1 / 4000;
  const cur = db.settings.baseCurrency;
  const roundAmt = (v) => Math.max(1, Math.round(v * k * 100) / 100);
  const efectivo = db.accounts.find((a) => a.id === 'efectivo') || db.accounts[0];
  let bancolombia = db.accounts.find((a) => norm(a.name) === 'bancolombia');
  if (!bancolombia) {
    bancolombia = { id: uid(), name: 'Bancolombia', type: 'banco', currency: cur, balance: roundAmt(2500000), createdAt: new Date().toISOString() };
    db.accounts.push(bancolombia);
  }
  let nequi = db.accounts.find((a) => norm(a.name) === 'nequi');
  if (!nequi) {
    nequi = { id: uid(), name: 'Nequi', type: 'billetera', currency: cur, balance: roundAmt(450000), createdAt: new Date().toISOString() };
    db.accounts.push(nequi);
  }
  if (efectivo) efectivo.balance = roundAmt(250000);

  const items = [];
  const add = (offset, type, amount, description, category, tags = [], accountId = efectivo?.id) =>
    items.push({ type, amount: roundAmt(amount), description, category, date: day(offset), tags, accountId });
  for (let m = 0; m < 6; m++) {
    const o = m * 30;
    add(o + 10, 'income', 4200000 + (m % 2) * 150000, 'Salario', 'Salario', [], bancolombia.id);
    if (m % 2 === 0) add(o + 4, 'income', 650000, 'Proyecto de diseño', 'Freelance', ['cliente'], bancolombia.id);
    add(o + 9, 'expense', 1300000, 'Arriendo', 'Vivienda', [], bancolombia.id);
    add(o + 8, 'expense', 185000 + m * 6000, 'Servicios públicos', 'Servicios', [], bancolombia.id);
    add(o + 7, 'expense', 420000 - m * 15000, 'Mercado del mes', 'Mercado', [], bancolombia.id);
    add(o + 6, 'expense', 89000, 'Internet', 'Servicios', [], nequi.id);
    add(o + 5, 'expense', 26900, 'Netflix', 'Entretenimiento', ['suscripcion'], nequi.id);
    add(o + 3, 'expense', 95000 + m * 9000, 'Gasolina', 'Transporte', [], nequi.id);
    add(o + 2, 'expense', 64000, 'Cena con amigos', 'Comida', ['salidas'], nequi.id);
    add(o + 1, 'expense', 18500, 'Almuerzo', 'Comida', [], efectivo?.id);
    add(o + 12, 'expense', 140000 - m * 10000, 'Ropa', 'Compras', [], bancolombia.id);
    add(o + 14, 'expense', 52000, 'Farmacia', 'Salud', [], nequi.id);
    add(o + 16, 'expense', 23000, 'Taxi', 'Transporte', [], efectivo?.id);
  }
  await addTransactions(items, 'demo');
  // El historial de ejemplo no debe distorsionar los saldos: quedan en valores realistas
  if (efectivo) efectivo.balance = Math.round((await convert(roundAmt(250000), cur, efectivo.currency)) * 100) / 100;
  bancolombia.balance = Math.round((await convert(roundAmt(2500000), cur, bancolombia.currency)) * 100) / 100;
  nequi.balance = Math.round((await convert(roundAmt(450000), cur, nequi.currency)) * 100) / 100;
  db.budgets = { ...db.budgets, Comida: Math.round(450000 * k), Mercado: Math.round(500000 * k), Transporte: Math.round(250000 * k), Entretenimiento: Math.round(120000 * k) };
  if (!db.recurring.length) {
    const recAnchor = day(5);
    db.recurring.push({
      id: uid(), type: 'expense', amount: roundAmt(26900), currency: cur, description: 'Netflix',
      category: 'Entretenimiento', frequency: 'monthly', nextDate: advance(recAnchor, 'monthly', recAnchor),
      anchorDate: recAnchor, tags: ['suscripcion'], accountId: nequi.id, active: true,
    });
  }
  if (!db.lists.length) {
    db.lists.push({
      id: uid(), code: crypto.randomBytes(5).toString('hex'), name: 'Viaje a la costa', members: ['Yo', 'Ana', 'Luis'], createdAt: new Date().toISOString(),
      expenses: [
        { id: uid(), description: 'Hospedaje', amount: Math.round(900000 * k), paidBy: 'Yo', participants: ['Yo', 'Ana', 'Luis'], date: day(3) },
        { id: uid(), description: 'Gasolina y peajes', amount: Math.round(240000 * k), paidBy: 'Ana', participants: ['Yo', 'Ana', 'Luis'], date: day(3) },
        { id: uid(), description: 'Cena', amount: Math.round(180000 * k), paidBy: 'Luis', participants: ['Yo', 'Luis'], date: day(2) },
      ].map((expense) => ({ ...expense, createdAt: today.toISOString() })),
    });
  }
  save();
}
