// Векторные контуры точно извлечены из design/Frame 193-2.pdf.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public/assets');
const paths = JSON.parse(fs.readFileSync(path.join(root, 'scripts/logo-paths.json'), 'utf8'));
const svg = (box, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" role="img" aria-label="Alternate Launcher">\n${body.join('\n')}\n</svg>\n`;
fs.writeFileSync(path.join(out, 'logo-mark.svg'), svg('873 633 298 261', paths.mark));
fs.writeFileSync(path.join(out, 'logo.svg'), svg('873 633 1157 261', [...paths.mark, ...paths.word]));
fs.writeFileSync(path.join(out, 'logo-full.svg'), svg('873 633 1157 261', [...paths.mark, ...paths.word]));
fs.writeFileSync(path.join(root, 'desktop/splash-mark.svg'), svg('873 633 298 261', paths.mark));
console.log('Логотипы из Frame 193-2.pdf обновлены');
