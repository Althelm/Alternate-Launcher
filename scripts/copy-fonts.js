// Копирует woff2 из @fontsource-* в public/fonts и генерирует public/css/fonts.css
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONTS_DIR = path.join(ROOT, 'public', 'fonts');
const CSS_DIR = path.join(ROOT, 'public', 'css');
fs.mkdirSync(FONTS_DIR, { recursive: true });

const PLAN = [['onest', [400, 500, 600, 700, 800]]];

let css = '/* Сгенерировано scripts/copy-fonts.js — локальные шрифты (офлайн-дружелюбные) */\n';

for (const [pkg, weights] of PLAN) {
  for (const w of weights) {
    const src = path.join(ROOT, 'node_modules', '@fontsource', pkg, `${w}.css`);
    if (!fs.existsSync(src)) { console.warn('нет css:', src); continue; }
    let text = fs.readFileSync(src, 'utf8');
    // собираем только latin и cyrillic (без latin-ext/cyrillic-ext/greek)
    const blocks = text.split('@font-face').slice(1).map((b) => '@font-face' + b.slice(0, b.indexOf('}') + 1));
    for (const block of blocks) {
      const m = /url\(\.\/files\/([^)]+)\)/.exec(block);
      if (!m) continue;
      const file = m[1];
      if (!/(latin|cyrillic)-\d+-normal\.woff2$/.test(file) || /-ext-/.test(file)) continue;
      const from = path.join(ROOT, 'node_modules', '@fontsource', pkg, 'files', file);
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(FONTS_DIR, file));
      css += block.replace(`url(./files/${file})`, `url(/fonts/${file})`).replace(/, url\(\.\/files\/[^)]+\.woff\) format\('woff'\)/g, '') + '\n';
    }
  }
}

fs.writeFileSync(path.join(CSS_DIR, 'fonts.css'), css);
fs.copyFileSync(path.join(ROOT, 'node_modules', '@fontsource', 'onest', 'LICENSE'), path.join(FONTS_DIR, 'ONEST-LICENSE.txt'));
const count = fs.readdirSync(FONTS_DIR).length;
console.log(`шрифтов скопировано: ${count}, css: public/css/fonts.css`);
