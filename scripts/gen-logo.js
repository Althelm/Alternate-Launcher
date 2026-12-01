// Генерирует логотипы из точной векторной геометрии, извлечённой из
// design/ALTlauncher.pdf (scripts/logo-paths.json → scripts/extract-logo-pdf.py).
//   public/assets/logo.svg       — прозрачный фон (для интерфейса)
//   public/assets/logo-full.svg  — на фирменном синем поле (#00A9FE)
//   public/assets/logo-mark.svg  — только знак «A»
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'assets');
fs.mkdirSync(OUT, { recursive: true });

const L = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'logo-paths.json'), 'utf8'));
const vb = (b) => `${b[0]} ${b[1]} ${b[2]} ${b[3]}`;

function svg(box, body, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb(box)}" role="img" aria-label="${label}">
  <title>${label}</title>
${body}
</svg>
`;
}

const markBody = L.mark.join('\n');
const fullBody = [L.bg, ...L.mark, ...L.word].join('\n');
const wordBody = [...L.mark, ...L.word].join('\n');

fs.writeFileSync(path.join(OUT, 'logo.svg'), svg(L.boxes.full, wordBody, 'Alternate Launcher'));
fs.writeFileSync(path.join(OUT, 'logo-full.svg'), svg(L.boxes.full, fullBody, 'Alternate Launcher'));
fs.writeFileSync(path.join(OUT, 'logo-mark.svg'), svg(L.boxes.mark, markBody, 'Alternate Launcher mark'));

// data-URI для favicon (знак на синем поле)
const fav = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='${vb(L.boxes.mark)}'>` +
  `<rect x='${L.boxes.mark[0]}' y='${L.boxes.mark[1]}' width='${L.boxes.mark[2]}' height='${L.boxes.mark[3]}' fill='#00A9fe'/>` +
  L.mark.join('') + '</svg>';
const favUri = 'data:image/svg+xml,' + encodeURIComponent(fav).replace(/'/g, '%27');
fs.writeFileSync(path.join(ROOT, 'scripts', 'favicon-uri.txt'), favUri);
console.log('logo.svg, logo-full.svg, logo-mark.svg, favicon-uri.txt записаны');
