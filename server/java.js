// Встроенная Java: скан установленных сборок, распаковка zip/tar.gz (Adoptium Temurin).
// Архивы скачивает сервер, проверяя SHA-256 перед распаковкой.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import AdmZip from 'adm-zip';
import { DATA, parseJavaMajor } from './util.js';

export const JAVA_DIR = path.join(DATA, 'java');
fs.mkdirSync(JAVA_DIR, { recursive: true });

const BIN = process.platform === 'win32' ? 'java.exe' : 'java';

/** Ищет bin/java внутри распакованной JDK (учитывает вложенную папку и macOS .app). */
export function findBin(root) {
  const direct = path.join(root, 'bin', BIN);
  if (fs.existsSync(direct)) return direct;
  let entries = [];
  try { entries = fs.readdirSync(root); } catch { return null; }
  for (const e of entries) {
    const c = path.join(root, e, 'bin', BIN);
    if (fs.existsSync(c)) return c;
    const m = path.join(root, e, 'Contents', 'Home', 'bin', BIN);
    if (fs.existsSync(m)) return m;
  }
  // глубже (максимум 2 уровня)
  for (const e of entries) {
    const sub = path.join(root, e);
    try {
      if (!fs.statSync(sub).isDirectory()) continue;
      for (const e2 of fs.readdirSync(sub)) {
        const c = path.join(sub, e2, 'bin', BIN);
        if (fs.existsSync(c)) return c;
      }
    } catch { /* skip */ }
  }
  return null;
}

export function majorOf(bin) {
  try {
    const r = spawnSync(bin, ['-version'], { encoding: 'utf8', timeout: 6000, windowsHide: true });
    const text = (r.stderr || '') + (r.stdout || '');
    if (r.error || r.status !== 0 || !/version/.test(text)) return 0;
    return parseJavaMajor(text);
  } catch { return 0; }
}

let scanCache = { at: 0, list: null };

/** Все сборки Java, лежащие в DATA/java/. */
export function bundledJavas(force = false) {
  if (!force && scanCache.list && Date.now() - scanCache.at < 5000) return scanCache.list;
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(JAVA_DIR); } catch { dirs = []; }
  for (const d of dirs) {
    const root = path.join(JAVA_DIR, d);
    const bin = findBin(root);
    if (!bin) continue;
    const major = majorOf(bin);
    if (!major) continue;
    out.push({ dir: d, path: bin, major });
  }
  scanCache = { at: Date.now(), list: out };
  return out;
}

/** Точная сборка нужного major из DATA/java (или null). */
export function refreshJavaCache() { scanCache.at = 0; scanCache.list = null; }

export function javaForMajor(major) {
  return bundledJavas().find((j) => j.major === Number(major)) || null;
}

/** Распаковка архива Java (.zip / .tar.gz) → DATA/java/jdk-<major>-<rnd>. */
export function extractJavaArchive(file, major) {
  major = Number(major);
  if (!major) throw new Error('Не указан major версии Java');
  if (!fs.existsSync(file)) throw new Error('Архив не найден: ' + path.basename(file));

  const dest = path.join(JAVA_DIR, `jdk-${major}-${crypto.randomBytes(3).toString('hex')}`);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });

  try {
    const head = Buffer.alloc(4);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
    const isZip = head[0] === 0x50 && head[1] === 0x4b;
    if (isZip) new AdmZip(file).extractAllTo(dest, true);
    else untar(zlib.gunzipSync(fs.readFileSync(file)), dest);

    const bin = findBin(dest);
    if (!bin) throw new Error('В архиве нет bin/java');
    const got = majorOf(bin);
    if (got !== major) throw new Error(`В архиве Java ${got}, ожидалась ${major}`);
    scanCache.at = 0;
    return { path: bin, major: got, dir: dest };
  } catch (e) {
    fs.rmSync(dest, { recursive: true, force: true });
    throw e;
  }
}

/** Минимальный ustar-распаковщик (для .tar.gz Temurin). Безопасен: без «..» и абсолютных путей. */
function untar(buf, dest) {
  let off = 0;
  const links = [];
  const root = path.resolve(dest);
  const inside = (p) => p === root || p.startsWith(root + path.sep);
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const name = str(header, 0, 100);
    const size = parseInt(str(header, 124, 12).trim() || '0', 8) || 0;
    const mode = parseInt(str(header, 100, 8).trim() || '0', 8) & 0o777;
    const type = String.fromCharCode(header[156]) || '0';
    const prefix = str(header, 345, 155);
    const linkname = str(header, 157, 100);
    off += 512;
    const full = prefix ? `${prefix}/${name}` : name;
    const data = buf.subarray(off, off + size);
    off += Math.ceil(size / 512) * 512;
    if (!full || full.includes('\0')) continue;
    const rel = full.replace(/^\.\//, '');
    if (rel.startsWith('/') || rel.split('/').includes('..')) continue;
    const out = path.resolve(root, rel);
    if (!inside(out)) continue;
    if (type === '5' || full.endsWith('/')) {
      fs.mkdirSync(out, { recursive: true });
    } else if (type === '0' || type === '\0' || type === '') {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, data, { mode: mode || 0o644 });
    } else if (type === '2' && linkname && !path.isAbsolute(linkname)) {
      const target = path.resolve(path.dirname(out), linkname);
      if (inside(target)) links.push({ out, linkname });
    }
  }
  // Ссылки создаются после файлов, чтобы архив не мог записать через них за пределы папки.
  for (const { out, linkname } of links) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    if (!fs.existsSync(out)) fs.symlinkSync(linkname, out);
  }
}

function str(buf, off, len) {
  return buf.subarray(off, off + len).toString('utf8').replace(/\0.*$/s, '');
}
