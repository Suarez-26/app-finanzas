import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { panorama, runQueryTool } from '../lib/assistant-tools.js';
import { stageOperations } from '../lib/assistant-ops.js';
import { askAI } from '../lib/ai.js';

const TODAY = '2026-11-21';
const categories = { expense: ['Comida', 'Transporte', 'Mercado', 'Finanzas', 'Otros'], income: ['Salario', 'Otros ingresos'] };
const tx = (id, date, amount, category, extra = {}) => ({ id, date, type: 'expense', amount, currency: 'COP', amountBase: amount,
  amountAccount: amount, category, description: extra.description || category, tags: [], accountId: 'banco', ...extra });

function sampleDb() {
  return {
    settings: { baseCurrency: 'COP', defaultAccountId: 'banco' },
    accounts: [
      { id: 'banco', name: 'Bancolombia', type: 'banco', currency: 'COP', balance: 800000 },
      { id: 'nequi', name: 'Nequi', type: 'banco', currency: 'COP', balance: 50000 },
      { id: 'visa', name: 'Visa', type: 'credito', currency: 'COP', balance: -120000, createdAt: '2026-01-01T00:00:00Z',
        credit: { limit: 1000000, cutDay: 30, payDay: 17, remindDays: 3 } },
    ],
    transfers: [],
    transactions: [
      tx('t1', '2026-11-03', 30000, 'Comida', { description: 'Rappi almuerzo' }),
      tx('t2', '2026-11-10', 20000, 'Transporte', { description: 'Uber' }),
      tx('t3', '2026-11-12', 120000, 'Mercado', { description: 'Éxito', accountId: 'visa' }),
      tx('t4', '2026-10-05', 50000, 'Comida', { description: 'Rappi cena' }),
      { ...tx('t5', '2026-11-01', 2000000, 'Salario', { description: 'Nómina' }), type: 'income' },
    ],
    budgets: { Transporte: 100000 },
    plans: [
      { id: 'p1', kind: 'limit', category: 'Comida', amount: 200000, currency: 'COP', period: 'month', start: '2026-09-01', end: '2026-09-30', repeat: true },
      { id: 'g1', kind: 'goal', name: 'Viaje', amount: 1000000, currency: 'COP', contributions: [{ amount: 250000, date: '2026-11-02' }] },
    ],
    recurring: [{ id: 'r1', description: 'Netflix', type: 'expense', amount: 30000, currency: 'COP', category: 'Otros', frequency: 'monthly', nextDate: '2026-11-28', active: true }],
    lists: [{ id: 'l1', name: 'Paseo', members: ['Ana', 'Luis'], expenses: [{ amount: 100000, paidBy: 'Ana', participants: ['Ana', 'Luis'], date: '2026-11-01', description: 'Cabaña' }] }],
    rates: null,
  };
}

const filters = (extra) => ({ desde: '', hasta: '', tipo: '', categoria: '', cuenta: '', texto: '', etiqueta: '', ...extra });

test('extractos por fecha y páginas con cuotas, devoluciones y abonos de la tarjeta', () => {
  const db = sampleDb();
  db.transactions.push(tx('old', '2026-01-05', 90000, 'Mercado', { accountId: 'visa', installments: 9 }),
    tx('refund', '2026-01-08', -2000, 'Mercado', { accountId: 'visa', refundOf: 'old' }));
  db.transfers.push({ id: 'abono', date: '2026-01-10', toAccountId: 'visa', toAmount: 5000 });
  const query = (args) => runQueryTool('extractos_tarjeta', { tarjeta: 'Visa', ...args }, db, { today: TODAY });
  const january = query({ fecha: '2026-01-30' });
  assert.equal(january.moneda, 'COP');
  assert.equal(january.extracto.corte, '2026-01-30');
  assert.ok(january.movimientos.some((r) => r.id === 'old' && r.tipo === 'cuota' && r.monto === 10000));
  assert.ok(january.movimientos.some((r) => r.id === 'refund' && r.tipo === 'devolución'));
  assert.ok(january.movimientos.some((r) => r.id === 'abono' && r.monto === 5000));
  assert.equal(query({ fecha: '2024-01' }).extracto, null);
  assert.notEqual(query({}).extracto.corte, query({ offset: 1 }).extracto.corte);
  const page = (offset) => runQueryTool('buscar_movimientos', { limite: 2, offset }, db, { today: TODAY });
  assert.equal(page(0).siguiente, 2);
  assert.ok(page(2).movimientos.every((r) => page(0).movimientos.every((prev) => prev.id !== r.id)));
});

