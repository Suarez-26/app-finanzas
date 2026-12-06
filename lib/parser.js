// Parser local de lenguaje natural (español) para movimientos financieros.
// Funciona sin IA: divide varios gastos de un mensaje, detecta montos, fechas,
// monedas, etiquetas y asigna categoría por palabras clave.

export const EXPENSE_CATEGORIES = [
  'Comida', 'Mercado', 'Transporte', 'Vivienda', 'Servicios', 'Salud', 'Entretenimiento',
  'Compras', 'Educación', 'Viajes', 'Mascotas', 'Regalos', 'Finanzas', 'Otros',
];
export const INCOME_CATEGORIES = ['Salario', 'Freelance', 'Ventas', 'Inversiones', 'Reembolsos', 'Otros ingresos'];

// El orden importa: gana la primera categoría que coincide.
const EXPENSE_KEYWORDS = [
  ['Comida', 'almuerzo|almorzar|cena|cenar|desayuno|desayunar|restaurante|comida|pizza|hamburguesa|cafe|cafeteria|rappi|domicilio|corrientazo|empanada|empanadas|helado|sushi|pollo|panaderia|onces|merienda|ifood|didi food|uber eats|mcdonalds|kfc|subway|starbucks|juan valdez|crepes|tinto|perro caliente|tacos|arepa|arepas'],
  ['Compras', 'ropa|zapatos|tenis|camisa|camisas|camiseta|pantalon|pantalones|chaqueta|amazon|mercadolibre|mercado libre|falabella|zara|audifonos|televisor|computador|portatil|alkosto|shein|temu|maquillaje|perfume|peluqueria|barberia|celular nuevo'],
  ['Mercado', 'mercado|supermercado|exito|d1|ara|jumbo|carulla|olimpica|frutas|verduras|leche|huevos|pan|carne|viveres|despensa|fruver|makro|pricesmart'],
  ['Transporte', 'taxi|uber|didi|bus|buseta|transmilenio|metro|gasolina|tanqueada|tanquear|peaje|peajes|parqueadero|pasaje|pasajes|cabify|indrive|soat|sitp|transporte|combustible|lavada del carro|mecanico'],
  ['Vivienda', 'arriendo|alquiler|renta|administracion|hipoteca|predial|mudanza|muebles'],
  ['Servicios', 'luz|agua|gas|internet|celular|plan de datos|claro|movistar|tigo|wom|energia|acueducto|telefono|epm|enel|vanti|recarga|servicios'],
  ['Salud', 'farmacia|drogueria|medico|medicina|medicinas|medicamentos|eps|cita|odontologo|dentista|hospital|clinica|examen|examenes|terapia|psicologo|gimnasio|gym|optica|cruz verde|farmatodo|pastillas'],
  ['Entretenimiento', 'cine|netflix|spotify|juego|videojuego|bar|cerveza|cervezas|fiesta|concierto|disney|hbo|prime video|youtube|teatro|rumba|discoteca|trago|tragos|boleta|boletas|steam|playstation|xbox'],
  ['Educación', 'curso|cursos|libro|libros|universidad|matricula|colegio|clase|clases|udemy|platzi|semestre|utiles|cuaderno|cuadernos|taller|diplomado'],
  ['Viajes', 'vuelo|vuelos|hotel|tiquete|tiquetes|airbnb|hostal|pasaporte|maleta|viaje|avianca|latam|booking|excursion|tour'],
  ['Mascotas', 'veterinario|veterinaria|perro|gato|mascota|concentrado|purina'],
  ['Regalos', 'regalo|regalos|cumpleanos|donacion|detalle'],
  ['Finanzas', 'cuota|credito|tarjeta de credito|intereses|comision|seguro|prestamo|deuda|impuesto|impuestos|4x1000|multa|ahorro'],
];
const INCOME_KEYWORDS = [
  ['Salario', 'salario|sueldo|nomina|quincena|prima'],
  ['Freelance', 'freelance|proyecto|cliente|honorarios|consultoria|factura'],
  ['Ventas', 'vendi|venta|ventas'],
  ['Inversiones', 'dividendos|rendimientos|intereses|inversion|cdt'],
  ['Reembolsos', 'reembolso|devolucion|devolvieron|cashback'],
];
const INCOME_RE = /\b(recibi|recibiste|recibio|me pagaron|me pago|ingreso|ingresaron|salario|sueldo|nomina|quincena|cobre|me consignaron|te consignaron|consignacion recibida|me transfirieron|te enviaron|te envio|transferencia recibida|vendi|gane|reembolso|devolucion|me devolvieron|me dieron|me depositaron|honorarios|dividendos|rendimientos)\b/;
const TRANSFER_RE = /\b(transferi|transferir|transfirio|transferencia|pase|pasar|paso|envie|enviar|envio|movi|mover|movio|retire|retirar|retiro|consigne|consignar|consigno|deposite|depositar|deposito|saque|sacar|saco|meti|meter|metio)\b/;
const BANK_MONEY_RE = /\$|\b(compra|compraste|pago|pagaste|retiro|retiraste|transferencia|transferiste|enviaste|recibiste|recibio|consignacion|consignaron|debito|cargo|abono)\b/;
const BANK_TRANSFER = /\b(?:transferiste|transferencia|transferi|enviaste|envio|moviste|pasaste)\b/;
const BANK_NOT_APPROVED = /\b(?:rechazad[ao]|declinad[ao]|denegad[ao]|fallid[ao]|no (?:fue |ha sido |se (?:ha )?)?(?:aprobad[ao]|autorizad[ao]|exitos[ao]|realizo|completo|pudo (?:realizar|completar|procesar))|pendiente de (?:aprobacion|autorizacion|confirmacion)|fondos insuficientes)\b/;
const BANK_VERIFICATION = /\b(?:otp|clave dinamica|(?:clave|codigo|contrasena) (?:de (?:verificacion|seguridad|confirmacion|autenticacion|un solo uso)|para (?:validar|verificar|autorizar|confirmar)|temporal)|(?:tu|su) (?:clave|codigo) (?:es\s*:?\s*)?\d{4,8}\b|(?:verifica|autoriza|confirma) (?:tu|la|esta) (?:compra|transaccion|operacion|transferencia))\b/;

