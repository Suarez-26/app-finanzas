import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { askAI } from '../lib/ai.js';
import { panorama, runQueryTool } from '../lib/assistant-tools.js';
import { buildEvalDb, EVAL_TODAY, EVAL_CATEGORIES } from '../eval/assistant-fixture.js';
import { gradeAnswer, normalizeAnswer } from '../eval/assistant-grading.js';

// ---------- Conjunto de evaluación ----------

test('el conjunto de evaluación está bien formado y sus cifras salen de las herramientas', () => {
  const { preguntas } = JSON.parse(fs.readFileSync(new URL('../eval/assistant-eval.json', import.meta.url), 'utf8'));
  assert.ok(preguntas.length >= 50);
  assert.equal(new Set(preguntas.map((q) => q.id)).size, preguntas.length);
  for (const q of preguntas) assert.ok(q.contiene || q.cambios || q.herramientas || q.noContiene, q.id);
  const expected = Object.fromEntries(preguntas.map((q) => [q.id, q.contiene?.flat() || []]));
  const db = buildEvalDb();
  const view = panorama(db, EVAL_TODAY, EVAL_CATEGORIES);
  const run = (name, args) => runQueryTool(name, args, db, { today: EVAL_TODAY });
  const filters = (extra) => ({ desde: '', hasta: '', tipo: '', categoria: '', cuenta: '', texto: '', etiqueta: '', agrupar: 'ninguno', ...extra });
  const has = (id, value) => assert.ok(expected[id].includes(String(Math.round(value))), `${id}: ${value} no está en ${expected[id]}`);
  has('saldo-total', view.disponibleTotal);
  has('gasto-mes', view.mesActual.gastos);
  has('gasto-mes-pasado', view.ultimos12Meses['2026-10'].gastos);
  has('ingresos-mes', view.mesActual.ingresos);
  has('balance-mes', view.mesActual.ingresos - view.mesActual.gastos);
  has('mismo-dia', view.mesActual.gastosMesPasadoAlMismoDia);
  has('deuda-total', view.tarjetasDeCredito.reduce((s, c) => s + c.deuda, 0));
  has('cupo-visa', view.tarjetasDeCredito.find((c) => c.nombre === 'Visa').disponible);
  has('minimo-master', view.tarjetasDeCredito.find((c) => c.nombre === 'Mastercard').extractoActual.pagoMinimo);
  has('meta-viaje', view.planes.find((p) => p.nombre === 'Viaje a Cartagena').falta);
  has('comida-mes', run('totales', filters({ desde: '2026-11-01', hasta: '2026-11-30', categoria: 'Comida' })).total);
  has('rappi-total', run('totales', filters({ texto: 'rappi' })).total);
  has('gasto-ayer', run('totales', filters({ desde: '2026-11-20', hasta: '2026-11-20', tipo: 'gasto' })).total);
  has('comparar-meses', run('comparar_periodos', { desdeA: '2026-11-01', hastaA: '2026-11-30', desdeB: '2026-10-01', hastaB: '2026-10-31', tipo: 'gasto', categoria: '', cuenta: '', agrupar: 'ninguno' }).diferencia);
  has('proyeccion', run('proyeccion_mes', {}).cierreEstimadoGastos);
  has('lista-luis', -run('listas_compartidas', { nombre: 'paseo' }).listas[0].saldos.Luis);
});

test('la calificación ignora separadores de miles y tildes, y revisa cambios y herramientas', () => {
  assert.equal(normalizeAnswer('Gastaste $ 1.374.000 en Comunicación'), 'gastaste $ 1374000 en comunicacion');
  const expected = { contiene: [['1374000'], ['comunicacion', 'otra']], noContiene: ['no debes nada'], cambios: ['expense'], herramientas: ['totales'] };
  assert.deepEqual(gradeAnswer(expected, { answer: 'Llevas **$ 1.374.000** en Comunicación', draftKinds: ['expense'], tools: ['totales'] }), []);
  assert.deepEqual(gradeAnswer(expected, { answer: 'No debes nada', draftKinds: [], tools: [] }),
    ['falta 1374000', 'falta comunicacion / otra', 'no debía decir «no debes nada»', 'propuesta sin expense (propuso: nada)', 'no usó totales']);
});