test('el resumen trae tarjetas, planes y totales ya calculados', () => {
  const view = panorama(sampleDb(), TODAY, categories);
  assert.equal(view.mesActual.gastos, 170000);
  assert.equal(view.mesActual.ingresos, 2000000);
  assert.deepEqual(view.mesActual.gastosPorCategoria[0], { categoria: 'Mercado', total: 120000 });
  const visa = view.tarjetasDeCredito[0];
  assert.deepEqual([visa.deuda, visa.disponible, visa.proximoCorte], [120000, 880000, '2026-11-30']);
  assert.deepEqual(visa.proximosPagos, [{ corte: '2026-11-30', vence: '2026-12-17', estimado: 120000 }]);
  const comida = view.planes.find((p) => p.categoria === 'Comida');
  assert.deepEqual([comida.gastado, comida.disponible, comida.desde], [30000, 170000, '2026-11-01']);
  assert.ok(view.planes.some((p) => p.tipo === 'limite' && p.categoria === 'Transporte' && p.gastado === 20000));
  assert.deepEqual(view.planes.find((p) => p.tipo === 'meta'), { tipo: 'meta', nombre: 'Viaje', objetivo: 1000000, ahorrado: 250000, falta: 750000,
    avance: 25, cumplida: false, aportes: 1, ultimoAporte: { fecha: '2026-11-02', monto: 250000 } });
  assert.equal(view.disponibleTotal, 850000);
  assert.ok(view.movimientosRecientes.every((row) => row.id));
});

test('las herramientas devuelven cifras exactas', () => {
  const db = sampleDb();
  const ctx = { today: TODAY };
  const rappi = runQueryTool('buscar_movimientos', { ...filters({ texto: 'rappi' }), montoMinimo: 0, montoMaximo: 0, orden: 'mayor', limite: 10 }, db, ctx);
  assert.deepEqual([rappi.encontrados, rappi.sumaMontoBase, rappi.movimientos[0].id], [2, 80000, 't4']);
  const byMonth = runQueryTool('totales', { ...filters({ tipo: 'gasto', categoria: 'comida' }), agrupar: 'mes' }, db, ctx);
  assert.deepEqual(byMonth.grupos, [{ grupo: '2026-10', total: 50000, cantidad: 1 }, { grupo: '2026-11', total: 30000, cantidad: 1 }]);
  const compare = runQueryTool('comparar_periodos', { desdeA: '2026-11-01', hastaA: '2026-11-30', desdeB: '2026-10-01', hastaB: '2026-10-31',
    tipo: 'gasto', categoria: '', cuenta: '', agrupar: 'categoria' }, db, ctx);
  assert.deepEqual([compare.periodoA.total, compare.periodoB.total, compare.diferencia], [170000, 50000, 120000]);
  assert.equal(runQueryTool('totales', { ...filters({ cuenta: 'Daviplata' }), agrupar: 'ninguno' }, db, ctx).error, 'No hay una cuenta llamada «Daviplata».');
  const plans = runQueryTool('progreso_planes', { nombre: 'comida', periodosAnteriores: 2 }, db, ctx);
  assert.deepEqual(plans.planes[0].periodosAnteriores, [{ desde: '2026-10-01', hasta: '2026-10-31', gastado: 50000 }, { desde: '2026-09-01', hasta: '2026-09-30', gastado: 0 }]);
  const month = runQueryTool('proyeccion_mes', {}, db, ctx);
  assert.deepEqual([month.gastado, month.promedioDiario, month.recurrentesPendientesGasto], [170000, 8095.24, 30000]);
  const card = runQueryTool('estado_tarjeta', { tarjeta: 'visa' }, db, ctx);
  assert.equal(card.tarjetas[0].proximosCortes[0].compras[0].descripcion, 'Éxito');
  const list = runQueryTool('listas_compartidas', { nombre: 'paseo' }, db, ctx);
  assert.deepEqual(list.listas[0].pagosSugeridos, [{ de: 'Luis', para: 'Ana', monto: 50000 }]);
  assert.match(runQueryTool('no_existe', {}, db, ctx).error, /desconocida/);
});