export function isUnconfirmedBankNotice(title, body) {
  const notice = norm([title, body].filter(Boolean).join(' ')).replace(/\s+/g, ' ');
  return BANK_NOT_APPROVED.test(notice) || BANK_VERIFICATION.test(notice);
}

const CURRENCIES = [
  ['USD', 'usd|us\\$|u\\$s|dolares|dolar'],
  ['EUR', 'eur|euros|euro|€'],
  ['MXN', 'mxn|pesos mexicanos'],
  ['COP', 'cop|pesos colombianos'],
  ['ARS', 'ars|pesos argentinos'],
  ['CLP', 'clp|pesos chilenos'],
  ['PEN', 'pen|soles|sol'],
  ['BRL', 'brl|reales'],
  ['GBP', 'gbp|libras'],
];

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];

const NUM_WORDS = {
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18,
  diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24,
  veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40,
  cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200,
  trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800,
  novecientos: 900, mil: 1000, millon: 1e6, millones: 1e6,
};
const NW = Object.keys(NUM_WORDS).sort((a, b) => b.length - a.length).join('|');
const NUM_WORDS_RE = new RegExp(`\\b(?:${NW})(?:\\s+(?:y\\s+)?(?:${NW}))*\\b`, 'g');

/** Minúsculas y sin tildes. Con entrada NFC conserva la longitud, así los índices coinciden. */
export const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ñ/g, 'n');
const normAligned = (s) => [...s].map((ch) => { const n = norm(ch); return n.length === ch.length ? n : ch.toLowerCase(); }).join('');

export function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/** "treinta y cinco mil" -> "35000". No toca "un/una" sueltos (artículos). */
function replaceNumberWords(s) {
  const n = normAligned(s);
  let out = '';
  let last = 0;
  for (const m of n.matchAll(NUM_WORDS_RE)) {
    const words = m[0].split(/\s+/).filter((w) => w !== 'y');
    if (words.length === 1 && ['un', 'uno', 'una'].includes(words[0])) continue;
    // "5 mil" se resuelve después como sufijo; aquí solo secuencias de palabras
    if (words.length === 1 && ['mil', 'millon', 'millones'].includes(words[0])) continue;
    let total = 0;
    let cur = 0;
    for (const w of words) {
      const v = NUM_WORDS[w];
      if (v >= 1000) { total += (cur || 1) * v; cur = 0; } else cur += v;
    }
    total += cur;
    out += s.slice(last, m.index) + String(total);
    last = m.index + m[0].length;
  }
  return out + s.slice(last);
}

function parseNumber(str) {
  if (/^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/.test(str)) {
    const dec = str.match(/[.,](\d{1,2})$/);
    const intPart = (dec ? str.slice(0, dec.index) : str).replace(/[.,]/g, '');
    return Number(intPart + (dec ? '.' + dec[1] : ''));
  }
  return Number(str.replace(',', '.'));
}

// Un monto no puede ir pegado a otra palabra, salvo al código de su moneda: los bancos escriben «COP45.900,00»
const AMOUNT_RE = /(?<![0-9.,])(?<![a-z](?<!\b(?:cop|usd|eur)))(\$|€)?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?)(?:\s*(mil|millones|millon|lucas|luca|palos|palo)|(k|m))?(?![a-z0-9])/g;
const MULT = { k: 1e3, mil: 1e3, luca: 1e3, lucas: 1e3, m: 1e6, millon: 1e6, millones: 1e6, palo: 1e6, palos: 1e6 };

function findAmounts(n) {
  const out = [];
  for (const m of n.matchAll(AMOUNT_RE)) {
    const value = parseNumber(m[2]) * (MULT[m[3] || m[4]] || 1);
    if (!Number.isFinite(value) || value <= 0) continue;
    let start = m.index;
    let end = m.index + m[0].length;
    let currency = m[1] === '€' ? 'EUR' : null;
    let score = (m[1] ? 3 : 0) + (m[3] || m[4] ? 2 : 0);
    const after = n.slice(end);
    const before = n.slice(0, start);
    for (const [code, words] of CURRENCIES) {
      const a = after.match(new RegExp(`^\\s*(?:de\\s+)?(?:${words})(?![a-z])`));
      if (a) { currency = code; end += a[0].length; score += 3; break; }
      const b = before.match(new RegExp(`(?:^|[^a-z])(${words})\\s*$`));
      if (b) { currency = code; start -= b[1].length + (before.length - before.trimEnd().length); score += 3; break; }
    }
    if (!currency) {
      const p = after.match(/^\s*pesos\b/);
      if (p) { end += p[0].length; score += 2; }
    }
    // Un número sin símbolo, moneda, separadores ni «mil»: en una notificación suele ser un teléfono o una referencia
    const bare = !m[1] && !m[3] && !m[4] && !currency && /^\d+$/.test(m[2]);
    out.push({ value, start, end, currency, score, bare, digits: m[2].length });
  }
  return out;
}

function exactDate(year, monthIndex, day) {
  if (!Number.isInteger(year) || !Number.isInteger(monthIndex) || !Number.isInteger(day)) return null;
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;
  const d = new Date(year, monthIndex, day);
  if (d.getFullYear() !== year || d.getMonth() !== monthIndex || d.getDate() !== day) return null;
  return d;
}