test('el resumen avisa límites casi agotados, gastos inusuales y cobros próximos sin enviar los últimos dígitos', () => {
  const view = panorama(buildEvalDb(), EVAL_TODAY, EVAL_CATEGORIES);
  assert.deepEqual(view.alertas.map((a) => a.tipo), ['limite_casi_agotado', 'gasto_inusual', 'recurrente_proximo']);
  assert.ok(!JSON.stringify(view).includes('4321'));
  assert.match(view.tarjetasDeCredito.find((c) => c.nombre === 'Visa').estadoExtracto, /está pagado/);
});

test('el evaluador local repite los diálogos con fecha de Bogotá al cruzar medianoche UTC', async () => {
  const child = spawn(process.execPath, ['scripts/eval-assistant.mjs', '--modo', 'local', '--dialogos'], { env: { ...process.env, TZ: 'UTC' } });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const [status] = await once(child, 'close');
  assert.equal(status, 0, output);
  assert.match(output, /13\/13 comprobaciones/);
});

// ---------- Streaming y memoria con proveedor simulado ----------

function sse(events) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

async function withFetch(env, handler, run) {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  Object.assign(process.env, env);
  const requests = [];
  globalThis.fetch = async (url, init) => { const body = JSON.parse(init.body); requests.push({ url, body }); return handler(url, body, requests.length); };
  try { return await run(requests); } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}
const GEMINI = { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'x', GEMINI_MODEL: 'gemini-prueba', GEMINI_BASE_URL: 'http://simulado' };
const OPENAI = { AI_PROVIDER: 'openai', OPENAI_API_KEY: 'x', OPENAI_MODEL: 'modelo', OPENAI_BASE_URL: 'http://simulado' };

test('si el proveedor falla se conserva una respuesta local con su aviso', async () => {
  await withFetch(OPENAI, () => new Response('{}', { status: 401 }), async (requests) => {
    const events = [];
    const response = await askAI('¿Cuánto cupo me queda en la Visa?', buildEvalDb(), String, new Date(2026, 10, 21), [],
      { proposals: true, onEvent: (event) => events.push(event) });
    assert.equal(requests.length, 1);
    assert.equal(response.engine, 'local');
    assert.equal(response.focus.cardId, 'visa');
    assert.match(response.answer, /Visa.*2425000/);
    assert.match(response.warning, /acceso|clave|permisos/);
    assert.equal(events.at(-1).type, 'reset');
  });
});