const fmt = (n, cur = 'COP') => `${cur} ${n}`;
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const stageCtx = (db = sampleDb()) => ({ db, today: TODAY, categories, fmt, maxMoney: 1e12, validDate });
const op = (extra) => ({ tipo: 'gasto', descripcion: '', monto: 0, moneda: '', categoria: '', fecha: '', cuenta: '', cuentaDestino: '', cuotas: 0,
  frecuencia: '', naturaleza: '', periodo: '', nombre: '', movimientoId: '', fechaCorte: '', fechaLimite: '', pagoMinimo: -1, cargos: 0, ...extra });

test('las propuestas se validan contra los datos y se describen para confirmar', () => {
  const { ops } = stageOperations([
    op({ descripcion: 'Almuerzo', monto: 25000, categoria: 'comida' }),
    op({ tipo: 'gasto', descripcion: 'Tenis', monto: 300000, cuenta: 'visa', cuotas: 3 }),
    op({ tipo: 'ingreso', descripcion: 'Freelance', monto: 400000, categoria: 'Otros ingresos', cuenta: 'nequi' }),
    op({ tipo: 'abono_tarjeta', monto: 120000, cuenta: 'bancolombia', cuentaDestino: 'Visa' }),
    op({ tipo: 'transferencia', monto: 100000, cuenta: 'Bancolombia', cuentaDestino: 'Bolsillo regalos' }),
    op({ tipo: 'limite', categoria: 'Transporte', monto: 150000 }),
    op({ tipo: 'aporte_meta', nombre: 'viaje', monto: 50000 }),
    op({ tipo: 'editar_movimiento', movimientoId: 't2', categoria: 'Comida' }),
    op({ tipo: 'eliminar_movimiento', movimientoId: 't1' }),
  ], stageCtx());
  assert.deepEqual(ops.map((o) => o.kind), ['expense', 'expense', 'income', 'cardPayment', 'transfer', 'limit', 'contribution', 'txUpdate', 'txDelete']);
  assert.deepEqual([ops[0].accountId, ops[0].category, ops[0].date], ['banco', 'Comida', TODAY]);
  assert.deepEqual([ops[1].accountId, ops[1].installments, ops[1].title], ['visa', 3, 'Compra con tarjeta · Tenis']);
  assert.deepEqual([ops[3].fromAccountId, ops[3].toAccountId], ['banco', 'visa']);
  assert.deepEqual([ops[4].toAccountId, ops[4].toAccountName], ['__new__', 'Bolsillo regalos']);
  assert.deepEqual([ops[5].previous, ops[5].planId], [100000, null]);
  assert.match(ops[6].detail, /COP 300000 de COP 1000000/);
  assert.deepEqual(ops[7].changes, { category: 'Comida' });

  const error = (raw) => stageOperations([op(raw)], stageCtx()).error;
  assert.match(error({ monto: 10000, cuenta: 'Daviplata' }), /no existe la cuenta «Daviplata»/);
  assert.match(error({ monto: 10000, cuenta: 'Nequi', cuotas: 3 }), /cuotas/);
  for (const cuenta of ['', 'tarjeta de crédito']) {
    const [purchase] = stageOperations([op({ monto: 10000, cuenta, cuotas: 3 })], stageCtx()).ops;
    assert.deepEqual([purchase.chooseCard, purchase.accountId, purchase.installments], [true, null, 3]);
  }
  assert.match(error({ monto: 10000, fecha: '2026-12-01' }), /futura/);
  assert.match(error({ tipo: 'abono_tarjeta', monto: 90000, cuenta: 'Nequi', cuentaDestino: 'Visa' }), /Nequi tiene COP 50000/);
  assert.match(error({ tipo: 'ingreso', monto: 10000, cuenta: 'Visa' }), /abono_tarjeta/);
  assert.match(error({ tipo: 'editar_movimiento', movimientoId: 'nope', monto: 1 }), /buscar_movimientos/);
  assert.match(error({ tipo: 'recurrente', monto: 1000, frecuencia: '' }), /cada cuánto/);
  assert.match(error({ tipo: 'extracto', cuenta: 'Visa', fechaCorte: '2026-10-30', fechaLimite: '2026-11-17', monto: 100, pagoMinimo: 200 }), /mínimo/);
  assert.match(stageOperations(Array(11).fill(op({ monto: 1 })), stageCtx()).error, /máximo 10/);
});

