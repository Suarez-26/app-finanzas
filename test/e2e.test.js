import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { balances, settlements } from '../public/lists-math.js';

async function launch(dataDir, restore = '', extraEnv = {}) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      APP_ORIGIN: '',
      DATA_BACKEND: 'local',
      AI_PROVIDER: 'local',
      DATA_DIR: dataDir,
      FINANZAS_RESTORE_FILE: restore,
      TZ: 'America/Bogota',
      ...extraEnv,
    },
  });
  const closed = once(child, 'close');
  const ready = new Promise((resolve, reject) => {
    let error = '';
    child.stderr.on('data', (chunk) => { error += chunk; });
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('App de finanzas en')) resolve(); });
    closed.then(() => reject(new Error(error || 'El servidor terminó antes de iniciar')));
  });
  await ready;
  const url = 'http://127.0.0.1:' + port;
  return {
    url,
    async raw(path, { method = 'GET', body, headers = {} } = {}) {
      return fetch(url + path, {
        method,
        headers: {
          ...(body !== undefined && typeof body !== 'string' ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
      });
    },
    async call(path, body, method = body === undefined ? 'GET' : 'POST') {
      const response = await fetch(url + path, {
        method,
        headers: { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json', 'X-Finanzas-Request': '1' },
        body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body),
      });
      assert.ok(response.ok, method + ' ' + path + ' ' + response.status + ': ' + (response.ok ? '' : await response.text()));
      return response.headers.get('content-type').includes('application/json') ? response.json() : response.text();
    },
    async close() { child.kill(); await closed; },
  };
}

test('E2E escenarios 1-8: flujo contable completo, crédito, multimoneda, planes, listas, chatDrafts, demo y CSV', { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-e2e-main-'));
  let app;
  try {
    app = await launch(root);

    // 1. Arranque, storage.stats, cuentas CRUD y isDefault: false (200 / 409)
    let state = await app.call('/api/state');
    assert.equal(state.settings.defaultAccountId, 'efectivo');
    assert.equal(state.storage.backend, 'local');
    assert.equal(state.storage.limitBytes, null);
    assert.ok(state.storage.bytes > 0);
    const nequi = await app.call('/api/accounts', { name: 'Nequi', type: 'billetera', balance: 200000 });
    await app.call('/api/accounts/' + nequi.id, { name: 'Nequi Principal', balance: 250000 }, 'PUT');
    await app.call('/api/accounts/efectivo', { isDefault: false }, 'PUT');
    assert.equal((await app.call('/api/state')).settings.defaultAccountId, nequi.id);
    await app.call('/api/accounts/efectivo', undefined, 'DELETE');
    const soleRes = await app.raw('/api/accounts/' + nequi.id, {
      method: 'PUT', body: { isDefault: false }, headers: { 'X-Finanzas-Request': '1' },
    });
    assert.equal(soleRes.status, 409);

    // 2. Captura /api/parse -> /api/transactions (gasto, ingreso, bolsillo __new__, y destino=predeterminada sin autotransferencia)
    const parsed = await app.call('/api/parse', { text: 'almuerzo 20 mil y me pagaron 100 mil de salario' });
    assert.deepEqual(parsed.items.map((i) => i.type), ['expense', 'income']);
    await app.call('/api/transactions', { items: parsed.items });
    const parsedBolsillo = await app.call('/api/parse', { text: 'pasé 30 mil al bolsillo viaje' });
    assert.equal(parsedBolsillo.items[0].toAccountId, '__new__');
    await app.call('/api/transactions', { items: parsedBolsillo.items });
    const toDefault = await app.call('/api/parse', { text: 'transferí 50 mil a Nequi Principal' });
    assert.equal(toDefault.items[0].toAccountId, nequi.id);
    assert.equal(toDefault.items[0].fromAccountId, '');
    state = await app.call('/api/state');
    assert.equal(state.accounts.find((a) => a.name === 'Bolsillo viaje').balance, 30000);
    assert.equal(state.accounts.find((a) => a.id === nequi.id).balance, 300000);

    // 3. Tarjeta de crédito: cuotas, extracto, sobrecupo, abonos interno/externo, devolución y bloqueos 409
    const card = await app.call('/api/credit-cards', { name: 'Visa', limit: 100000, cutDay: 10, payDay: 20 });
    const { saved: [purchase] } = await app.call('/api/transactions', {
      amount: 120000, description: 'Televisor', accountId: card.id, installments: 3, date: '2025-01-05',
    });
    state = await app.call('/api/state');
    assert.equal(state.accounts.find((a) => a.id === card.id).creditStatus.overLimit, 20000);
    await app.call('/api/accounts/' + card.id + '/statement', { cutDate: '2025-01-10', dueDate: '2025-01-20', total: 40000, minimum: 10000 }, 'PUT');
    await app.call('/api/transfers', { fromAccountId: nequi.id, toAccountId: card.id, amount: 40000, date: '2025-01-15' });
    await app.call('/api/transfers', { fromAccountId: '__external__', toAccountId: card.id, creditAction: 'payment', amount: 60000, date: '2025-01-18' });
    assert.equal((await app.raw('/api/accounts/' + card.id, { method: 'DELETE', headers: { 'X-Finanzas-Request': '1' } })).status, 409);
    await app.call(`/api/transactions/${purchase.id}/refunds`, { amount: 50000, date: '2025-01-20' }); // saldo a favor +30000
    const surplusDel = await app.raw('/api/accounts/' + card.id, { method: 'DELETE', headers: { 'X-Finanzas-Request': '1' } });
    assert.equal(surplusDel.status, 409);
    assert.match((await surplusDel.json()).error, /saldo a favor/i);

    // 4. Multimoneda: GET /api/convert válido/inválidos y baseCurrency reescalando budgets
    const convOk = await app.call('/api/convert?amount=10&from=USD&to=COP');
    assert.ok(convOk.result > 0);
    for (const bad of ['amount=0&from=USD', 'amount=-5&from=USD', 'amount=1e307&from=USD', 'amount=abc&from=USD', 'from=USD']) {
      assert.equal((await app.raw('/api/convert?' + bad)).status, 400, bad);
    }
    for (const badCur of ['amount=10&from=XYZ', 'amount=10&from=USD&to=ZZZ', 'amount=10']) {
      const r = await app.raw('/api/convert?' + badCur);
      assert.equal(r.status, 400, badCur);
      assert.equal((await r.json()).error, 'Moneda no soportada');
    }
    await app.call('/api/budgets', { Comida: 400000 }, 'PUT');
    await app.call('/api/settings', { baseCurrency: 'USD' }, 'PUT');
    assert.ok((await app.call('/api/state')).budgets.Comida < 1000);
    await app.call('/api/settings', { baseCurrency: 'COP' }, 'PUT');

    // 5. Planes (límites y metas sin mover saldos) y recurrentes (accountId: null)
    const beforePlanBalances = (await app.call('/api/state')).accounts.map((a) => [a.id, a.balance]);
    await app.call('/api/plans', { kind: 'limit', category: 'Comida', amount: 300000, period: 'month', start: '2026-11-01', repeat: true });
    const goal = await app.call('/api/plans', { kind: 'goal', name: 'Viaje', amount: 500000 });
    await app.call(`/api/plans/${goal.id}/contributions`, { amount: 100000 });
    assert.deepEqual((await app.call('/api/state')).accounts.map((a) => [a.id, a.balance]), beforePlanBalances);
    const rec = await app.call('/api/recurring', { amount: 25000, description: 'Seguro', frequency: 'monthly', accountId: null });
    assert.equal(rec.accountId, null);

    // 6. Listas compartidas: miembros, participants inválido/dedup, liquidación redondeada y borrado
    const list = await app.call('/api/lists', { name: 'Paseo', members: ['Ana', 'Luis'] });
    await app.call(`/api/lists/${list.code}/members`, { name: 'Carlos' });
    assert.equal((await app.raw(`/api/lists/${list.code}/expenses`, {
      method: 'POST', body: { amount: 10000, paidBy: 'Ana', participants: 'Luis' }, headers: { 'X-Finanzas-Request': '1' },
    })).status, 400);
    const updatedList = await app.call(`/api/lists/${list.code}/expenses`, {
      amount: 30000, paidBy: 'Ana', participants: ['Ana', 'Ana', 'Luis', 'Carlos'],
    });
    const settled = settlements(balances(updatedList), 'COP');
    assert.equal(settled.reduce((s, x) => s + x.amount, 0), 20000);
    await app.call(`/api/lists/${list.code}`, undefined, 'DELETE');

    // 7. Asistente + chatDrafts (confirm/discard/404/reset) + POST /api/demo
    const p1 = await app.call('/api/ask', { question: 'Registra un gasto de 30 mil en zapatos con la tarjeta de crédito Visa' });
    await app.call(`/api/ask/proposals/${p1.draft.id}/confirm`, {});
    assert.equal((await app.raw(`/api/ask/proposals/${p1.draft.id}/confirm`, {
      method: 'POST', body: {}, headers: { 'X-Finanzas-Request': '1' },
    })).status, 404);
    const p2 = await app.call('/api/ask', { question: 'Registra un gasto de 15 mil en camisa con la tarjeta de crédito Visa' });
    await app.call(`/api/ask/proposals/${p2.draft.id}/discard`, {});
    assert.equal((await app.raw(`/api/ask/proposals/${p2.draft.id}/confirm`, {
      method: 'POST', body: {}, headers: { 'X-Finanzas-Request': '1' },
    })).status, 404);
    const p3 = await app.call('/api/ask', { question: 'Registra un gasto de 12 mil en gorra con la tarjeta de crédito Visa' });
    await app.call('/api/reset', {});
    assert.equal((await app.raw(`/api/ask/proposals/${p3.draft.id}/confirm`, {
      method: 'POST', body: {}, headers: { 'X-Finanzas-Request': '1' },
    })).status, 404);
    await app.call('/api/demo', {});
    assert.ok((await app.call('/api/state')).transactions.length > 0);

    // 8. CSV (=CMD, \r, $ -45.900, preview + import) y backup.json sin token
    await app.call('/api/transactions', { amount: 9000, description: '=CMD', date: '2025-05-01' });
    const csv = await app.call('/api/export.csv');
    assert.match(csv, /'=CMD/);
    const customCsv = 'fecha,descripcion,monto,moneda\n2025-05-02,"Linea1\rLinea2","$ -45.900",COP';
    const prev = await app.call('/api/import/preview', customCsv);
    assert.equal(prev.pending, 1);
    const imp = await app.call('/api/import', customCsv);
    assert.equal(imp.imported, 1);
    const backup = await app.call('/api/backup.json');
    assert.equal(backup.data.settings.token, undefined);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('E2E escenario 9: seguridad HTTP, proxy IP, /api/ingest y flood sin firma no bloquea WhatsApp firmado', { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-e2e-sec-'));
  let app;
  const secret = 'e2e-wa-secret';
  const phoneId = '987654321';
  const verifyToken = 'e2e-verify';
  const sign = (body) => 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
  try {
    app = await launch(root, '', {
      TRUST_PROXY: '1',
      WHATSAPP_APP_SECRET: secret,
      WHATSAPP_ALLOWED_NUMBERS: '573001112233',
      WHATSAPP_PHONE_ID: phoneId,
      WHATSAPP_VERIFY_TOKEN: verifyToken,
    });

    const home = await app.raw('/');
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal((await app.raw('/api/state', { headers: { Origin: 'https://malo.test' } })).status, 403);
    assert.equal((await app.raw('/api/state', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await app.raw('/api/transactions', { method: 'POST', body: { amount: 1000 } })).status, 403);

    const { token } = await app.call('/api/settings/token');
    assert.equal((await app.call('/api/state')).settings.token, undefined);
    const ing = await app.raw('/api/ingest', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: { text: 'pasé 25 mil al bolsillo ahorro' },
    });
    assert.equal(ing.status, 200);
    assert.ok((await app.call('/api/state')).accounts.some((a) => a.name === 'Bolsillo ahorro'));

    // Flood de 61 peticiones sin firma válida desde proxy IP 203.0.113.50 -> 429 en la #61
    for (let i = 0; i < 60; i++) {
      const r = await app.raw('/webhook/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.1, 203.0.113.50', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
        body: '{}',
      });
      assert.equal(r.status, 401);
    }
    const flooded = await app.raw('/webhook/whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '8.8.8.8, 203.0.113.50', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
      body: '{}',
    });
    assert.equal(flooded.status, 429);

    // Petición autenticada válida con la misma IP de proxy sigue pasando y guardando el movimiento
    const validRaw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{
        changes: [{
          value: {
            metadata: { phone_number_id: phoneId },
            messages: [{ id: 'wamid-e2e-ok', from: '573001112233', type: 'text', text: { body: 'almuerzo 18 mil' } }],
          },
        }],
      }],
    });
    const validWa = await app.raw('/webhook/whatsapp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.50', 'x-hub-signature-256': sign(validRaw) },
      body: validRaw,
    });
    assert.equal(validWa.status, 200);
    assert.ok((await app.call('/api/state')).transactions.some((t) => t.whatsappId === 'wamid-e2e-ok'));

    // Rate limit por última IP en X-Forwarded-For para /api/ask (spoof en el primer elemento no evade límite)
    for (let i = 0; i < 20; i++) {
      const r = await app.raw('/api/ask', {
        method: 'POST',
        headers: { 'X-Finanzas-Request': '1', 'x-forwarded-for': `10.0.0.${i}, 203.0.113.99` },
        body: { question: 'hola' },
      });
      assert.equal(r.status, 200);
    }
    const limitedAsk = await app.raw('/api/ask', {
      method: 'POST',
      headers: { 'X-Finanzas-Request': '1', 'x-forwarded-for': '192.0.2.1, 203.0.113.99' },
      body: { question: 'hola' },
    });
    assert.equal(limitedAsk.status, 429);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('E2E escenario 10: persistencia tras reinicio y restauración en destino vacío con FINANZAS_RESTORE_FILE', { timeout: 25000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-e2e-restore-'));
  const dirA = join(root, 'a');
  const dirB = join(root, 'b');
  const backupFile = join(root, 'backup.json');
  let app;
  try {
    app = await launch(dirA);
    await app.call('/api/transactions', { amount: 42000, description: 'Cena E2E', date: '2026-01-10' });
    await app.call('/api/budgets', { Comida: 350000 }, 'PUT');
    const backup = await app.call('/api/backup.json');
    await writeFile(backupFile, JSON.stringify(backup));
    await app.close();
    app = null;

    await assert.rejects(launch(dirA, backupFile), /solo se permite si el destino está vacío/);
    app = await launch(dirB, backupFile);
    let restored = await app.call('/api/state');
    assert.equal(restored.transactions[0].description, 'Cena E2E');
    assert.equal(restored.budgets.Comida, 350000);
    await app.close();
    app = null;

    // Reinicio real sin FINANZAS_RESTORE_FILE conserva todo
    app = await launch(dirB);
    restored = await app.call('/api/state');
    assert.equal(restored.transactions.length, 1);
    assert.equal(restored.budgets.Comida, 350000);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('E2E C1: accountView usa db.rates en /api/state y /api/accounts en lugar de FALLBACK_RATES', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-e2e-rates-'));
  const dataDir = join(root, 'db');
  const restoreFile = join(root, 'restore.json');
  let app;
  try {
    await writeFile(restoreFile, JSON.stringify({
      settings: {
        baseCurrency: 'COP',
        theme: 'auto',
        token: 'tok-c1',
        widgets: ['resumen', 'cuentas'],
        defaultAccountId: 'efectivo',
        customCategories: { expense: [], income: [] },
      },
      accounts: [
        { id: 'efectivo', name: 'Efectivo', type: 'efectivo', currency: 'COP', balance: 0 },
        { id: 'usd1', name: 'Dólares', type: 'banco', currency: 'USD', balance: 2 },
      ],
      transfers: [
        { id: 'tr1', fromAccountId: 'usd1', toAccountId: 'efectivo', fromCurrency: 'USD', toCurrency: 'EUR', amount: 1, toAmount: 0.9, date: '2026-11-10' },
      ],
      transactions: [],
      budgets: {},
      plans: [],
      recurring: [],
      lists: [],
      rates: { live: true, fetchedAt: Date.now(), rates: { USD: 1, COP: 4500, EUR: 0.9 } },
    }));

    app = await launch(dataDir, restoreFile);
    const state = await app.call('/api/state');
    const accounts = await app.call('/api/accounts');

    const stateUsd = state.accounts.find((a) => a.id === 'usd1');
    const listUsd = accounts.find((a) => a.id === 'usd1');
    assert.equal(stateUsd.balanceBase, 9000);
    assert.equal(listUsd.balanceBase, 9000);
    assert.equal(state.transfers[0].amountBase, 4500);
    assert.equal(stateUsd.balanceBase / 2, state.transfers[0].amountBase);
  } finally {
    if (app) await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