test('Gemini en streaming: avisa la consulta, entrega el texto por partes y guarda lo que debe recordar', async () => {
  await withFetch(GEMINI, (url, _body, n) => {
    assert.match(url, /:streamGenerateContent\?alt=sse$/);
    if (n === 1) {
      return sse([{ candidates: [{ content: { role: 'model', parts: [
        { functionCall: { name: 'recordar', args: { dato: 'Me pagan el primer día de cada mes' } }, thoughtSignature: 'a' },
        { functionCall: { name: 'recordar', args: { dato: 'Mi clave es 1234' } } },
        { functionCall: { name: 'totales', args: { desde: '2026-11-01', hasta: '', tipo: 'gasto', categoria: '', cuenta: '', texto: '', etiqueta: '', agrupar: 'ninguno' } } },
      ] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 20 } }]);
    }
    return sse([
      { candidates: [{ content: { role: 'model', parts: [{ text: 'Llevas **$ 1.374.000**' }] } }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: ' este mes.' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 15 } },
    ]);
  }, async (requests) => {
    const events = [];
    const db = buildEvalDb();
    db.assistant.memory = [{ id: 'aa11', text: 'Prefiere respuestas cortas' }];
    const result = await askAI('¿cuánto llevo este mes? y recuerda que me pagan el primero', db, String, new Date(2026, 10, 21), [],
      { proposals: true, categories: EVAL_CATEGORIES, summary: 'Antes preguntó por la Visa.', onEvent: (e) => events.push(e) });
    assert.equal(result.answer, 'Llevas **$ 1.374.000** este mes.');
    assert.deepEqual(events.filter((e) => e.type === 'delta').map((e) => e.text), ['Llevas **$ 1.374.000**', ' este mes.']);
    assert.deepEqual(events.filter((e) => e.type === 'status').map((e) => e.text), ['Guardando en la memoria…', 'Guardando en la memoria…', 'Sumando tus movimientos…']);
    assert.deepEqual(result.memory.add.map((m) => m.text), ['Me pagan el primer día de cada mes']);
    assert.deepEqual([result.usage.steps, result.usage.inputTokens, result.usage.outputTokens], [2, 2100, 35]);
    const firstPrompt = JSON.parse(requests[0].body.contents.at(-1).parts[0].text.split('\n\npregunta:')[0]);
    assert.equal(firstPrompt.resumenConversacionAnterior, 'Antes preguntó por la Visa.');
    assert.deepEqual(firstPrompt.datosActuales.memoria, [{ id: 'aa11', dato: 'Prefiere respuestas cortas' }]);
    const responses = requests[1].body.contents.at(-1).parts.map((p) => p.functionResponse.response);
    assert.match(responses[1].error, /sensible/);
    assert.equal(responses[2].total, 1374000);
    assert.equal(requests[1].body.contents.at(-2).parts[0].thoughtSignature, 'a');
  });
});

test('OpenAI en streaming arma la respuesta con los eventos del proveedor', async () => {
  await withFetch(OPENAI, (_url, body) => {
    assert.equal(body.stream, true);
    return sse([
      { type: 'response.output_text.delta', delta: 'Hola, ' },
      { type: 'response.output_text.delta', delta: '¿en qué te ayudo?' },
      { type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 500, output_tokens: 9 },
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hola, ¿en qué te ayudo?' }] }] } },
    ]);
  }, async () => {
    const deltas = [];
    const result = await askAI('hola', buildEvalDb(), String, new Date(2026, 10, 21), [], { proposals: true, categories: EVAL_CATEGORIES, onEvent: (e) => e.type === 'delta' && deltas.push(e.text) });
    assert.equal(result.answer, 'Hola, ¿en qué te ayudo?');
    assert.deepEqual(deltas, ['Hola, ', '¿en qué te ayudo?']);
    assert.deepEqual([result.usage.inputTokens, result.usage.outputTokens], [500, 9]);
  });
});

// ---------- Conversación guardada en el servidor ----------

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function startApp(root, providerPort) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', APP_ORIGIN: '', DATA_BACKEND: 'local',
    AI_PROVIDER: 'openai', OPENAI_API_KEY: 'test', OPENAI_BASE_URL: `http://127.0.0.1:${providerPort}/v1`, DATA_DIR: root, TZ: 'America/Bogota' } });
  const closed = once(child, 'close');
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('App de finanzas en')) resolve(); });
    closed.then(() => reject(new Error('El servidor terminó antes de iniciar')));
  });
  const call = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Finanzas-Request': '1' } });
    const type = response.headers.get('content-type') || '';
    return { status: response.status, type, data: type.includes('ndjson') ? (await response.text()).trim().split('\n').map((l) => JSON.parse(l)) : await response.json() };
  };
  return { call, async close() { child.kill(); await closed; } };
}

