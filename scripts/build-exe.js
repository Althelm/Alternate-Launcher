// Сборка исполняемого файла: bun build --compile.
//   node scripts/build-exe.js          → dist/AlternateLauncher.exe (Windows x64)
//   node scripts/build-exe.js linux    → dist/alternate-launcher   (Linux x64, для проверки)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const plat = process.argv[2] || 'windows';

function findBun() {
  const cands = [
    path.join(ROOT, 'node_modules', '.bin', 'bun'),
    path.join(ROOT, 'node_modules', '@oven', 'bun-linux-x64', 'bin', 'bun'),
  ];
  for (const c of cands) if (fs.existsSync(c)) return c;
  return 'bun';
}

const isWin = plat === 'windows';
const target = isWin ? 'bun-windows-x64' : 'bun-linux-x64';
const out = isWin
  ? path.join(ROOT, 'dist', 'AlternateLauncher.exe')
  : path.join(ROOT, 'dist', 'alternate-launcher');

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });

const bun = findBun();
console.log(`bun: ${bun}\ntarget: ${target}\n→ ${path.relative(ROOT, out)}`);

const r = spawnSync(bun, [
  'build', path.join(ROOT, 'server', 'bundle-entry.js'),
  '--compile', `--target=${target}`, '--minify',
  `--outfile=${out}`,
], { stdio: 'inherit', cwd: ROOT });

if (r.status !== 0) { console.error('bun build failed', r.status); process.exit(r.status || 1); }

if (isWin) {
  const p = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'pe-subsystem.js'), out], { stdio: 'inherit' });
  if (p.status !== 0) process.exit(p.status || 1);
}

const st = fs.statSync(out);
console.log(`OK: ${path.relative(ROOT, out)} — ${(st.size / 1024 / 1024).toFixed(1)} МБ`);
