// Безопасная работа с файловой системой игры: проверка, запись с верификацией, листинг.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { GAME_ROOT, INSTANCES, TMP, UPLOADS, safeResolve, sha1File, formatBytes } from './util.js';
import { state } from './store.js';

/** Корни, внутри которых лаунчеру разрешено работать. */
export function allowedRoots() {
  const roots = [
    { key: 'game', root: gameDir() },
    { key: 'global', root: GAME_ROOT },
    { key: 'instances', root: INSTANCES },
    { key: 'data', root: path.join(GAME_ROOT, '..') },
  ];
  const seen = new Set();
  return roots.filter((r) => {
    const abs = path.resolve(r.root);
    if (seen.has(abs)) return false;
    seen.add(abs);
    return true;
  });
}

export function gameDir() {
  const custom = state.settings.gameDir;
  return custom ? path.resolve(custom) : GAME_ROOT;
}

/** Резолв виртуального пути. Форматы:
 *  "game:mods/x.jar" | "instances:<id>/mods/x.jar" | "global:..." — через двоеточие
 *  "game/mods/x.jar" | "instances/<id>/game/..." — через слэш (префикс корня)
 *  "mods/x.jar" — относительно игровой папки
 */
export function resolveVirtual(vpath) {
  const s = String(vpath || '');
  const idx = s.indexOf(':');
  let rootKey = null;
  let rel;
  if (idx >= 0) {
    rootKey = s.slice(0, idx);
    rel = s.slice(idx + 1);
  } else {
    const m = /^(game|global|instances|data)\/(.*)$/.exec(s);
    if (m) { rootKey = m[1]; rel = m[2]; }
    else return safeResolve(gameDir(), s); // по умолчанию — игровая папка
  }
  if (rootKey === 'game') return safeResolve(gameDir(), rel);
  if (rootKey === 'global') return safeResolve(GAME_ROOT, rel);
  if (rootKey === 'instances') return safeResolve(INSTANCES, rel);
  if (rootKey === 'data') return safeResolve(path.join(GAME_ROOT, '..'), rel);
  throw new Error('Неизвестный корень: ' + rootKey);
}

export async function existsBatch(paths) {
  const out = [];
  for (const p of paths) {
    try {
      const abs = resolveVirtual(p);
      const st = await fsp.stat(abs);
      out.push({ path: p, exists: true, size: st.size, mtime: st.mtimeMs });
    } catch {
      out.push({ path: p, exists: false });
    }
  }
  return out;
}

/**
 * Запись файла (потоком). opts: { vpath, sha1, size, mode }
 * Возвращает { path, bytes, sha1, skipped }.
 */
export async function writeFileChecked(req, opts) {
  const abs = resolveVirtual(opts.vpath);
  await fsp.mkdir(path.dirname(abs), { recursive: true });

  // Быстрый путь: если файл уже есть и размер совпадает — пересчитываем хеш и, ок, не трогаем.
  if (opts.skipIfExists) {
    try {
      const st = await fsp.stat(abs);
      if ((!opts.size || st.size === opts.size) && (!opts.sha1 || (await sha1File(abs)) === opts.sha1)) {
        consumeBody(req); // прочитать и выбросить тело
        return { path: opts.vpath, bytes: st.size, sha1: opts.sha1 || '', skipped: true };
      }
    } catch { /* нет файла — пишем */ }
  }

  const tmp = path.join(TMP, 'w_' + crypto.randomBytes(6).toString('hex'));
  await fsp.mkdir(TMP, { recursive: true });

  const hash = crypto.createHash('sha1');
  let bytes = 0;
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    req.on('data', (c) => { bytes += c.length; hash.update(c); });
    req.on('error', reject);
    out.on('error', reject);
    out.on('finish', resolve);
    req.pipe(out);
  });

  const digest = hash.digest('hex');
  if (opts.sha1 && digest !== opts.sha1) {
    await fsp.rm(tmp, { force: true });
    const err = new Error(`SHA1 не совпал для ${opts.vpath}: ожидался ${opts.sha1}, получен ${digest}`);
    err.status = 409;
    throw err;
  }
  if (opts.size && bytes !== opts.size) {
    await fsp.rm(tmp, { force: true });
    const err = new Error(`Размер не совпал для ${opts.vpath}: ожидался ${opts.size}, получен ${bytes}`);
    err.status = 409;
    throw err;
  }
  await fsp.rename(tmp, abs);
  if (opts.mode) await fsp.chmod(abs, opts.mode).catch(() => {});
  return { path: opts.vpath, bytes, sha1: digest };
}

/** Пакетная запись мелких файлов: [{ path, sha1, data(base64) }]. */
export async function writeManyBase64(files) {
  const results = [];
  for (const f of files) {
    const buf = Buffer.from(f.data, 'base64');
    const digest = crypto.createHash('sha1').update(buf).digest('hex');
    if (f.sha1 && digest !== f.sha1) {
      const err = new Error(`SHA1 не совпал для ${f.path}`);
      err.status = 409;
      throw err;
    }
    const abs = resolveVirtual(f.path);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    const tmp = abs + '.part';
    await fsp.writeFile(tmp, buf);
    await fsp.rename(tmp, abs);
    results.push({ path: f.path, bytes: buf.length, sha1: digest });
  }
  return results;
}

function consumeBody(req) {
  return new Promise((resolve) => {
    req.on('data', () => {});
    req.on('end', resolve);
    req.resume();
  });
}

export async function listDir(vpath, { deep = 0 } = {}) {
  const abs = resolveVirtual(vpath);
  const out = [];
  async function walk(dir, rel, depth) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        out.push({ name: e.name, path: r, type: 'dir' });
        if (depth < deep) await walk(path.join(dir, e.name), r, depth + 1);
      } else {
        let size = 0;
        try { size = (await fsp.stat(path.join(dir, e.name))).size; } catch {}
        out.push({ name: e.name, path: r, type: 'file', size, sizeText: formatBytes(size) });
      }
    }
  }
  await walk(abs, '', 0);
  return out;
}

export async function removePath(vpath) {
  const abs = resolveVirtual(vpath);
  if (abs === path.resolve(gameDir()) || abs === path.resolve(GAME_ROOT)) {
    throw new Error('Нельзя удалить корневую папку');
  }
  await fsp.rm(abs, { recursive: true, force: true });
  return { ok: true };
}

export async function mkdirp(vpath) {
  const abs = resolveVirtual(vpath);
  await fsp.mkdir(abs, { recursive: true });
  return { ok: true, path: vpath };
}

/** Сохранение загруженного файла (ZIP и т.п.) в uploads/. */
export function startUpload() {
  const id = 'up_' + crypto.randomBytes(6).toString('hex');
  const file = path.join(UPLOADS, id + '.zip');
  fs.mkdirSync(UPLOADS, { recursive: true });
  const out = fs.createWriteStream(file);
  let bytes = 0;
  return { id, file, out, bytesRef: { n: 0 }, done: new Promise((resolve, reject) => {
    out.on('finish', () => resolve({ id, file, bytes }));
    out.on('error', reject);
  }) };
}
