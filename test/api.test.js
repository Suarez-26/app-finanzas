import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

async function launch(dataDir, restore = '') {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_ORIGIN: '', DATA_BACKEND: 'local', AI_PROVIDER: 'local', DATA_DIR: dataDir, FINANZAS_RESTORE_FILE: restore, TZ: 'America/Bogota' },
  });
  const closed = once(child, 'close');
  const ready = new Promise((resolve, reject) => {
    let error = '';
    child.stderr.on('data', (chunk) => { error += chunk; });
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('App de finanzas en')) resolve(); });
    closed.then(() => reject(new Error(error || 'El servidor terminó antes de iniciar')));
  });
  await ready;
  return {
    url: 'http://127.0.0.1:' + port,
    async call(path, body, method = body === undefined ? 'GET' : 'POST') {
      const response = await fetch('http://127.0.0.1:' + port + path, { method,
        headers: { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json', 'X-Finanzas-Request': '1' },
        body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body),
      });
      assert.ok(response.ok, method + ' ' + path + ' ' + response.status + ': ' + (response.ok ? '' : await response.text()));
      return response.headers.get('content-type').includes('application/json') ? response.json() : response.text();
    },
    async close() { child.kill(); await closed; },
  };
}

test('Registrar y Asistente cargan cada compra a su tarjeta y respetan las cuotas y la confirmación', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-compras-'));
  let app;
  try {
    app = await launch(root);
    const createCard = (name) => app.call('/api/credit-cards', { name, limit: 200000, cutDay: 15, payDay: 25 });
    const visa = await createCard('Visa prueba');
    const master = await createCard('Master prueba');
    const state = () => app.call('/api/state');
    const ask = (question) => app.call('/api/ask', { question });
    const before = await state();
    const cashBalance = (s) => s.accounts.find((a) => a.id === s.settings.defaultAccountId).balance;
    const { draft } = await ask('Registra un gasto de 90 mil en zapatos con la tarjeta de crédito Visa prueba a 3 cuotas');
    assert.deepEqual(draft.items.map((r) => [r.description.toLowerCase(), r.amount, r.currency, r.accountId, r.installments]), [
      ['zapatos', 90000, 'COP', visa.id, 3],
    ]);
    assert.equal((await state()).transactions.length, 0);
    const confirmPath = '/api/ask/proposals/' + draft.id + '/confirm';
    await app.call(confirmPath, {});
    await assert.rejects(app.call(confirmPath, {}), /404/);

    const cancelled = await ask('¿Puedes anotar un gasto de 5 mil en café con Visa prueba?');
    await app.call('/api/ask/proposals/' + cancelled.draft.id + '/discard', {});
    assert.equal((await ask('Registra un gasto de 10 mil en pan con mi tarjeta de crédito')).draft, undefined);
    assert.equal((await ask('¿Cuánto gasté con Visa prueba?')).draft, undefined);
    const { items } = await app.call('/api/parse', { text: 'Compré mercado por 30 mil con mi tarjeta Master prueba en 2 cuotas' });
    assert.deepEqual(items.map((r) => [r.accountId, r.amount, r.installments]), [[master.id, 30000, 2]]);
    await app.call('/api/transactions', { items });
    await app.call('/api/transactions', { accountId: master.id, description: 'Pasaje', amount: 8000 });
    const after = await state();
    assert.deepEqual(after.transactions.map((r) => [r.accountId, r.amount, r.installments]), [
      [visa.id, 90000, 3], [master.id, 30000, 2], [master.id, 8000, 1],
    ]);
    assert.equal(after.transactions[0].source, 'chat');
    assert.equal(cashBalance(after), cashBalance(before));
    const cards = await app.call('/api/accounts');
    for (const [id, debt, charges] of [[visa.id, 90000, [30000, 30000, 30000]], [master.id, 38000, [8000, 15000, 15000]]]) {
      const status = cards.find((a) => a.id === id).creditStatus;
      assert.deepEqual([status.debt, status.available], [debt, 200000 - debt]);
      const periods = [...status.history, status.statement, ...status.upcoming].filter(Boolean);
      assert.deepEqual(periods.flatMap((p) => p.purchases.map((r) => r.amount)).sort((a, b) => a - b), charges);
    }
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('la hora del registro proviene del servidor y se conserva al editar y deshacer', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-hora-'));
  let app;
  try {
    app = await launch(root);
    const start = Date.now();
    const date = '2025-01-01';
    const forged = { createdAt: '2000-01-01T00:00:00.000Z' };
    const checkTime = (entry) => assert.ok(Date.parse(entry.createdAt) >= start && Date.parse(entry.createdAt) <= Date.now());
    const { saved: [tx] } = await app.call('/api/transactions', { amount: 2500, date, ...forged });
    checkTime(tx);
    const edited = await app.call('/api/transactions/' + tx.id, { date: '2025-01-02', amount: 4000, ...forged }, 'PUT');
    assert.equal(edited.createdAt, tx.createdAt);
    assert.equal(edited.date, '2025-01-02');
    const card = await app.call('/api/credit-cards', { name: 'Visa', limit: 100000, initialDebt: 5000, cutDay: 10, payDay: 20 });
    const payment = await app.call('/api/transfers', { fromAccountId: '__external__', toAccountId: card.id,
      date, creditAction: 'payment', amount: 1000, ...forged });
    checkTime(payment);
    const beforeUndo = await app.call('/api/state');
    for (const [collection, original] of [['transactions', edited], ['transfers', payment]]) {
      const url = '/api/' + collection + '/' + original.id;
      const { undoToken } = await app.call(url, undefined, 'DELETE');
      await app.call(url + '/restore', { undoToken, ...forged });
      await app.call(url + '/restore', { undoToken });
      const state = await app.call('/api/state');
      assert.deepEqual(state[collection], beforeUndo[collection]);
      assert.equal(state.accounts.find((a) => a.id === card.id).creditStatus.debt, 4000);
      assert.equal(state.accounts.find((a) => a.id === 'efectivo').balance, -4000);
    }
    const list = await app.call('/api/lists', { name: 'Viaje', members: ['Ana', 'Luis'] });
    for (const settlement of [false, true]) {
      const result = await app.call('/api/lists/' + list.code + '/expenses', { amount: 50, paidBy: 'Ana', participants: ['Luis'], date, settlement, ...forged });
      checkTime(result.expenses.at(-1));
    }
    const goal = await app.call('/api/plans', { kind: 'goal', name: 'Ahorro', amount: 100 });
    const result = await app.call('/api/plans/' + goal.id + '/contributions', { amount: 10, ...forged });
    checkTime(result.contributions[0]);
    const plan = await app.call('/api/plans/' + goal.id, { name: 'Nueva meta', amount: 150, contributions: [forged] }, 'PUT');
    assert.deepEqual(plan.contributions, result.contributions);
    await app.close();
    app = undefined;
    const file = join(root, 'db.json');
    const old = JSON.parse(await readFile(file, 'utf8'));
    delete old.transactions[0].createdAt;
    await writeFile(file, JSON.stringify(old));
    app = await launch(root);
    const legacy = await app.call('/api/transactions/' + tx.id, { description: 'Registro antiguo', ...forged }, 'PUT');
    assert.equal(legacy.createdAt, undefined);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('historial por tarjeta, compras diferidas, abonos y devoluciones sobreviven al reinicio', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-cortes-'));
  let app;
  try {
    app = await launch(root);
    const card = await app.call('/api/credit-cards', { name: 'Visa', limit: 500000, cutDay: 15, payDay: 25 });
    const fetchCard = async () => (await app.call('/api/accounts')).find((a) => a.id === card.id);
    const statement = (cutDate, dueDate, total) => app.call('/api/accounts/' + card.id + '/statement', { cutDate, dueDate, total }, 'PUT');
    const { saved: [purchase] } = await app.call('/api/transactions', { amount: 300000, date: '2025-01-15', description: 'Nevera', accountId: card.id, installments: 3 });
    assert.equal((await fetchCard()).creditStatus.available, 200000);
    await statement('2025-02-15', '2025-02-25', 100000);
    await statement('2025-01-15', '2025-01-25', 100000);
    await statement('2025-01-15', '2025-01-25', 100000);
    await app.call('/api/transfers', { creditAction: 'payment', fromAccountId: '__external__', toAccountId: card.id, date: '2025-01-25', amount: 80000 });
    await app.call('/api/transactions/' + purchase.id + '/refunds', { amount: 40000, date: '2025-03-03' });
    await assert.rejects(app.call('/api/transactions/' + purchase.id + '/refunds', { amount: 270000, date: '2025-03-04' }), /400/);
    const csv = await app.call('/api/export.csv');
    assert.equal((await app.call('/api/import/preview', csv)).duplicates, 2);
    await app.call('/api/credit-cards/' + card.id, { limit: 600000, cutDay: 18 }, 'PUT');
    await app.close();
    app = await launch(root);
    const st = (await fetchCard()).creditStatus;
    assert.deepEqual(st.history.map((s) => [s.cutDate, s.total, s.pending]), [
      ['2025-01-15', 100000, 20000], ['2025-02-15', 100000, 100000],
    ]);
    assert.deepEqual(st.statement.purchases.map((r) => r.amount), [100000, -40000]);
    assert.equal(st.statement.pending, 60000);
    assert.equal(st.statement.cutDate, '2025-03-15');
    assert.equal(st.debt, 180000);
    assert.equal(st.available, 420000);
    assert.equal(st.history[0].payments.length, 1);
    assert.equal(st.history[1].postedPayments.length, 1);
    assert.equal(st.history[1].payments.length, 0);
    assert.equal((await app.call('/api/state')).transactions.length, 2);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('CSV, recurrentes, guardado y restauración en un destino vacío', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-test-'));
  const source = join(root, 'source');
  const destination = join(root, 'destination');
  const file = join(root, 'backup.json');
  let app;
  try {
    app = await launch(source);
    const csv = 'fecha,tipo,descripcion,monto,moneda\n2025-01-31,gasto,Taxi,12000,COP\n2025-01-31,gasto,Taxi,12000,COP\n2025-02-31,gasto,Otro,7000,COP';
    assert.deepEqual(await app.call('/api/import/preview', csv), { imported: 0, pending: 2, skipped: 1, duplicates: 0 });
    assert.equal((await app.call('/api/state')).transactions.length, 0);
    const results = await Promise.all([app.call('/api/import', csv), app.call('/api/import', csv)]);
    assert.deepEqual(results.map((r) => r.imported).sort(), [0, 2]);
    assert.equal((await app.call('/api/import', await app.call('/api/export.csv'))).duplicates, 2);
    const monthly = await app.call('/api/recurring', { amount: 1000, description: 'Pago mensual', frequency: 'monthly', nextDate: '2024-01-31' });
    const yearly = await app.call('/api/recurring', { amount: 1000, description: 'Pago anual', frequency: 'yearly', nextDate: '2020-02-29' });
    await app.call('/api/budgets', { Transporte: 250000 }, 'PUT');
    await app.call('/api/lists', { name: 'Paseo', members: ['Ana', 'Luis'] });
    const backup = await app.call('/api/backup.json');
    const dates = (id) => backup.data.transactions.filter((t) => t.recurringId === id).map((t) => t.date);
    assert.deepEqual(dates(monthly.id).slice(0, 4), ['2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30']);
    assert.deepEqual(dates(yearly.id).slice(0, 5), ['2020-02-29', '2021-02-28', '2022-02-28', '2023-02-28', '2024-02-29']);
    assert.equal(backup.data.settings.token, undefined);
    const original = await readFile(join(source, 'db.json'), 'utf8');
    assert.equal(JSON.parse(original).transactions.length, backup.data.transactions.length);
    await writeFile(file, JSON.stringify(backup));
    await app.close();
    app = undefined;
    await assert.rejects(launch(source, file), /solo se permite si el destino está vacío/);
    assert.equal(await readFile(join(source, 'db.json'), 'utf8'), original);
    app = await launch(destination, file);
    const restored = await app.call('/api/state');
    assert.equal(restored.transactions.length, backup.data.transactions.length);
    assert.equal(restored.budgets.Transporte, 250000);
    assert.equal(restored.lists[0].name, 'Paseo');
    assert.notEqual(restored.settings.token, JSON.parse(original).settings.token);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('notificaciones con tarjeta de crédito ocupan cupo, avisan el sobrecupo y la tarjeta sin deuda se elimina', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-credit-ingest-'));
  let app;
  try {
    app = await launch(root);
    const cash = await app.call('/api/accounts', { name: 'Ahorros', type: 'banco', balance: 500000, isDefault: true });
    const card = await app.call('/api/credit-cards', { name: 'Visa', issuer: 'Bancolombia', last4: '1234', limit: 100000, cutDay: 12, payDay: 25 });
    await app.call('/api/credit-cards', { name: 'Master', issuer: 'Davivienda', last4: '9876', limit: 100000, cutDay: 5, payDay: 20 });
    const badDigits = await fetch(app.url + '/api/credit-cards/' + card.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ last4: '12a' }) });
    assert.equal(badDigits.status, 400);
    const { settings: { token } } = await app.call('/api/state');
    const ingest = (text) => fetch(app.url + '/api/ingest', { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'notificacion', text }) });

    const bought = await (await ingest('Compraste $120.000 en RAPPI con tu T.Cred *1234')).json();
    assert.equal(bought.items[0].accountId, card.id);
    assert.match(bought.message, /Aviso: Visa supera el cupo por/);
    let state = await app.call('/api/state');
    const visa = () => state.accounts.find((a) => a.id === card.id);
    assert.deepEqual([visa().creditStatus.debt, visa().creditStatus.overLimit], [120000, 20000]);
    assert.equal(state.accounts.find((a) => a.id === cash.id).balance, 500000);

    const unknown = await ingest('Compraste $5.000 en D1 con tu T.Cred *0000');
    assert.equal(unknown.status, 400);
    assert.match((await unknown.json()).error, /últimos 4 dígitos/);

    const withDebt = await fetch(app.url + '/api/accounts/' + card.id, { method: 'DELETE' });
    assert.equal(withDebt.status, 409);
    assert.equal((await ingest('Bancolombia: Pagaste $120.000 a tu T.Cred *1234')).status, 200);
    state = await app.call('/api/state');
    assert.equal(visa().balance, 0);
    assert.equal(state.accounts.find((a) => a.id === cash.id).balance, 380000);

    await app.call('/api/accounts/' + card.id, undefined, 'DELETE');
    state = await app.call('/api/state');
    assert.equal(visa(), undefined);
    assert.deepEqual([state.transactions[0].accountId, state.transfers.length], [null, 1]);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('configurar como crédito una cuenta vacía conserva su identificador y protege cuentas con historial', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-credit-convert-'));
  let app;
  try {
    app = await launch(root);
    const empty = await app.call('/api/accounts', { name: 'Mastercard', type: 'banco', balance: 0 });
    const config = { issuer: 'Bancolombia', limit: 1300000, initialDebt: 50000, cutDay: 30, payDay: 17 };
    const card = await app.call('/api/credit-cards/' + empty.id, config, 'PUT');
    assert.deepEqual([card.id, card.type, card.creditStatus.debt, card.creditStatus.available], [empty.id, 'credito', 50000, 1250000]);
    assert.equal((await app.call('/api/accounts')).filter((item) => item.name === 'Mastercard').length, 1);

    const used = await app.call('/api/accounts', { name: 'Cuenta con historial', type: 'banco', balance: 10000 });
    await app.call('/api/transactions', { amount: 10000, description: 'Taxi', accountId: used.id });
    const refused = await fetch(app.url + '/api/credit-cards/' + used.id, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config),
    });
    assert.equal(refused.status, 409);
    const state = await app.call('/api/state');
    assert.equal(state.accounts.find((account) => account.id === used.id).type, 'banco');
    assert.equal(state.transactions[0].accountId, used.id);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('compras, abonos y extracto de crédito conservan cupo, efectivo y recordatorios', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-credit-'));
  let app;
  try {
    app = await launch(root);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const shift = (days) => new Date(Date.parse(today + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
    const cash = await app.call('/api/accounts', { name: 'Ahorros', type: 'banco', balance: 500000, isDefault: true });
    const card = await app.call('/api/credit-cards', {
      name: 'Visa personal', issuer: 'Bancolombia', limit: 2000000,
      initialDebt: 120000, cutDay: 12, payDay: 25, remindDays: 3, isDefault: true,
    });
    assert.equal(card.creditStatus.available, 1880000);
    assert.equal((await app.call('/api/state')).settings.defaultAccountId, cash.id);
    const demo = await fetch(app.url + '/api/demo', { method: 'POST' });
    assert.equal(demo.status, 409);
    await app.call('/api/accounts/' + card.id + '/statement', {
      cutDate: shift(-5), dueDate: shift(2), total: 120000, minimum: 25000, externalPaid: 0,
    }, 'PUT');
    const { items: purchase } = await app.call('/api/parse', { text: 'pagué 80 mil en Éxito con la tarjeta de crédito Bancolombia' });
    assert.deepEqual(purchase.map((t) => [t.type, t.amount, t.accountId]), [['expense', 80000, card.id]]);
    await app.call('/api/transactions', { items: purchase });
    const { items: abono } = await app.call('/api/parse', { text: 'aboné 30 mil a la tarjeta de crédito Bancolombia desde Ahorros' });
    assert.deepEqual(abono.map((t) => [t.type, t.creditAction, t.fromAccountId, t.toAccountId]), [['transfer', 'payment', cash.id, card.id]]);
    const { items: withoutSource } = await app.call('/api/parse', { text: 'pagué 30 mil a Visa personal' });
    assert.deepEqual(withoutSource.map((t) => [t.creditAction, t.fromAccountId, t.toAccountId]), [['payment', '', card.id]]);
    const { saved: [payment] } = await app.call('/api/transactions', { items: abono });
    assert.equal(payment.kind, 'creditPayment');
    let state = await app.call('/api/state');
    let status = state.accounts.find((a) => a.id === card.id).creditStatus;
    assert.deepEqual([status.debt, status.available, status.statement.pending, status.statement.minimumPending, status.reminder.pending],
      [170000, 1830000, 90000, 0, 90000]);
    assert.equal(state.accounts.find((a) => a.id === cash.id).balance, 470000);
    assert.equal(state.transactions.length, 1);

    await app.call('/api/transfers', { fromAccountId: cash.id, toAccountId: card.id, amount: 90000 });
    state = await app.call('/api/state');
    assert.equal(state.accounts.find((a) => a.id === card.id).creditStatus.reminder, null);
    await app.call('/api/transfers/' + payment.id, undefined, 'DELETE');
    status = (await app.call('/api/state')).accounts.find((a) => a.id === card.id).creditStatus;
    assert.equal(status.reminder.pending, 30000);

    await app.call('/api/accounts', { name: 'Mastercard', issuer: 'Bancolombia', type: 'credito', limit: 500000, cutDay: 12, payDay: 25 });
    const { items: ambiguous } = await app.call('/api/parse', { text: 'compré 25 mil con la tarjeta de crédito Bancolombia' });
    assert.equal(ambiguous[0].accountId, '');
    const refused = await fetch(app.url + '/api/transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: ambiguous }) });
    assert.equal(refused.status, 400);
    await app.close();
    app = undefined;
    app = await launch(root);
    state = await app.call('/api/state');
    assert.equal(state.accounts.find((a) => a.id === card.id).creditStatus.statement.pending, 30000);
    assert.equal(state.transactions.length, 1);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('abonos externos con fecha, reintento y conciliación de un extracto antiguo', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-abono-externo-'));
  let app;
  try {
    app = await launch(root);
    const card = await app.call('/api/credit-cards', { name: 'Visa', limit: 500000, initialDebt: 100000, cutDay: 1, payDay: 15 });
    const path = '/api/accounts/' + card.id + '/statement';
    const statement = { cutDate: '2025-01-01', dueDate: '2025-01-15', total: 100000, minimum: 20000 };
    await app.call(path, statement, 'PUT');
    await app.close();
    app = undefined;
    const file = join(root, 'db.json');
    const old = JSON.parse(await readFile(file, 'utf8'));
    old.accounts.find((a) => a.id === card.id).credit.statement.externalPaid = 5000;
    await writeFile(file, JSON.stringify(old));
    app = await launch(root);
    const balances = async () => {
      const state = await app.call('/api/state');
      const status = state.accounts.find((a) => a.id === card.id).creditStatus;
      assert.equal(state.accounts.find((a) => a.id === 'efectivo').balance, 0);
      assert.equal(state.transactions.length, 0);
      return [status.debt, status.available, status.statement.pending, status.statement.minimumStatus, state.transfers.length];
    };
    const external = { creditAction: 'payment', fromAccountId: '__external__', toAccountId: card.id,
      amount: 15000, date: '2025-01-15', requestId: 'a'.repeat(32) };
    const [first, retry] = await Promise.all([app.call('/api/transfers', external), app.call('/api/transfers', external)]);
    assert.equal(first.id, retry.id);
    assert.deepEqual(await balances(), [85000, 415000, 80000, 'unknown', 1]);
    const historical = { ...external, requestId: 'b'.repeat(32), amount: 5000, includedInInitialDebt: true, legacyCutDate: statement.cutDate };
    const dated = await app.call('/api/transfers', historical);
    await app.call(path, statement, 'PUT');
    assert.deepEqual(await balances(), [85000, 415000, 80000, 'onTime', 2]);
    await app.call('/api/transfers/' + dated.id, undefined, 'DELETE');
    assert.deepEqual(await balances(), [85000, 415000, 80000, 'unknown', 1]);
    const later = await app.call('/api/transfers', { ...historical, includedInInitialDebt: false, date: '2025-01-16' });
    assert.deepEqual(await balances(), [80000, 420000, 80000, 'late', 2]);
    await app.close();
    app = await launch(root);
    assert.deepEqual(await balances(), [80000, 420000, 80000, 'late', 2]);
    await app.call('/api/transfers/' + first.id, undefined, 'DELETE');
    assert.deepEqual(await balances(), [95000, 405000, 95000, 'overdue', 1]);
    await app.call(path, { ...statement, cutDate: '2025-02-01', dueDate: '2025-02-15' }, 'PUT');
    await app.call('/api/transfers/' + later.id, undefined, 'DELETE');
    assert.deepEqual(await balances(), [100000, 400000, 100000, 'overdue', 0]);
    await assert.rejects(app.call('/api/transfers', { ...external, date: '2099-01-01' }), /400/);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('los planes conservan límites previos y registran aportes sin mover saldos', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-plans-'));
  let app;
  try {
    app = await launch(root);
    await app.call('/api/budgets', { Transporte: 300000, Mercado: 400000 }, 'PUT');
    const limit = await app.call('/api/plans', {
      kind: 'limit', legacyCategory: 'Transporte', category: 'Transporte', amount: 300000,
      period: 'fortnight', start: '2026-02-20', repeat: true,
    });
    assert.deepEqual([limit.start, limit.end, limit.repeat], ['2026-02-16', '2026-02-28', true]);
    const goal = await app.call('/api/plans', { kind: 'goal', name: 'Viaje', amount: 100000 });
    await app.call(`/api/plans/${goal.id}/contributions`, { amount: 45000 });
    await app.call(`/api/plans/${goal.id}/contributions`, { amount: 55000 });
    const edited = await app.call('/api/plans/' + goal.id, { name: 'Viaje en familia', amount: 100000 }, 'PUT');
    assert.deepEqual(edited.contributions.map((entry) => entry.amount), [45000, 55000]);
    await app.close();
    app = await launch(root);
    const state = await app.call('/api/state');
    assert.deepEqual(state.budgets, { Mercado: 400000 });
    assert.equal(state.transactions.length, 0);
    assert.equal(state.accounts[0].balance, 0);
    assert.equal(state.plans.find((plan) => plan.id === goal.id).contributions.length, 2);
    await app.call('/api/plans/' + limit.id, undefined, 'DELETE');
    assert.deepEqual((await app.call('/api/state')).plans.map((plan) => plan.id), [goal.id]);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('cuentas bancarias, cuenta por defecto Efectivo y transferencias', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-accounts-'));
  let app;
  try {
    app = await launch(root);
    let state = await app.call('/api/state');
    assert.equal(state.settings.defaultAccountId, 'efectivo');
    assert.equal(state.accounts.length, 1);
    assert.equal(state.accounts[0].name, 'Efectivo');
    assert.equal(state.accounts[0].balance, 0);

    // Gasto sin cuenta explícita descuenta de Efectivo
    const { saved: [tx1] } = await app.call('/api/transactions', { amount: 20000, description: 'Almuerzo', note: '  Con amigos  ', type: 'expense' });
    assert.equal(tx1.accountId, 'efectivo');
    assert.equal(tx1.note, 'Con amigos');
    state = await app.call('/api/state');
    assert.equal(state.accounts[0].balance, -20000);

    // Ingreso suma al saldo actual de Efectivo
    const { saved: [tx2] } = await app.call('/api/transactions', { amount: 100000, description: 'Venta', type: 'income' });
    state = await app.call('/api/state');
    assert.equal(state.accounts[0].balance, 80000);

    // Crear cuenta Nequi y transferir desde Efectivo
    const nequi = await app.call('/api/accounts', { name: 'Nequi', type: 'billetera', currency: 'COP', balance: 50000 });
    const tr = await app.call('/api/transfers', { fromAccountId: 'efectivo', toAccountId: nequi.id, amount: 30000 });
    state = await app.call('/api/state');
    assert.equal(state.transfers[0].amountBase, 30000);
    assert.equal(state.accounts.find((a) => a.id === 'efectivo').balance, 50000);
    assert.equal(state.accounts.find((a) => a.id === nequi.id).balance, 80000);

    // Editar tx1 para que salga de Nequi por 25000: revierte Efectivo (+20000) y descuenta Nequi (-25000)
    await app.call('/api/transactions/' + tx1.id, { amount: 25000, accountId: nequi.id }, 'PUT');
    state = await app.call('/api/state');
    assert.equal(state.transactions.find((t) => t.id === tx1.id).note, 'Con amigos');
    assert.equal(state.accounts.find((a) => a.id === 'efectivo').balance, 70000);
    assert.equal(state.accounts.find((a) => a.id === nequi.id).balance, 55000);

    // Eliminar tx2 y revertir transferencia
    await app.call('/api/transactions/' + tx2.id, undefined, 'DELETE');
    await app.call('/api/transfers/' + tr.id, undefined, 'DELETE');
    state = await app.call('/api/state');
    assert.equal(state.accounts.find((a) => a.id === 'efectivo').balance, 0);
    assert.equal(state.accounts.find((a) => a.id === nequi.id).balance, 25000);

    // El parser detecta Nequi automáticamente
    const parsed = await app.call('/api/parse', { text: 'café 8 mil con Nequi' });
    assert.equal(parsed.items[0].accountId, nequi.id);

    // El parser detecta transferencias desde Registrar
    const parsedTr = await app.call('/api/parse', { text: 'transferí 15 mil de Efectivo a Nequi' });
    assert.equal(parsedTr.items[0].type, 'transfer');
    assert.equal(parsedTr.items[0].fromAccountId, 'efectivo');
    assert.equal(parsedTr.items[0].toAccountId, nequi.id);

    // Categorías personalizadas desde Ajustes
    const appearance = { type: 'expense', name: 'Suscripciones IA', icon: 'Recibo', color: '#7c3aed' };
    const catsRes = await app.call('/api/categories', appearance);
    assert.ok(catsRes.categories.expense.includes('Suscripciones IA'));
    assert.deepEqual((await app.call('/api/state')).settings.categoryAppearance, [appearance]);
    const delCatRes = await app.call('/api/categories', { type: 'expense', name: 'Suscripciones IA' }, 'DELETE');
    assert.ok(!delCatRes.categories.expense.includes('Suscripciones IA'));
    assert.deepEqual((await app.call('/api/state')).settings.categoryAppearance, []);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('transferencias por texto, movimientos sin cuenta, categorías y borrado de datos', { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-saldos-'));
  let app;
  try {
    app = await launch(root);
    const state = () => app.call('/api/state');
    const balances = async () => Object.fromEntries((await state()).accounts.map((a) => [a.name, a.balance]));
    const nequi = await app.call('/api/accounts', { name: 'Nequi', type: 'billetera', balance: 500000 });
    const banco = await app.call('/api/accounts', { name: 'Bancolombia', type: 'banco', balance: 1000000 });

    // Lo que devuelve /api/parse se puede guardar tal cual (widget): la transferencia no se vuelve gasto
    const parsed = await app.call('/api/parse', { text: 'pasé 100 mil de bancolombia a nequi y almuerzo 20 mil con nequi' });
    assert.deepEqual(parsed.items.map((i) => i.type), ['transfer', 'expense']);
    const { saved } = await app.call('/api/transactions', { items: parsed.items });
    assert.equal(saved.length, 2);
    let s = await state();
    assert.equal(s.transfers.length, 1);
    assert.equal(s.transactions.length, 1);
    assert.deepEqual(await balances(), { Efectivo: 0, Nequi: 580000, Bancolombia: 900000 });

    // Un pago a una persona es un gasto, no un bolsillo nuevo
    for (const text of ['le transferí 50 mil a Juan', 'saqué 20 mil para el almuerzo']) {
      const { items } = await app.call('/api/parse', { text });
      assert.deepEqual(items.map((i) => [i.type, i.toAccountName]), [['expense', undefined]], text);
    }
    // Un bolsillo nombrado sí propone crear la cuenta, y se crea al guardar
    const bolsillo = await app.call('/api/parse', { text: 'pasé 30 mil al bolsillo viaje desde nequi' });
    assert.deepEqual(bolsillo.items.map((i) => [i.type, i.toAccountId, i.fromAccountId]), [['transfer', '__new__', nequi.id]]);
    await app.call('/api/transactions', { items: bolsillo.items });
    assert.equal((await balances())['Bolsillo viaje'], 30000);

    // Si un elemento falla no se guarda nada del envío
    const failed = await fetch(app.url + '/api/transactions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ amount: 5000, description: 'Pan' }, { type: 'transfer', amount: 1000, fromAccountId: nequi.id, toAccountId: 'no-existe' }] }),
    });
    assert.equal(failed.status, 400);
    assert.equal((await state()).transactions.length, 1);

    // «Sin cuenta» se respeta, y editar un movimiento sin cuenta o de una cuenta eliminada no toca otros saldos
    const { saved: [suelto] } = await app.call('/api/transactions', { amount: 7000, description: 'Propina', accountId: '' });
    assert.equal(suelto.accountId, null);
    const { saved: [cena] } = await app.call('/api/transactions', { amount: 40000, description: 'Cena', accountId: banco.id });
    await app.call('/api/accounts/' + banco.id, undefined, 'DELETE');
    const before = await balances();
    await app.call('/api/transactions/' + suelto.id, { description: 'Propina editada' }, 'PUT');
    const edited = await app.call('/api/transactions/' + cena.id, { description: 'Cena editada' }, 'PUT');
    assert.equal(edited.accountId, null);
    assert.deepEqual(await balances(), before);

    // El CSV lleva la cuenta y al importarlo ajusta el saldo
    assert.match((await app.call('/api/export.csv')).split('\n')[0], /origen,cuenta/);
    await app.call('/api/import', 'fecha,descripcion,monto,cuenta\n2026-01-05,Recarga,15000,Nequi\n2026-01-06,Suelto,9000,');
    s = await state();
    assert.equal(s.transactions.find((t) => t.description === 'Recarga').accountId, nequi.id);
    assert.equal(s.transactions.find((t) => t.description === 'Suelto').accountId, null);
    assert.equal(s.accounts.find((a) => a.id === nequi.id).balance, before.Nequi - 15000);

    // Borrar una categoría personalizada mueve sus movimientos y quita su presupuesto
    await app.call('/api/categories', { type: 'expense', name: 'Gimnasio' });
    const { saved: [gym] } = await app.call('/api/transactions', { amount: 90000, description: 'Mensualidad', category: 'Gimnasio' });
    await app.call('/api/budgets', { Gimnasio: 100000 }, 'PUT');
    await app.call('/api/categories', { type: 'expense', name: 'Gimnasio' }, 'DELETE');
    s = await state();
    assert.equal(s.transactions.find((t) => t.id === gym.id).category, 'Otros');
    assert.deepEqual(s.budgets, {});

    // Borrar todos los datos deja Efectivo como predeterminada
    await app.call('/api/settings', { defaultAccountId: nequi.id }, 'PUT');
    await app.call('/api/reset', {});
    s = await state();
    assert.deepEqual([s.settings.defaultAccountId, s.accounts.map((a) => a.id), s.transfers.length], ['efectivo', ['efectivo'], 0]);

    // Los datos de ejemplo dejan saldos coherentes
    await app.call('/api/demo', {});
    assert.deepEqual(await balances(), { Efectivo: 250000, Bancolombia: 2500000, Nequi: 450000 });
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