// ---------- Ciclo con herramientas (proveedor simulado) ----------

function withProvider(provider, replies, run) {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  const requests = [];
  Object.assign(process.env, provider === 'openai'
    ? { AI_PROVIDER: 'openai', OPENAI_API_KEY: 'test', OPENAI_MODEL: 'modelo-prueba', OPENAI_BASE_URL: 'http://simulado/v1' }
    : { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test', GEMINI_MODEL: 'gemini-prueba', GEMINI_BASE_URL: 'http://simulado/v1beta' });
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, body });
    const reply = replies.shift();
    if (!reply) throw new Error('El proveedor simulado no tiene más respuestas');
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return run(requests).finally(() => {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });
}

const openaiCall = (name, args, id = 'c1') => ({ status: 'completed', output: [{ type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) }] });
const openaiText = (text) => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });

test('OpenAI: consulta herramientas, propone cambios y responde con lo calculado', async () => {
  await withProvider('openai', [
    openaiCall('totales', { ...filters({ tipo: 'gasto', texto: 'rappi' }), agrupar: 'ninguno' }),
    openaiCall('proponer_cambios', { operaciones: [op({ descripcion: 'Rappi', monto: 18000, categoria: 'Comida' })] }, 'c2'),
    openaiText('Llevas $ 80.000 en Rappi. Te dejé el gasto de hoy listo para confirmar.'),
  ], async (requests) => {
    let proposed;
    const result = await askAI('¿Cuánto llevo en Rappi? Y anota 18 mil de Rappi hoy', sampleDb(), fmt, new Date(2026, 10, 21), [
      { role: 'user', text: 'hola' }, { role: 'assistant', text: '¡Hola!' },
    ], { proposals: true, categories, propose: (ops) => { proposed = stageOperations(ops, stageCtx()); return proposed.error ? proposed : { draft: { id: 'd1', ops: proposed.ops } }; } });
    assert.equal(result.engine, 'ia');
    assert.match(result.answer, /80\.000/);
    assert.deepEqual(result.draft.ops.map((o) => [o.kind, o.amount]), [['expense', 18000]]);
    assert.deepEqual(result.tools, ['totales', 'proponer_cambios']);
    // Primera petición: historial, resumen exacto y herramientas estrictas
    const first = requests[0].body;
    assert.equal(requests[0].url, 'http://simulado/v1/responses');
    assert.deepEqual(first.input.slice(0, 2), [{ role: 'user', content: 'hola' }, { role: 'assistant', content: '¡Hola!' }]);
    assert.match(first.input[2].content, /"tarjetasDeCredito"/);
    assert.ok(first.tools.every((t) => t.strict && t.type === 'function'));
    assert.ok(first.tools.some((t) => t.name === 'proponer_cambios'));
    // La salida de la herramienta vuelve al modelo con la cifra exacta
    const output = requests[1].body.input.find((item) => item.type === 'function_call_output');
    assert.deepEqual(JSON.parse(output.output), { total: 80000, cantidad: 2, grupos: [{ grupo: 'total', total: 80000, cantidad: 2 }] });
    assert.match(requests[2].body.input.at(-1).output, /Borrador listo/);
  });
});

test('Gemini: devuelve el contenido del modelo y responde a cada llamada', async () => {
  const signature = { thoughtSignature: 'firma' };
  await withProvider('gemini', [
    { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ functionCall: { id: 'g1', name: 'estado_tarjeta', args: { tarjeta: 'visa' } }, ...signature }] } }] },
    { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'Debes $ 120.000 a la Visa; vence el 17 de diciembre.' }] } }] },
  ], async (requests) => {
    const result = await askAI('¿cuánto debo de la visa?', sampleDb(), fmt, new Date(2026, 10, 21), [], { proposals: true, categories, propose: () => ({ error: 'no' }) });
    assert.match(result.answer, /120\.000/);
    assert.match(requests[0].url, /simulado\/v1beta\/models\/gemini-prueba:generateContent/);
    assert.ok(requests[0].body.tools[0].functionDeclarations.some((f) => f.name === 'estado_tarjeta' && f.parametersJsonSchema));
    const [, modelTurn, toolTurn] = requests[1].body.contents;
    assert.deepEqual(modelTurn.parts[0].thoughtSignature, 'firma');
    assert.equal(toolTurn.parts[0].functionResponse.id, 'g1');
    assert.equal(toolTurn.parts[0].functionResponse.response.tarjetas[0].deuda, 120000);
  });
});

