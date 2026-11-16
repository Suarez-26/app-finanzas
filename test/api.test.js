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
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_ORIGIN: '', DATA_BACKEND: 'local', DATA_DIR: dataDir, FINANZAS_RESTORE_FILE: restore, TZ: 'America/Bogota' },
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
    async call(path, body, method = body === undefined ? 'GET' : 'POST') {
      const response = await fetch('http://127.0.0.1:' + port + path, { method,
        headers: { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json' },
        body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body),
      });
      assert.ok(response.ok, method + ' ' + path + ' ' + response.status + ': ' + (response.ok ? '' : await response.text()));
      return response.headers.get('content-type').includes('application/json') ? response.json() : response.text();
    },
    async close() { child.kill(); await closed; },
  };
}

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
    const { saved: [tx1] } = await app.call('/api/transactions', { amount: 20000, description: 'Almuerzo', type: 'expense' });
    assert.equal(tx1.accountId, 'efectivo');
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
    assert.equal(state.accounts.find((a) => a.id === 'efectivo').balance, 50000);
    assert.equal(state.accounts.find((a) => a.id === nequi.id).balance, 80000);

    // Editar tx1 para que salga de Nequi por 25000: revierte Efectivo (+20000) y descuenta Nequi (-25000)
    await app.call('/api/transactions/' + tx1.id, { amount: 25000, accountId: nequi.id }, 'PUT');
    state = await app.call('/api/state');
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
    const catsRes = await app.call('/api/categories', { type: 'expense', name: 'Suscripciones IA' });
    assert.ok(catsRes.categories.expense.includes('Suscripciones IA'));
    const delCatRes = await app.call('/api/categories', { type: 'expense', name: 'Suscripciones IA' }, 'DELETE');
    assert.ok(!delCatRes.categories.expense.includes('Suscripciones IA'));
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