function detectDate(n, today) {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const tries = [
    [/\b(\d{4})-(\d{2})-(\d{2})\b/, (m) => exactDate(+m[1], +m[2] - 1, +m[3])],
    [/\b(?:el\s+)?(?:dia\s+)?(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+del?\s+(\d{4}))?\b/, (m) => {
      const mo = m[2] === 'setiembre' ? 8 : MONTHS.indexOf(m[2]);
      const baseYear = m[3] ? +m[3] : t.getFullYear();
      let d = exactDate(baseYear, mo, +m[1]);
      if (!d) return null;
      if (!m[3] && d > addDays(t, 1)) d = exactDate(baseYear - 1, mo, +m[1]);
      return d;
    }],
    [/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?(?![\d/-])/, (m) => {
      const day = +m[1]; const mo = +m[2];
      if (day < 1 || day > 31 || mo < 1 || mo > 12) return null;
      let y = m[3] ? +m[3] : t.getFullYear();
      if (y < 100) y += 2000;
      let d = exactDate(y, mo - 1, day);
      if (!d) return null;
      if (!m[3] && d > addDays(t, 1)) d = exactDate(y - 1, mo - 1, day);
      return d;
    }],
    [/\b(antes de ayer|anteayer|antier)\b/, () => addDays(t, -2)],
    [/\bayer\b/, () => addDays(t, -1)],
    [/\b(hoy|esta manana|esta tarde|esta noche)\b/, () => t],
    [/\banoche\b/, () => addDays(t, -1)],
    [/\bhace\s+(\d+|un|una)\s+(dia|dias|semana|semanas|mes|meses)\b/, (m) => {
      const q = /^\d+$/.test(m[1]) ? +m[1] : 1;
      if (m[2].startsWith('dia')) return addDays(t, -q);
      if (m[2].startsWith('semana')) return addDays(t, -7 * q);
      const targetMonth = t.getMonth() - q;
      const last = new Date(t.getFullYear(), targetMonth + 1, 0).getDate();
      return new Date(t.getFullYear(), targetMonth, Math.min(t.getDate(), last));
    }],
    [/\b(?:el\s+|este\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)(\s+pasado)?\b/, (m) => {
      let diff = (t.getDay() - WEEKDAYS.indexOf(m[1]) + 7) % 7;
      if (diff === 0 && m[2]) diff = 7;
      return addDays(t, -diff);
    }],
    [/\bel\s+dia\s+(\d{1,2})\b/, (m) => {
      const day = +m[1];
      let d = exactDate(t.getFullYear(), t.getMonth(), day);
      if (!d || d > addDays(t, 1)) {
        const prev = new Date(t.getFullYear(), t.getMonth() - 1, 1);
        d = exactDate(prev.getFullYear(), prev.getMonth(), day);
      }
      return d;
    }],
  ];
  for (const [re, fn] of tries) {
    const m = n.match(re);
    if (!m) continue;
    const d = fn(m);
    if (d && !Number.isNaN(d.getTime())) return { date: isoDate(d), start: m.index, end: m.index + m[0].length };
  }
  return null;
}

export function categorize(text, type = 'expense') {
  const n = norm(text);
  for (const [cat, words] of type === 'income' ? INCOME_KEYWORDS : EXPENSE_KEYWORDS) {
    if (new RegExp(`\\b(?:${words})\\b`).test(n)) return cat;
  }
  return type === 'income' ? 'Otros ingresos' : 'Otros';
}

const LEAD = new Set('gaste gasto gastos gastamos pague pago pagamos compre compramos compra me se he di puse fue fueron en de del por para el la los las un una unos unas que y a al recibi pagaron cobre ingreso consignaron transfirieron costo costaron valor total hoy tambien luego pesos lo le saque inverti son mas con'.split(' '));
const TRAIL = new Set('en de del por el la a al y con para que costo valor pesos fue fueron me un una los las'.split(' '));
const key = (w) => norm(w).replace(/[^a-z0-9]/g, '');

function cleanDescription(raw) {
  let tokens = raw.replace(/[()[\]{}"“”:;,]+/g, ' ').split(/\s+/).filter((w) => w && key(w) !== 'pesos');
  while (tokens.length > 1 && LEAD.has(key(tokens[0]))) tokens.shift();
  while (tokens.length > 1 && TRAIL.has(key(tokens[tokens.length - 1]))) tokens.pop();
  if (tokens.length === 1 && (LEAD.has(key(tokens[0])) || !key(tokens[0]))) tokens = [];
  const d = tokens.join(' ').replace(/^[\s.\-–]+|[\s.\-–]+$/g, '').slice(0, 80);
  return d ? d[0].toUpperCase() + d.slice(1) : '';
}

function blank(n, start, end) {
  return n.slice(0, start) + ' '.repeat(end - start) + n.slice(end);
}

/** Divide el texto en tramos; cada tramo debería describir un movimiento. */
function segment(s) {
  const n = normAligned(s).replace(/\b(?:a|en)\s+\d+\s+cuotas?\b/g, (match) => ' '.repeat(match.length));
  const sep = /\n+|;|\s+y\s+(?:tambien\s+|luego\s+|despues\s+)?|,\s+|\.\s+(?=\D)|\s+\+\s+|\s+mas\s+/g;
  let spans = [];
  let last = 0;
  for (const m of n.matchAll(sep)) {
    if (m.index > last) spans.push([last, m.index]);
    last = m.index + m[0].length;
  }
  if (last < s.length) spans.push([last, s.length]);

  // Tramos con varios montos sin separador (dictado por voz): "20 mil almuerzo 15 mil taxi"
  const split = [];
  for (const [a, b] of spans) {
    const amounts = findAmounts(stripNoise(n.slice(a, b))).filter((x) => x.score >= 2 || x.value >= 100);
    if (amounts.length < 2) { split.push([a, b]); continue; }
    const head = n.slice(a, a + amounts[0].start).split(/\s+/).filter((w) => w && !LEAD.has(key(w)));
    const amountFirst = head.length === 0;
    let from = a;
    amounts.forEach((am, i) => {
      if (amountFirst) {
        if (i > 0) { split.push([from, a + am.start]); from = a + am.start; }
      } else if (i < amounts.length - 1) {
        split.push([from, a + am.end]); from = a + am.end;
      }
    });
    split.push([from, b]);
  }

  // Un tramo sin monto se une al siguiente (o al anterior si es el último)
  const hasAmount = ([a, b]) => findAmounts(stripNoise(n.slice(a, b))).length > 0;
  const merged = [];
  let pending = null;
  for (const sp of split) {
    const cur = pending ? [pending[0], sp[1]] : sp;
    if (hasAmount(cur)) { merged.push(cur); pending = null; } else pending = cur;
  }
  if (pending) {
    if (merged.length) merged[merged.length - 1][1] = pending[1];
    else merged.push(pending);
  }
  return merged.map(([a, b]) => s.slice(a, b));
}

/** Quita fechas, horas y números de tarjeta para que no se confundan con montos. */
function stripNoise(n, today = new Date()) {
  let x = n.replace(/(?<!\*)\*+\s?\d+/g, (m) => ' '.repeat(m.length))
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm|a\.\s?m\.|p\.\s?m\.))?/g, (m) => ' '.repeat(m.length));
  const d = detectDate(x, today);
  if (d) x = blank(x, d.start, d.end);
  return x;
}