test('los errores de una propuesta vuelven al modelo para que corrija o pregunte', async () => {
  await withProvider('openai', [
    openaiCall('proponer_cambios', { operaciones: [op({ tipo: 'abono_tarjeta', monto: 90000, cuenta: 'Nequi', cuentaDestino: 'Visa' })] }),
    openaiText('Nequi no alcanza. ¿Desde qué cuenta pagaste?'),
  ], async (requests) => {
    const result = await askAI('abona 90 mil a la visa desde nequi', sampleDb(), fmt, new Date(2026, 10, 21), [], {
      proposals: true, categories, propose: (ops) => stageOperations(ops, stageCtx()) });
    assert.equal(result.draft, undefined);
    assert.match(JSON.parse(requests[1].body.input.at(-1).output).error, /Nequi tiene/);
  });
});

// ---------- De punta a punta: servidor real con un proveedor simulado ----------

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

test('el asistente propone varios cambios y al confirmar se guardan todos o ninguno', { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-asistente-'));
  const script = [];
  const provider = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const next = script.shift();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(typeof next === 'function' ? next(JSON.parse(body)) : next));
    });
  }).listen(0, '127.0.0.1');
  await once(provider, 'listening');
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_ORIGIN: '', DATA_BACKEND: 'local',
    AI_PROVIDER: 'openai', OPENAI_API_KEY: 'test', OPENAI_BASE_URL: `http://127.0.0.1:${provider.address().port}/v1`, DATA_DIR: root, TZ: 'America/Bogota' } });
  const closed = once(child, 'close');
  try {
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (chunk) => { if (String(chunk).includes('App de finanzas en')) resolve(); });
      closed.then(() => reject(new Error('El servidor terminó antes de iniciar')));
    });
    const call = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', 'X-Finanzas-Request': '1' } });
      return { status: response.status, data: await response.json() };
    };
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    await call('/api/accounts/efectivo', { balance: 500000 }, 'PUT');
    const card = (await call('/api/credit-cards', { name: 'Visa', limit: 1000000, cutDay: 30, payDay: 17 })).data;
    await call('/api/transactions', { amount: 60000, description: 'Mercado', accountId: card.id, date: today });
    await call('/api/plans', { kind: 'goal', name: 'Viaje', amount: 1000000 });
    const ops = [
      op({ descripcion: 'Almuerzo', monto: 25000, categoria: 'Comida', fecha: today }),
      op({ tipo: 'abono_tarjeta', monto: 60000, cuenta: 'Efectivo', cuentaDestino: 'Visa', fecha: today }),
      op({ tipo: 'limite', categoria: 'Comida', monto: 400000 }),
      op({ tipo: 'aporte_meta', nombre: 'Viaje', monto: 100000 }),
      op({ tipo: 'transferencia', monto: 50000, cuenta: 'Efectivo', cuentaDestino: 'Bolsillo regalos', fecha: today }),
    ];
    script.push(openaiCall('proponer_cambios', { operaciones: ops }), openaiText('Revisa los cambios y confirma.'));
    const asked = await call('/api/ask', { question: 'registra el almuerzo, paga la visa, sube el límite de comida, aporta al viaje y pasa 50 mil a regalos' });
    assert.equal(asked.status, 200);
    assert.equal(asked.data.answer, 'Revisa los cambios y confirma.');
    assert.equal(asked.data.draft.action, 'operations');
    assert.equal(asked.data.draft.ops.length, 5);
    assert.equal((await call(`/api/ask/proposals/${asked.data.draft.id}/confirm`, {})).status, 200);
    const state = (await call('/api/state')).data;
    const efectivo = state.accounts.find((a) => a.id === 'efectivo');
    assert.equal(efectivo.balance, 500000 - 25000 - 60000 - 50000);
    assert.equal(state.accounts.find((a) => a.id === card.id).balance, 0);
    assert.equal(state.accounts.find((a) => a.name === 'Bolsillo regalos').balance, 50000);
    assert.equal(state.plans.find((p) => p.kind === 'limit' && p.category === 'Comida').amount, 400000);
    assert.equal(state.plans.find((p) => p.name === 'Viaje').contributions[0].amount, 100000);
    assert.equal(state.transactions.find((t) => t.description === 'Almuerzo').source, 'chat');

    // Si un cambio ya no se puede aplicar al confirmar, no se guarda ninguno
    script.push(openaiCall('proponer_cambios', { operaciones: [op({ descripcion: 'Café', monto: 5000, fecha: today }),
      op({ tipo: 'eliminar_movimiento', movimientoId: state.transactions.find((t) => t.description === 'Almuerzo').id })] }), openaiText('Listo para confirmar.'));
    const second = await call('/api/ask', { question: 'anota un café y borra el almuerzo' });
    await call(`/api/transactions/${state.transactions.find((t) => t.description === 'Almuerzo').id}`, undefined, 'DELETE');
    const failed = await call(`/api/ask/proposals/${second.data.draft.id}/confirm`, {});
    assert.equal(failed.status, 404);
    assert.match(failed.data.error, /Eliminar movimiento: Ese movimiento ya no existe/);
    assert.equal((await call('/api/state')).data.transactions.some((t) => t.description === 'Café'), false);

    // Meta nueva, recurrente desde hoy, extracto de la tarjeta y corrección de un movimiento
    const mercado = state.transactions.find((t) => t.description === 'Mercado');
    script.push(openaiCall('proponer_cambios', { operaciones: [
      op({ tipo: 'meta', nombre: 'Moto', monto: 5000000 }),
      op({ tipo: 'recurrente', naturaleza: 'gasto', descripcion: 'Gimnasio', monto: 90000, frecuencia: 'monthly', fecha: today, categoria: 'Salud' }),
      op({ tipo: 'extracto', cuenta: 'Visa', fechaCorte: today, fechaLimite: '2099-01-17', monto: 0, pagoMinimo: 0 }),
      op({ tipo: 'editar_movimiento', movimientoId: mercado.id, categoria: 'Mercado', descripcion: 'Mercado del mes' }),
    ] }), openaiText('Confirma para guardar.'));
    const third = await call('/api/ask', { question: 'crea la meta moto, el gimnasio mensual, el extracto de la visa y corrige el mercado' });
    assert.deepEqual(third.data.draft.ops.map((o) => o.kind), ['goal', 'recurring', 'statement', 'txUpdate']);
    const confirmed = await call(`/api/ask/proposals/${third.data.draft.id}/confirm`, {});
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data));
    const after = (await call('/api/state')).data;
    assert.equal(after.plans.find((p) => p.name === 'Moto').amount, 5000000);
    const recurring = after.recurring.find((r) => r.description === 'Gimnasio');
    assert.equal(recurring.frequency, 'monthly');
    assert.equal(after.transactions.filter((t) => t.description === 'Gimnasio').length, 0);
    const payment = await call(`/api/recurring/${recurring.id}/payments`, { dueDate: recurring.nextDate });
    assert.equal(payment.status, 200);
    assert.equal(payment.data.transaction.recurringId, recurring.id);
    const visa = after.accounts.find((a) => a.id === card.id);
    assert.deepEqual([visa.credit.statement.total, visa.credit.statement.minimum, visa.credit.statement.dueDate], [0, 0, '2099-01-17']);
    assert.equal(after.transactions.find((t) => t.id === mercado.id).description, 'Mercado del mes');

    // Una conversación sin cambios devuelve el texto del modelo sin borrador
    script.push(openaiText('Hola, ¿en qué te ayudo?'));
    const greeting = (await call('/api/ask', { question: 'hola' })).data;
    assert.deepEqual([greeting.answer, greeting.draft], ['Hola, ¿en qué te ayudo?', undefined]);
  } finally {
    child.kill();
    await closed;
    provider.close();
    await rm(root, { recursive: true, force: true });
  }
});
