// Пакует public/ в server/embedded-public.js (base64-карта) — для EXE без файловой системы.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'public');
const OUT = path.join(ROOT, 'server', 'embedded-public.js');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

function walk(dir, base = dir) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) out.push(...walk(p, base));
    else out.push({ rel: '/' + path.relative(base, p).split(path.sep).join('/'), p });
  }
  return out;
}

const files = walk(PUB);
let total = 0;
const entries = files.map(({ rel, p }) => {
  const buf = fs.readFileSync(p);
  total += buf.length;
  const t = MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
  return `  ${JSON.stringify(rel)}: { t: ${JSON.stringify(t)}, d: ${JSON.stringify(buf.toString('base64'))} }`;
});

const src = `// Сгенерировано scripts/embed-public.js — НЕ редактировать вручную.
export const EMBEDDED = {
${entries.join(',\n')}
};
`;
fs.writeFileSync(OUT, src);
console.log(`embedded-public.js: ${files.length} файлов, ${(total / 1024).toFixed(0)} КБ (${(src.length / 1024).toFixed(0)} КБ base64)`);
