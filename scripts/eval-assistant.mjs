// Evalúa el asistente con el proveedor de IA configurado, sobre datos ficticios (no usa tus datos).
// Uso: npm run eval:asistente [-- --solo id1,id2] [--salida resultados.json]
// Cada pregunta cuesta una consulta real al proveedor: el conjunto completo son unas 55.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
try { process.loadEnvFile(path.join(root, '.env')); } catch { /* .env es opcional */ }

const { askAI, aiProviderName } = await import('../lib/ai.js');
const { stageOperations } = await import('../lib/assistant-ops.js');
const { buildEvalDb, EVAL_TODAY, EVAL_CATEGORIES } = await import('../eval/assistant-fixture.js');
const { gradeAnswer } = await import('../eval/assistant-grading.js');

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const only = option('--solo')?.split(',').map((id) => id.trim()).filter(Boolean);
const output = option('--salida');

if (!aiProviderName()) {
  console.error('Configura AI_PROVIDER y su clave en .env para evaluar el asistente.');
  process.exit(1);
}

const { preguntas } = JSON.parse(fs.readFileSync(path.join(root, 'eval/assistant-eval.json'), 'utf8'));
const selected = only ? preguntas.filter((q) => only.includes(q.id)) : preguntas;
const today = new Date(`${EVAL_TODAY}T12:00:00`);
const fmt = (n, currency = 'COP') => new Intl.NumberFormat('es-CO', { style: 'currency', currency, maximumFractionDigits: currency === 'COP' ? 0 : 2 }).format(n);
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

console.log(`Evaluando ${selected.length} preguntas con ${aiProviderName()}…\n`);
const results = [];
for (const item of selected) {
  const db = buildEvalDb();
  let draft = null;
  const propose = (operations) => {
    const staged = stageOperations(operations, { db, today: EVAL_TODAY, categories: EVAL_CATEGORIES, fmt, maxMoney: 1e13, validDate });
    if (staged.error) return staged;
    draft = { id: 'eval', ops: staged.ops };
    return { draft };
  };
  const started = Date.now();
  let response;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await askAI(item.pregunta, db, fmt, today, [], { proposals: true, categories: EVAL_CATEGORIES, propose });
      break;
    } catch (error) {
      response = { error: error.message };
      if (attempt === 0) await delay(5000);
    }
  }
  const seconds = (Date.now() - started) / 1000;
  const failures = response.error ? [`error: ${response.error}`]
    : gradeAnswer(item, { answer: response.answer, draftKinds: (response.draft || draft)?.ops?.map((op) => op.kind) || [], tools: response.tools || [] });
  const row = { id: item.id, pregunta: item.pregunta, ok: !failures.length, failures, segundos: Math.round(seconds * 10) / 10,
    herramientas: response.tools || [], tokens: response.usage ? response.usage.inputTokens + response.usage.outputTokens : 0, respuesta: response.answer || '' };
  results.push(row);
  console.log(`${row.ok ? '✔' : '✖'} ${item.id} (${row.segundos} s${row.herramientas.length ? ` · ${row.herramientas.join(', ')}` : ''})`);
  if (!row.ok) console.log(`   ${failures.join('; ')}\n   → ${row.respuesta.replace(/\s+/g, ' ').slice(0, 220)}`);
  await delay(800);
}

const passed = results.filter((r) => r.ok).length;
const average = (key) => Math.round(results.reduce((s, r) => s + r[key], 0) / Math.max(1, results.length) * 10) / 10;
console.log(`\nResultado: ${passed}/${results.length} (${Math.round(passed / Math.max(1, results.length) * 100)} %) · `
  + `${average('segundos')} s y ${Math.round(average('tokens'))} tokens en promedio por pregunta`);
if (output) {
  fs.writeFileSync(output, JSON.stringify({ proveedor: aiProviderName(), fecha: new Date().toISOString(), aprobadas: passed, total: results.length, resultados: results }, null, 2));
  console.log(`Detalle guardado en ${output}`);
}
process.exitCode = passed === results.length ? 0 : 1;
