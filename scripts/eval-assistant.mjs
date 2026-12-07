// Evalúa el asistente con el proveedor de IA configurado, sobre datos ficticios (no usa tus datos).
// Uso: npm run eval:asistente -- --modo local --dialogos
// --modo ambos compara local con el proveedor configurado. --solo limita los escenarios.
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
const mode = option('--modo') || 'configurado';
const dialogueOnly = args.includes('--dialogos');
process.env.TZ = 'America/Bogota';

if (!['local', 'configurado', 'ambos'].includes(mode) || (mode !== 'local' && !aiProviderName())) {
  console.error('Usa --modo local, configurado o ambos. Las dos últimas opciones necesitan AI_PROVIDER y su clave.');
  process.exit(1);
}

const { preguntas } = JSON.parse(fs.readFileSync(path.join(root, 'eval/assistant-eval.json'), 'utf8'));
const dialogues = JSON.parse(fs.readFileSync(path.join(root, 'eval/assistant-dialogues.json'), 'utf8'));
const scenarios = [...(dialogueOnly ? [] : preguntas.map((q) => ({ id: q.id, turnos: [q] }))), ...dialogues];
const selected = only ? scenarios.filter((q) => only.includes(q.id)) : scenarios;
const today = new Date(`${EVAL_TODAY}T23:30:00-05:00`);
const fmt = (n, currency = 'COP') => new Intl.NumberFormat('es-CO', { style: 'currency', currency, maximumFractionDigits: currency === 'COP' ? 0 : 2 }).format(n);
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

const results = [];
async function evaluateScenario(scenario, localOnly) {
  const provider = localOnly ? 'local' : aiProviderName();
  const db = buildEvalDb();
  const history = [];
  const initialTransfers = db.transfers.length;
  const initialTransactions = db.transactions.length;
  const propose = (operations) => {
    const staged = stageOperations(operations, { db, today: EVAL_TODAY, categories: EVAL_CATEGORIES, fmt, maxMoney: 1e13, validDate });
    if (staged.error) return staged;
    return { draft: { id: 'eval', ops: staged.ops } };
  };
  for (const [index, item] of scenario.turnos.entries()) {
    if (item.abono) {
      const card = db.accounts.find((a) => a.id === item.abono.tarjeta);
      card.balance += item.abono.monto;
      db.transfers.push({ id: 'externo-' + index, date: EVAL_TODAY, toAccountId: card.id, toAmount: item.abono.monto, kind: 'creditPayment', external: true });
      continue;
    }
    const started = Date.now();
    let response;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await askAI(item.pregunta, db, fmt, today, history, { proposals: true, categories: EVAL_CATEGORIES, propose, localOnly });
        break;
      } catch (error) {
        response = { error: error.message };
        if (!localOnly && attempt === 0) await delay(5000);
      }
    }
    const seconds = (Date.now() - started) / 1000;
    const failures = response.error ? [`error: ${response.error}`]
      : gradeAnswer(item, { answer: response.answer, focus: response.focus, draftKinds: response.draft?.ops?.map((op) => op.kind) || [], tools: response.tools || [] });
    if (response.focus) {
      db.assistant.focus = response.focus;
      if (response.focus.cardId) db.assistant.lastCardFocus = response.focus;
    }
    if (response.answer) history.push({ role: 'user', text: item.pregunta }, { role: 'assistant', text: response.answer });
    const row = { id: scenario.id, turno: index + 1, proveedor: provider, motor: response.engine, pregunta: item.pregunta, ok: !failures.length, failures, segundos: Math.round(seconds * 1000) / 1000,
      pideRepetir: Boolean(item.referencia?.cardId) && /qué tarjeta|cuál tarjeta/i.test(response.answer || ''),
      aviso: response.warning,
      afirmacionesIncorrectas: failures.filter((f) => f.startsWith('no debía decir')).length,
      herramientas: response.tools || [], tokens: response.usage ? response.usage.inputTokens + response.usage.outputTokens : 0, respuesta: response.answer || '' };
    results.push(row);
    console.log(`${row.ok ? '✔' : '✖'} ${provider} · ${scenario.id} · turno ${row.turno} (${row.segundos} s)`);
    if (!row.ok) console.log(`   ${failures.join('; ')}\n   → ${row.respuesta.replace(/\s+/g, ' ').slice(0, 220)}`);
    if (!localOnly && response.engine === 'ia') await delay(800);
  }
  if (scenario.efecto) {
    const expected = scenario.efecto;
    const ok = db.transfers.length - initialTransfers === expected.abonos && db.transactions.length - initialTransactions === expected.compras
      && Object.entries(expected.saldo).every(([id, balance]) => db.accounts.find((a) => a.id === id)?.balance === balance);
    results.push({ id: scenario.id, proveedor: provider, ok, failures: ok ? [] : ['El efecto contable no coincide con el esperado.'] });
    console.log(`${ok ? '✔' : '✖'} ${provider} · ${scenario.id} · efecto contable`);
  }
}
for (const localOnly of mode === 'ambos' ? [true, false] : [mode === 'local']) {
  for (const scenario of selected) await evaluateScenario(scenario, localOnly);
}

const passed = results.filter((r) => r.ok).length;
for (const provider of new Set(results.map((r) => r.proveedor))) {
  const rows = results.filter((r) => r.proveedor === provider);
  const turns = rows.filter((r) => r.pregunta);
  const average = turns.reduce((sum, r) => sum + r.segundos, 0) / Math.max(1, turns.length);
  console.log(`\n${provider}: ${rows.filter((r) => r.ok).length}/${rows.length} comprobaciones · ${average.toFixed(3)} s por turno · ${turns.filter((r) => r.pideRepetir).length} repeticiones · ${turns.reduce((sum, r) => sum + r.afirmacionesIncorrectas, 0)} afirmaciones incorrectas detectadas`);
}
if (output) {
  fs.writeFileSync(output, JSON.stringify({ modo: mode, fecha: new Date().toISOString(), aprobadas: passed, total: results.length, resultados: results }, null, 2));
  console.log(`Detalle guardado en ${output}`);
}
process.exitCode = passed === results.length ? 0 : 1;
