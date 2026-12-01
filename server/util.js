// Общие утилиты сервера: пути, хеши, JSON-хранилища.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

let __dir = '';
try { __dir = path.dirname(fileURLToPath(import.meta.url)); } catch { /* compiled */ }

// DEV: исходники лежат рядом (server/../public). Скомпилированный EXE: public встроен
// в бандл (server/embedded-public.js), рядом файловой системы UI нет.
const DEV_ROOT = __dir ? path.resolve(__dir, '..') : '';
export const PUBLIC_DIR = DEV_ROOT ? path.join(DEV_ROOT, 'public') : '';
export const IS_COMPILED = globalThis.__BUNDLED__ === true ||
  !PUBLIC_DIR || !fs.existsSync(PUBLIC_DIR);

export const ROOT = IS_COMPILED ? path.dirname(process.execPath || DEV_ROOT || '.') : DEV_ROOT;

// Данные: в EXE — профиль пользователя (%APPDATA%/AlternateLauncher), в DEV — .launcher рядом.
export const DATA = process.env.ALTERNATE_LAUNCHER_HOME || (
  IS_COMPILED
    ? (process.platform === 'win32'
        ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'AlternateLauncher')
        : path.join(os.homedir(), '.alternate-launcher'))
    : path.join(DEV_ROOT, '.launcher')
);
export const GAME_ROOT = path.join(DATA, 'game');        // глобальная игровая папка (.minecraft)
export const INSTANCES = path.join(DATA, 'instances');   // сборки
export const CACHE = path.join(DATA, 'cache');
export const TMP = path.join(DATA, 'tmp');
export const LOGS = path.join(DATA, 'logs');
export const UPLOADS = path.join(DATA, 'uploads');

for (const d of [DATA, GAME_ROOT, INSTANCES, CACHE, TMP, LOGS, UPLOADS]) {
  fs.mkdirSync(d, { recursive: true });
}

export function sha1(bufOrStream) {
  return crypto.createHash('sha1').update(bufOrStream).digest('hex');
}

export function sha1File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (c) => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

export function uid(prefix = '') {
  return prefix + crypto.randomBytes(8).toString('hex');
}

/** Атомарная запись JSON. */
export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

/** Чтение JSON с дефолтом (файл может отсутствовать). */
export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Безопасное разрешение пути внутри разрешённого корня. */
export function safeResolve(root, rel) {
  const r = path.resolve(root, rel || '');
  const normRoot = path.resolve(root);
  if (r !== normRoot && !r.startsWith(normRoot + path.sep)) {
    throw new Error('Путь вне разрешённой папки: ' + rel);
  }
  return r;
}

/** Оффлайн-UUID (v3 от "OfflinePlayer:<name>") — как у Mojang. */
export function offlineUuid(name) {
  const h = crypto.createHash('md5').update('OfflinePlayer:' + name, 'utf8').digest();
  const b = Buffer.from(h);
  b[6] = (b[6] & 0x0f) | 0x30; // version 3
  b[8] = (b[8] & 0x3f) | 0x80; // variant RFC4122
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Группировка UUID в формат "xxxxxxxx-xxxx-..." из 32 hex. */
export function formatUuid(hexOrUuid) {
  const h = String(hexOrUuid).replace(/-/g, '');
  if (h.length !== 32) return String(hexOrUuid);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '—';
  const u = ['Б', 'КБ', 'МБ', 'ГБ'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}

/** Разбор `java -version` → major (8, 11, 17, 21...). */
export function parseJavaMajor(text) {
  const m = /version "(?:1\.)?(\d+)/.exec(text || '');
  if (m) return parseInt(m[1], 10);
  const m2 = /(\d+)(?:\.\d+)?/.exec(text || '');
  return m2 ? parseInt(m2[1], 10) : 0;
}

export function escHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