function detectAccount(n, accounts) {
  if (!Array.isArray(accounts) || !accounts.length) return null;
  const sorted = accounts
    .filter((a) => a?.id && a?.name?.trim())
    .map((a) => ({ id: a.id, name: a.name, key: norm(a.name).trim() }))
    .filter((a) => a.key)
    .sort((a, b) => b.key.length - a.key.length);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const acc of sorted) {
    const m = n.match(new RegExp(`\\b(?:con|en|desde|de|por|via|a)\\s+(?:la\\s+cuenta\\s+(?:de\\s+)?|mi\\s+)?${escRe(acc.key)}\\b`));
    if (m) return { accountId: acc.id, account: acc.name, start: m.index, end: m.index + m[0].length };
  }
  for (const acc of sorted) {
    const m = n.match(new RegExp(`\\b${escRe(acc.key)}\\b`));
    if (m) return { accountId: acc.id, account: acc.name, start: m.index, end: m.index + m[0].length };
  }
  return null;
}

const CREDIT_WORDS = /\b(?:tarjeta\s+(?:de\s+)?credito|t\.?\s+(?:de\s+)?credito|tc)\b/;
const PAYMENT_WORDS = /\b(?:abone|abono|abonar|pague|page|pago|pagar|pagaste|transferi|transferencia)\b/;
const ABONO_WORDS = /\b(?:abone|abono|abonar)\b/;
const escapeAccount = (name) => norm(name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function creditChoice(text, cards, includeIssuer) {
  const matches = [];
  for (const card of cards) {
    for (const alias of includeIssuer ? [card.name, card.issuer] : [card.name]) {
      if (!alias?.trim()) continue;
      const key = escapeAccount(alias);
      const match = new RegExp(`(?:^|[^a-z0-9])(${key})(?=$|[^a-z0-9])`).exec(text);
      if (match) matches.push({ card, index: match.index + match[0].length - match[1].length, length: match[1].length });
    }
  }
  matches.sort((a, b) => b.length - a.length);
  const first = matches[0];
  return first && !matches.some((m) => m.length === first.length && m.card.id !== first.card.id) ? first : null;
}

// Las notificaciones abrevian la tarjeta: «T.Cred *1234», «Tarjeta de Crédito terminada en 1234»
const BANK_CREDIT_WORDS = /\b(?:tarjeta\s+(?:de\s+)?credito|t\.?\s*(?:de\s+)?cred(?:ito)?|tc)\b/;
const BANK_CARD_DIGITS = /(?:\*|(?<!x)x{2,}|\bterminad[ao]\s+en|\btermina\s+en|\bfinalizad[ao]\s+en|\bfinal)\s*(\d{4})\b/;
// La frase completa de la tarjeta, para que no se tome como el comercio
const BANK_CARD_PHRASE = /\b(?:tarjeta\s+(?:de\s+)?credito|t\.?\s*(?:de\s+)?cred(?:ito)?|tc)\b(?:\s*(?:terminad[ao]\s+en|termina\s+en|finalizad[ao]\s+en|final)\s*\d{4}\b)?/g;
// «Pagaste $200.000 a tu T.Cred», «Abono a tu tarjeta de crédito»; «con tu T.Cred» es una compra
const BANK_CARD_PAYMENT = /\b(?:pago|pagaste|abono|abonaste)\b(?:(?!\b(?:pago|pagaste|abono|abonaste)\b)[^;\n]){0,120}\b(?:a|de)\s+(?:(?:tu|su|la)\s+)?(?:tarjeta|t\.?\s*cred|tc)\b/;

export const BANK_PACKAGES = {
  'com.bancolombia.aplicacionmovil': 'Bancolombia',
  'com.bancolombia.apppersonas': 'Bancolombia',
  'com.todo1.mobile': 'Bancolombia',
  'com.nequi.mobileapp': 'Nequi',
  'com.daviplata': 'Daviplata',
  'com.davivienda.daviplata': 'Daviplata',
  'com.davivienda.daviplataapp': 'Daviplata',
  'com.davivienda.daviviendaapp': 'Davivienda',
  'com.nu.production': 'Nu',
  'com.lulobank.app': 'Lulo',
  'com.bbva.nxt_colombia': 'BBVA',
  'co.com.bbva.mb': 'BBVA',
  'com.grability.rappi': 'Rappi',
  'com.rappi.rappipay': 'Rappi',
  'com.rappipay': 'RappiPay',
  'co.com.scotiabankcolpatria.movil': 'Colpatria',
  'com.scotiabank.colpatria': 'Colpatria',
  'com.bancodebogota.bancamovil': 'Banco de Bogota',
  'com.dale.app': 'Dale',
  'com.movii.app': 'Movii',
};

// Dinero propio que sale o entra de una cuenta (transferencias, retiros, pagos de facturas, débito): nunca es una compra con tarjeta
const BANK_OWN_MONEY = /\b(?:transferi|transferiste|transferencia|enviaste|envio|retiraste|retiro|retire|cajero|consignaste|consignacion|factura|servicios?|desde\s+(?:tu|su)\s+(?:cuenta|cta)|cta|ahorros|corriente|debito|t\.?\s*(?:de\s+)?deb(?:ito)?)\b/;
// Solo una compra explícita permite deducir la tarjeta a partir de la app o el título de la notificación
const BANK_PURCHASE = /\b(?:compra|compraste|compras)\b/;
// Un monto escrito como en las notificaciones: «$24.500», «COP 45.900», «1.200.000», «20 mil»
const MONEY_AMOUNT = /\$\s?\d|\b(?:cop|usd|eur)\s?\$?\s?\d|\d\s?(?:cop|usd|pesos)\b|\b\d{1,3}(?:[.,]\d{3})+\b|\b\d+\s?(?:mil|millones?|lucas|palos?)\b/;

/** Indica si el texto contiene algo que parezca un monto de dinero (sirve para descartar códigos y avisos sin cifra). */
const APPROVED_AMOUNT = /(\b(?:pago\s+aprobado|compra\s+aprobada)\s+por\s+)(\d{1,12})(?=\s+(?:en|a|el)\b|[.!]?\s*$)/i;

export function hasMoneyAmount(text) {
  const notice = norm(String(text || ''));
  return MONEY_AMOUNT.test(notice) || APPROVED_AMOUNT.test(notice);
}

export function resolveBankHint(title = '', packageName = '') {
  const pkgKey = String(packageName || '').trim().toLowerCase();
  const pkgBank = BANK_PACKAGES[pkgKey] || '';
  return [title, pkgBank].map((s) => String(s || '').trim()).filter(Boolean).join(' ');
}

/** Identifica la tarjeta de crédito de una notificación: por sus últimos 4 dígitos, su nombre o banco, o la única tarjeta. */
function detectBankCredit(full, accounts, hintText = '') {
  const combined = hintText ? `${full} ${norm(hintText)}` : full;
  const marker = BANK_CREDIT_WORDS.exec(combined);
  const cards = accounts.filter((a) => a.type === 'credito');
  const masked = BANK_CARD_DIGITS.exec(combined);
  if (!marker && !(masked && BANK_PURCHASE.test(full) && !BANK_OWN_MONEY.test(full)
    && (cards.some((c) => c.last4 === masked[1]) || creditChoice(norm(hintText), cards, true)))) return null;
  const digits = (marker && BANK_CARD_DIGITS.exec(combined.slice(marker.index)))?.[1] || masked?.[1];
  const matches = digits ? cards.filter((c) => c.last4 === digits) : cards;
  const card = matches.length === 1 ? matches[0] : creditChoice(combined, matches, true)?.card;
  const payingCard = !/\bcompra/.test(full) && BANK_CARD_PAYMENT.test(full);
  const source = payingCard ? detectAccount(combined, accounts.filter((a) => a.type !== 'credito')) : null;
  return { card, source, payingCard, digits };
}

function detectCredit(n, accounts) {
  const cards = accounts.filter((a) => a.type === 'credito');
  const marker = CREDIT_WORDS.exec(n);
  const from = /\b(?:desde|de la cuenta\s+de|con dinero de)\s*/.exec(n);
  const target = from && marker && from.index > marker.index ? n.slice(0, from.index) : n;
  const choice = creditChoice(marker ? target.slice(marker.index) : target, cards, Boolean(marker));
  const cardStart = marker?.index ?? choice?.index ?? 0;
  const beforeCard = target.slice(0, cardStart);
  const connectors = [...target.matchAll(/\b(?:con|usando)\s+(?:(?:la|mi|una)\s+)?/g)];
  const purchaseWith = connectors.findLast((match) => {
    const end = match.index + match[0].length;
    return end === cardStart || (!marker && end < cardStart && /^tarjeta\s+$/.test(target.slice(end, cardStart)));
  });
  if (!marker && !choice) return null;
  const directedPayment = /\b(?:a\s+(?:(?:la|mi)\s+)?|(?:la|mi)\s+)\s*(?=(?:tarjeta|t\.?\s|tc)\b)/.test(target)
    || (marker ? /\b(?:pague|page|pago|pagar|pagaste)\s+$/.test(beforeCard) : /\ba\s+(?:mi\s+|la\s+)?$/.test(beforeCard));
  const payingCard = !purchaseWith && PAYMENT_WORDS.test(n) && (directedPayment || ABONO_WORDS.test(n) || Boolean(from));
  if (!marker && !purchaseWith && !payingCard) return null;
  const card = choice?.card || (!choice && marker && cards.length === 1 && !target.slice(marker.index + marker[0].length).trim() ? cards[0] : null);
  const withSource = payingCard ? connectors.find((match) => match.index > cardStart) : null;
  const accountText = from ? n.slice(from.index + from[0].length)
    : withSource ? target.slice(withSource.index + withSource[0].length) : '';
  const cash = accounts.filter((a) => a.type !== 'credito');
  const source = accountText ? detectAccount(accountText, cash)
    : payingCard ? cash.map((a) => ({
        accountId: a.id,
        match: new RegExp(`\\bde\\s+(?:mi\\s+)?${escapeAccount(a.name)}(?=$|[^a-z0-9])`).exec(beforeCard),
      })).filter((a) => a.match).sort((a, b) => b.match[0].length - a.match[0].length)[0] : null;
  const start = purchaseWith?.index ?? cardStart;
  const end = choice ? (marker?.index || 0) + choice.index + choice.length : marker.index + marker[0].length;
  return { card, source, payingCard, start, end };
}

export function mentionsCredit(text, accounts = [], bank = false) {
  const n = norm(text);
  if (bank) return BANK_CREDIT_WORDS.test(n);
  return CREDIT_WORDS.test(n) || accounts.some((a) => a.type === 'credito'
    && new RegExp(`(?:^|[^a-z0-9])${escapeAccount(a.name)}(?=$|[^a-z0-9])`).test(n));
}

function detectTransferAccounts(n, accounts, rawText = n) {
  const list = Array.isArray(accounts) ? accounts : [];
  const sorted = list
    .filter((a) => a?.id && a?.name?.trim())
    .map((a) => ({ id: a.id, name: a.name, key: norm(a.name).trim() }))
    .filter((a) => a.key)
    .sort((a, b) => b.key.length - a.key.length);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let from = null;
  let to = null;
  for (const acc of sorted) {
    if (!from) {
      const m = n.match(new RegExp(`\\b(?:de|desde)\\s+(?:(?:la|mi|tu|su)\\s+cuenta\\s+(?:de\\s+)?|mi\\s+)?${escRe(acc.key)}\\b`));
      if (m) from = { ...acc, start: m.index, end: m.index + m[0].length };
    }
    if (!to) {
      const m = n.match(new RegExp(`\\b(?:a|al|hacia|para)\\s+(?:(?:la|mi|tu|su)\\s+cuenta\\s+(?:de\\s+)?|mi\\s+)?${escRe(acc.key)}\\b`));
      if (m) to = { ...acc, start: m.index, end: m.index + m[0].length };
      if (m && from?.id === to.id && from.start >= to.start && from.end <= to.end) from = null;
    }
  }
  if (to && from?.id !== to.id) return { from, to };
  // Destino por nombre (ej. "a bolsillo de ahorros en bancolombia" o "al bolsillo viaje")
  if (!from) {
    for (const acc of sorted) {
      const m = n.match(new RegExp(`\\b(?:en|de|desde)\\s+(?:la\\s+cuenta\\s+(?:de\\s+)?|mi\\s+)?${escRe(acc.key)}\\b`));
      if (m) { from = { ...acc, start: m.index, end: m.index + m[0].length }; break; }
    }
  }
  const nWithoutFrom = from ? blank(n, from.start, from.end) : n;
  const destMatch = nWithoutFrom.match(/\b(?:a|al|hacia|para)\s+(?:la\s+cuenta\s+(?:de\s+)?|mi\s+|un\s+|una\s+|el\s+|la\s+)?([a-z0-9][a-z0-9 ]{1,38}?)(?=\s+(?:en|desde|por)\b|\s*[.,;]|\s*$)/);
  if (destMatch) {
    // Solo un bolsillo o subcuenta nombrado es un destino nuevo; «a Juan» o «para el almuerzo» son gastos
    if (!/^(?:bolsillo|alcancia|subcuenta)\b/.test(destMatch[1])) return null;
    const rawDest = rawText.slice(destMatch.index + destMatch[0].length - destMatch[1].length, destMatch.index + destMatch[0].length).trim();
    const toName = rawDest ? rawDest[0].toUpperCase() + rawDest.slice(1) : '';
    const toEnd = destMatch.index + destMatch[0].length;
    if (toName) {
      const existing = sorted.find((a) => a.key === norm(toName).trim());
      if (existing && (!from || existing.id !== from.id)) {
        return { from, to: { ...existing, start: destMatch.index, end: toEnd } };
      }
      return { from, to: { id: '', name: toName, isNew: true, start: destMatch.index, end: toEnd } };
    }
  }
  return null;
}

function parseSegment(seg, ctx) {
  const s = seg;
  let n = normAligned(s);
  const cuts = [];
  const cut = (a, b) => { cuts.push([a, b]); n = blank(n, a, b); };

  const tags = [];
  const term = n.match(/\b(?:a|en)\s+(\d+)\s+cuotas?\b/);
  if (term) cut(term.index, term.index + term[0].length);
  for (const m of s.matchAll(/#([\p{L}\d_-]+)/gu)) { tags.push(m[1].toLowerCase()); cut(m.index, m.index + m[0].length); }
  for (const m of n.matchAll(/(?<!\*)\*+\s?\d+|\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:am|pm|a\.\s?m\.|p\.\s?m\.))?/g)) cut(m.index, m.index + m[0].length);
  if (ctx.bank) {
    // En notificaciones bancarias ignora menciones de saldo restante ("Tu saldo disponible es $180.000")
    for (const m of n.matchAll(/\b(?:tu\s+|su\s+|nuevo\s+)?saldo(?:\s+(?:actual|disponible|total|nuevo|final|restante))?\s*(?:es(?:\s+de)?|:)?\s*(?:\$|€)?\s*\d[\d.,]*(?:\s*(?:mil|millon|millones|k|m|cop|usd|eur|pesos))?/g)) {
      cut(m.index, m.index + m[0].length);
    }
  }

  const d = detectDate(n, ctx.today);
  if (d) { ctx.date = d.date; cut(d.start, d.end); }

  const amounts = findAmounts(n).map((a) => {
    const before = n.slice(Math.max(0, a.start - 40), a.start);
    const isBalance = ctx.bank && /\b(?:saldo|disponible|cupo)\b[^.;]*$/.test(before);
    return { ...a, score: isBalance ? a.score - 4 : a.score };
  })
    // Los bancos siempre escriben los montos grandes con separadores o «$»: un número suelto de 7 o más cifras
    // («Inquietudes al 6045109095») es un teléfono, una cuenta o una referencia, nunca el valor del movimiento
    .filter((a) => !(ctx.bank && a.bare && a.digits >= 7))
    .sort((a, b) => b.score - a.score || (ctx.bank ? a.start - b.start : b.value - a.value));
  if (!amounts.length) return null;
  const am = amounts[0];
  cut(am.start, am.end);

  const full = norm(s);
  if (ctx.bank && !BANK_MONEY_RE.test(full)) return null;

  const credit = ctx.bank ? detectBankCredit(full, ctx.accounts, ctx.hint) : detectCredit(n, ctx.accounts);
  if (credit?.payingCard) {
    return {
      type: 'transfer', creditAction: 'payment', amount: Math.round(am.value * 100) / 100,
      currency: am.currency || credit.card?.currency || null,
      fromAccountId: credit.source?.accountId || '', toAccountId: credit.card?.id || '',
      description: credit.card ? `Abono a ${credit.card.name}` : 'Abono a tarjeta de crédito',
      ...(credit.digits && !credit.card ? { cardLast4: credit.digits } : {}),
      category: '', date: ctx.date, tags,
    };
  }
  const transferVerb = ctx.bank ? BANK_TRANSFER : TRANSFER_RE;
  const transfer = !credit && transferVerb.test(full)
    ? detectTransferAccounts(n, ctx.bank ? ctx.accounts.filter((a) => a.type !== 'credito') : ctx.accounts, s) : null;
  if (ctx.bank && transfer?.to.id && !transfer.from && /\b(?:a|hacia) (?:tu|mi|su) cuenta\b/.test(full)) {
    const source = detectAccount(ctx.hint, ctx.accounts.filter((a) => a.type !== 'credito'));
    if (source) transfer.from = { id: source.accountId, name: source.account };
  }
  if (transfer && (!ctx.bank || (transfer.from && transfer.to.id && transfer.from.id !== transfer.to.id))) {
    if (transfer.from?.start !== undefined) cut(transfer.from.start, transfer.from.end);
    if (transfer.to) cut(transfer.to.start, transfer.to.end);
    let raw = '';
    let pos = 0;
    for (const [a, b] of cuts.sort((x, y) => x[0] - y[0])) { if (a > pos) raw += s.slice(pos, a) + ' '; pos = Math.max(pos, b); }
    raw += s.slice(pos);
    const description = cleanDescription(raw)
      || (transfer.from ? `Transferencia de ${transfer.from.name} a ${transfer.to.name}` : `Transferencia a ${transfer.to.name}`);
    return {
      type: 'transfer',
      amount: Math.round(am.value * 100) / 100,
      currency: am.currency,
      fromAccountId: transfer.from ? transfer.from.id : '',
      toAccountId: transfer.to.id || '',
      ...(transfer.to.isNew ? { toAccountName: transfer.to.name } : {}),
      description,
      category: '',
      date: ctx.date,
      tags,
    };
  }

  let acc = credit ? null : detectAccount(n, ctx.accounts);
  if (!credit && !acc && ctx.bank && ctx.hint) {
    // La app o el título dicen el banco, no el producto. Primero se busca una cuenta con saldo de ese banco.
    // Una tarjeta de crédito solo se deduce ante una compra explícita: un ingreso, una transferencia, un retiro
    // o el pago de una factura mueven dinero de una cuenta, aunque el banco también emita la tarjeta.
    const hintNorm = norm(ctx.hint);
    const cash = ctx.accounts.filter((a) => a.type !== 'credito');
    acc = detectAccount(hintNorm, cash);
    const cardAllowed = !INCOME_RE.test(full) && !BANK_OWN_MONEY.test(full) && BANK_PURCHASE.test(full);
    if (!acc && cardAllowed) {
      const cards = ctx.accounts.filter((a) => a.type === 'credito');
      const cardMatch = creditChoice(hintNorm, cards, true)?.card;
      const byIssuer = cards.filter((a) => a.issuer && new RegExp(`(?:^|[^a-z0-9])${escapeAccount(a.issuer)}(?=$|[^a-z0-9])`).test(hintNorm));
      const matched = cardMatch || (byIssuer.length === 1 ? byIssuer[0] : null);
      if (matched) acc = { accountId: matched.id, account: matched.name };
    }
  }
  const genericCard = ctx.cardChoices && !acc && !credit && /\b(?:con|usando)\s+(?:(?:la|mi|una)\s+)?tarjeta\b(?!\s+(?:de\s+)?debito)/.exec(n);
  if (genericCard) cut(genericCard.index, genericCard.index + genericCard[0].length);
  if (credit && ctx.bank) for (const m of n.matchAll(BANK_CARD_PHRASE)) cut(m.index, m.index + m[0].length);
  else if (credit && credit.start !== undefined) cut(credit.start, credit.end);
  else if (acc && acc.start !== undefined && !ctx.bank) cut(acc.start, acc.end);

  const type = INCOME_RE.test(full) ? 'income' : 'expense';

  let description = '';
  if (ctx.bank) {
    // El comercio puede traer «*» del adquirente: «RAPPI COLOMBIA*DL»
    const m = n.match(/\b(?:en|a|de)\s+([a-z0-9&.'* -]{2,40}?)(?=\s+(?:con|desde|el|en|por|a las|tu|su|ref|referencia|desde)\b|\s*[.,;]|\s*$)/);
    if (m && m[1].trim() && !/^(tu|su|la|el)\b/.test(m[1])) {
      const a = m.index + m[0].length - m[1].length;
      description = cleanDescription(s.slice(a, a + m[1].length));
    }
  }
  if (!description) {
    let raw = '';
    let pos = 0;
    for (const [a, b] of cuts.sort((x, y) => x[0] - y[0])) { if (a > pos) raw += s.slice(pos, a) + ' '; pos = Math.max(pos, b); }
    raw += s.slice(pos);
    description = cleanDescription(raw);
  }
  const category = categorize(description + ' ' + s, type);
  const card = credit?.card || (acc && ctx.accounts.find((a) => a.id === acc.accountId && a.type === 'credito'));
  const installmentsWithoutAccount = ctx.cardChoices && term && !acc && !/\bdebito\b/.test(full);
  const purchase = Boolean(credit || (type === 'expense' && (card || genericCard || installmentsWithoutAccount)));
  return {
    type,
    amount: Math.round(am.value * 100) / 100,
    currency: am.currency || card?.currency || null,
    description: description || category,
    category,
    date: ctx.date,
    tags,
    ...(purchase ? { creditAction: 'purchase', accountId: card?.id || '' } : acc ? { accountId: acc.accountId, account: acc.account } : {}),
    ...(credit?.digits && !card ? { cardLast4: credit.digits } : {}),
    ...(term && purchase ? { installments: Number(term[1]) } : {}),
  };
}

/**
 * Convierte texto libre en una lista de movimientos.
 * @param {string} text
 * @param {{today?: Date, bank?: boolean, title?: string, packageName?: string, accounts?: Array<{id: string, name: string}>}} opts  bank=true para notificaciones bancarias
 */
export function parseText(text, opts = {}) {
  const today = opts.today || new Date();
  const hint = resolveBankHint(opts.title, opts.packageName);
  const ctx = { today, date: isoDate(today), bank: !!opts.bank, hint, accounts: opts.accounts || [], cardChoices: opts.cardChoices };
  const s = replaceNumberWords(String(text || '').normalize('NFC').trim());
  if (!s || (ctx.bank && isUnconfirmedBankNotice(opts.title, s))) return [];
  const segments = ctx.bank ? [s.replace(APPROVED_AMOUNT, (_, prefix, amount) => prefix + '$' + amount)] : segment(s);
  return segments.map((seg) => parseSegment(seg, ctx)).filter(Boolean);
}

/** Vincula un pago declarado en texto con un único recordatorio. */
export function parseRecurringPayment(text, { recurring = [], today = new Date() } = {}) {
  if (!recurring.length) return null;
  let input = norm(replaceNumberWords(text.trim()));
  if (/[¿?]/.test(input) && !/^¿?(?:puedes|podrias)\s+(?:registrar|anotar|guardar|marcar)\b/.test(input)) return null;
  const date = detectDate(input, today);
  if (date) input = blank(input, date.start, date.end);
  input = input.replace(/^[¿¡,. \s]+|[?!.,\s]+$/g, '')
    .replace(/^(?:por favor[,\s]+)?(?:(?:puedes|podrias)\s+)?(?:(?:registra|anota|guarda)(?:r|me)?\s+(?:que\s+)?)?/, '');
  const paid = /^(?:ya\s+)?(?:le\s+)?(?:pague|he pagado|pagad[oa]|quedo pagad[oa]|registre el pago de|marca(?:r)? como pagad[oa])\s+(.+)$/.exec(input)
    || /^(?:marca|marcar)\s+(.+?)\s+como pagad[oa]$/.exec(input);
  if (!paid) return null;

  const nameKey = (value) => norm(value).replace(/\b(?:a|al|de|del|el|la|los|las|mi|un|una|plan|servicio|recurrente|factura|pago|recibo|suscripcion|por|en|con)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const expenses = recurring.filter((rule) => rule.type !== 'income');
  const target = paid[1].trim();
  const exact = expenses.filter((rule) => norm(rule.description).trim() === target);
  const targetKey = nameKey(target);
  let amount;
  let candidates = exact.length ? exact : expenses.filter((rule) => targetKey && nameKey(rule.description) === targetKey);
  if (!candidates.length) {
    const amounts = findAmounts(target);
    if (amounts.length > 1) return null;
    [amount] = amounts;
    const key = nameKey(amount ? blank(target, amount.start, amount.end) : target);
    if (!key) return null;
    const words = key.split(' ');
    candidates = expenses.filter((rule) => words.every((word) => nameKey(rule.description).split(' ').includes(word)));
  }
  if (!candidates.length) return null;
  if (candidates.length > 1) return { error: 'Hay varios recurrentes que coinciden. Indica el nombre completo: ' + candidates.map((r) => r.description).join(', ') + '.' };
  const [rule] = candidates;
  const currentDate = isoDate(today);
  if (!rule.active) return { error: '«' + rule.description + '» está en pausa. Reanúdalo antes de registrar el pago.' };
  if (rule.nextDate > currentDate) return { error: '«' + rule.description + '» tiene su próximo pago para el ' + rule.nextDate + '. Puedes registrarlo a partir de esa fecha.' };
  if (date?.date > currentDate) return { error: 'La fecha del pago debe ser hoy o anterior.' };
  return { item: {
    type: 'expense', recurringId: rule.id, recurringDueDate: rule.nextDate, description: rule.description,
    category: rule.category, accountId: rule.accountId ?? null, currency: amount?.currency || rule.currency,
    amount: amount ? Math.round(amount.value * 100) / 100 : rule.amount, date: date?.date || currentDate,
  } };
}
