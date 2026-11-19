// Copia las librerías del rediseño a public/vendor para servirlas sin CDN y guardarlas en el service worker.
// Uso: npm run vendor (después de npm install). Los archivos generados se publican junto con la app.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MODULES = path.join(ROOT, 'node_modules');
const OUT = path.join(ROOT, 'public', 'vendor');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'number-flow'), { recursive: true });

const copy = (from, to) => fs.copyFileSync(path.join(MODULES, from), path.join(OUT, to));

// Open Props: solo las escalas que usa la hoja de estilos (curvas, sombras y duraciones).
const css = ['easings', 'shadows', 'durations']
  .map((name) => fs.readFileSync(path.join(MODULES, 'open-props', `${name}.min.css`), 'utf8'))
  .join('\n');
fs.writeFileSync(path.join(OUT, 'open-props.css'), `/* Open Props (MIT) · easings, shadows, durations */\n${css}\n`);

copy('motion/dist/motion.js', 'motion.js');
copy('chart.js/dist/chart.umd.min.js', 'chart.js');
copy('@formkit/auto-animate/index.mjs', 'auto-animate.js');

// NumberFlow es un módulo ES con varios archivos; esm-env se reemplaza por su valor en el navegador.
for (const file of fs.readdirSync(path.join(MODULES, 'number-flow', 'dist'))) {
  if (!file.endsWith('.mjs')) continue;
  const code = fs.readFileSync(path.join(MODULES, 'number-flow', 'dist', file), 'utf8')
    .replace(/from\s*"esm-env"/g, 'from "../esm-env.js"');
  fs.writeFileSync(path.join(OUT, 'number-flow', file), code);
}
fs.writeFileSync(path.join(OUT, 'esm-env.js'), 'export const BROWSER = true;\nexport const DEV = false;\nexport const NODE = false;\n');

// Lucide: se genera un módulo pequeño con los íconos que usa la app, ya convertidos a SVG.
const ICONS = {
  home: 'house', list: 'list', plan: 'target', chat: 'message-circle', users: 'users', settings: 'settings',
  plus: 'plus', mic: 'mic', close: 'x', chev: 'chevron-down', back: 'chevron-left', next: 'chevron-right',
  trash: 'trash', pause: 'pause', play: 'play', link: 'link', receipt: 'receipt', check: 'check',
  user: 'circle-user', logout: 'log-out', repeat: 'repeat', wallet: 'wallet', bank: 'landmark', card: 'credit-card',
  eye: 'eye', eyeOff: 'eye-off', pencil: 'pencil', note: 'sticky-note', spark: 'sparkles', send: 'send-horizontal',
  trendSpark: 'chart-line', trendUp: 'trending-up', trendDown: 'trending-down', calendar: 'calendar',
  search: 'search', tag: 'tag', sliders: 'sliders-horizontal', clock: 'clock', target: 'target', shield: 'shield',
  analytics: 'chart-pie', more: 'layout-grid', warning: 'triangle-exclamation-point', error: 'circle-exclamation-point',
  success: 'circle-check', info: 'info', undo: 'undo-2', offline: 'wifi-off', refresh: 'refresh-cw', bot: 'bot',
  transfer: 'arrow-right-left', piggy: 'piggy-bank', banknote: 'banknote', coins: 'coins', download: 'download',
  upload: 'upload', database: 'database', key: 'key-round', phone: 'smartphone', file: 'file-text',
  palette: 'palette', theme: 'sun-moon', copy: 'copy', inbox: 'inbox', arrow: 'arrow-right', bell: 'bell',
  shieldCheck: 'shield-check', bars: 'chart-column', star: 'star', handCoins: 'hand-coins',
  // Categorías
  utensils: 'utensils', cart: 'shopping-cart', car: 'car', bolt: 'zap', health: 'heart-pulse', movie: 'clapperboard',
  bag: 'shopping-bag', book: 'book-open', plane: 'plane', paw: 'paw-print', gift: 'gift', box: 'package',
  briefcase: 'briefcase', laptop: 'laptop', dollar: 'circle-dollar-sign', days: 'calendar-days',
};

const attr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const toSvg = (node) => node.map(([tag, attrs]) =>
  `<${tag} ${Object.entries(attrs).filter(([key]) => key !== 'key').map(([key, value]) => `${key}="${attr(value)}"`).join(' ')}/>`).join('');

const lines = [];
for (const [key, file] of Object.entries(ICONS)) {
  const source = path.join(MODULES, 'lucide', 'dist', 'esm', 'icons', `${file}.mjs`);
  if (!fs.existsSync(source)) throw new Error(`Lucide no tiene el ícono «${file}»`);
  const { default: node } = await import(pathToFileURL(source).href);
  lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(toSvg(node))},`);
}
fs.writeFileSync(path.join(OUT, 'icons.js'),
  `// Íconos de Lucide (ISC), generados por scripts/vendor.mjs. No editar a mano.\nexport const ICONS = {\n${lines.join('\n')}\n};\n`);

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.push('/' + path.relative(path.join(ROOT, 'public'), full).split(path.sep).join('/'));
  }
})(OUT);
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(files.sort(), null, 2) + '\n');
console.log(`Listo: ${files.length} archivos en public/vendor`);
