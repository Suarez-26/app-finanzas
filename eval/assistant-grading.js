// Calificación de las respuestas del asistente contra lo esperado en assistant-eval.json.

/** Minúsculas, sin tildes y sin separadores de miles: «$ 1.374.000» → «$ 1374000». */
export function normalizeAnswer(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/(?<=\d)[.\s  '](?=\d{3}(?!\d))/g, '');
}

/** Devuelve la lista de fallas (vacía si la respuesta cumple). */
export function gradeAnswer(expected, { answer = '', draftKinds = [], tools = [], focus = {} }) {
  const text = normalizeAnswer(answer);
  const failures = [];
  for (const group of expected.contiene || []) {
    if (!group.some((option) => text.includes(normalizeAnswer(option)))) failures.push(`falta ${group.join(' / ')}`);
  }
  for (const banned of expected.noContiene || []) {
    if (text.includes(normalizeAnswer(banned))) failures.push(`no debía decir «${banned}»`);
  }
  if (expected.cambios) {
    const missing = expected.cambios.filter((kind) => !draftKinds.includes(kind));
    if (missing.length) failures.push(`propuesta sin ${missing.join(', ')} (propuso: ${draftKinds.join(', ') || 'nada'})`);
  }
  for (const tool of expected.herramientas || []) {
    if (!tools.includes(tool)) failures.push(`no usó ${tool}`);
  }
  for (const [field, value] of Object.entries(expected.referencia || {})) {
    if (focus?.[field] !== value) failures.push(`referencia ${field}: se esperaba ${value}`);
  }
  return failures;
}