test('la conversación, la memoria y el estado de las propuestas se guardan; lo antiguo se resume', { timeout: 60000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'finanzas-memoria-'));
  const requests = [];
  const queue = [];
  const provider = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      requests.push(body);
      const isSummary = !body.tools && String(body.instructions).startsWith('Resume');
      const answered = Array.isArray(body.input) && body.input.some((i) => i.type === 'function_call_output');
      let output = isSummary ? [{ type: 'message', content: [{ type: 'output_text', text: '- Preguntó varias veces por sus gastos.' }] }]
        : !answered && queue.length ? [queue.shift()] : [{ type: 'message', content: [{ type: 'output_text', text: `Respuesta ${requests.length}` }] }];
      const response = { status: 'completed', output, usage: { input_tokens: 100, output_tokens: 10 } };
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        for (const item of output.filter((o) => o.type === 'message')) res.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: item.content[0].text })}\n\n`);
        res.end(`data: ${JSON.stringify({ type: 'response.completed', response })}\n\n`);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(response));
      }
    });
  }).listen(0, '127.0.0.1');
  await once(provider, 'listening');
  let app = await startApp(root, provider.address().port);
  try {
    const blank = { descripcion: '', monto: 0, moneda: '', categoria: '', fecha: '', cuenta: '', cuentaDestino: '', cuotas: 0, frecuencia: '', naturaleza: '',
      periodo: '', nombre: '', movimientoId: '', fechaCorte: '', fechaLimite: '', pagoMinimo: -1, cargos: 0 };
    queue.push({ type: 'function_call', call_id: 'm1', name: 'recordar', arguments: JSON.stringify({ dato: 'Me pagan los 15 y los 30' }) });
    const first = await app.call('/api/ask', { question: 'recuerda que me pagan los 15 y los 30', stream: true });
    assert.match(first.type, /ndjson/);
    assert.deepEqual(first.data.map((e) => e.type), ['status', 'status', 'delta', 'done']);
    assert.deepEqual(first.data.at(-1).memoryNotes, ['Recordé: Me pagan los 15 y los 30']);

    queue.push({ type: 'function_call', call_id: 'p1', name: 'proponer_cambios', arguments: JSON.stringify({ operaciones: [{ ...blank, tipo: 'gasto', descripcion: 'Pan', monto: 3000 }] }) });
    const second = (await app.call('/api/ask', { question: 'anota 3 mil de pan' })).data;
    assert.equal(second.draft.ops[0].kind, 'expense');
    // La segunda pregunta ya trae la primera conversación y la memoria guardada
    const sent = requests.at(-2);
    assert.deepEqual(sent.input.slice(0, 2).map((m) => m.role), ['user', 'assistant']);
    assert.match(sent.input.at(-1).content, /Me pagan los 15 y los 30/);
    await app.call(`/api/ask/proposals/${second.draft.id}/confirm`, {});

    await app.close();
    app = await startApp(root, provider.address().port);
    let saved = (await app.call('/api/assistant')).data;
    assert.equal(saved.messages.length, 4);
    assert.equal(saved.messages[3].draftStatus, 'saved');
    assert.deepEqual(saved.memory.map((m) => m.text), ['Me pagan los 15 y los 30']);
    assert.equal(saved.usage.preguntas, 2);
    const third = (await app.call('/api/ask', { question: '¿y si no confirmo?' })).data;
    assert.ok(third.answer);
    assert.match(requests.at(-1).input.at(-2).content, /\[Propuesta confirmada y guardada: Gasto · Pan\]/);

    await app.call('/api/credit-cards', { name: 'Visa Memoria', limit: 550000, cutDay: 15, payDay: 25 });
    const cardTurn = (await app.call('/api/ask', { question: '¿cuánto cupo me queda en Visa Memoria?' })).data;
    assert.match(cardTurn.answer, /Visa Memoria.*550\.000/);

    // Muchas preguntas: la parte antigua se resume y se envía como contexto
    for (let i = 0; i < 11; i++) await app.call('/api/ask', { question: `pregunta ${i}` });
    for (let i = 0; i < 50 && !(await app.call('/api/assistant')).data.summarized; i++) await new Promise((r) => setTimeout(r, 100));
    saved = (await app.call('/api/assistant')).data;
    assert.equal(saved.summarized, true);
    await app.call('/api/ask', { question: '¿de qué hablamos?' });
    const prompt = requests.at(-1).input.at(-1).content;
    assert.match(prompt, /"resumenConversacionAnterior":"- Preguntó varias veces por sus gastos."/);
    assert.ok(requests.at(-1).input.length <= 17);
    assert.ok(!requests.at(-1).input.slice(0, -1).some((m) => m.content?.includes('cupo me queda en Visa Memoria')));
    const resumed = (await app.call('/api/ask', { question: '¿y ahora cuánto cupo me queda?' })).data;
    assert.match(resumed.answer, /Visa Memoria.*550\.000/);

    const cleared = (await app.call('/api/assistant/messages', undefined, 'DELETE')).data;
    assert.deepEqual([cleared.messages.length, cleared.memory.length, cleared.summarized], [0, 1, false]);
    const changed = await app.call(`/api/assistant/memory/${cleared.memory[0].id}`, { text: 'Prefiero respuestas breves' }, 'PUT');
    assert.equal(changed.status, 200);
    assert.equal(changed.data.memory[0].text, 'Prefiero respuestas breves');
    assert.equal((await app.call(`/api/assistant/memory/${cleared.memory[0].id}`, { text: 'Mi clave es 1234' }, 'PUT')).status, 400);
    const forgotten = (await app.call(`/api/assistant/memory/${cleared.memory[0].id}`, undefined, 'DELETE')).data;
    assert.equal(forgotten.memory.length, 0);
  } finally {
    await app.close();
    provider.close();
    await rm(root, { recursive: true, force: true });
  }
});
