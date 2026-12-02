// Официальный runtime Minecraft: индекс → проверенный манифест → проверенные файлы.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { TMP } from './util.js';
import { JAVA_DIR, findBin, majorOf, refreshJavaCache } from './java.js';
import { trustedFetch } from './java-install.js';

const INDEX = 'https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';
const COMPONENTS = { 8: 'jre-legacy', 16: 'java-runtime-alpha', 17: 'java-runtime-gamma', 21: 'java-runtime-delta', 25: 'java-runtime-epsilon' };
const MAX_TOTAL = 512 * 1024 * 1024;
const HEX = /^[a-f0-9]{40}$/;

export function mojangPlatform(platform, arch) {
  return ({ win32: { x64: 'windows-x64', arm64: 'windows-arm64', ia32: 'windows-x86' }, linux: { x64: 'linux', ia32: 'linux-i386' }, darwin: { x64: 'mac-os', arm64: 'mac-os-arm64' } })[platform]?.[arch] || '';
}
function safeName(name) {
  if (typeof name !== 'string' || !name || name.length > 500 || /[\\:\0]/.test(name) || name.startsWith('/') || name.split('/').some(p => !p || p === '.' || p === '..')) throw new Error('Некорректный путь в манифесте Java');
  return name;
}
async function responseBytes(res, max) {
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const chunks = []; let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > max) throw new Error('Ответ сервера Java слишком большой');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex');

export async function installMojangJava(major, { component, fetchImpl = globalThis.__launcherFetch || fetch, signal, platform = process.platform, arch = process.arch, tmpDir = TMP, javaDir = JAVA_DIR, validate = majorOf, onProgress = () => {} } = {}) {
  major = Number(major);
  if (!Number.isInteger(major) || major < 8 || major > 99) throw new Error('Некорректная версия Java');
  const osKey = mojangPlatform(platform, arch);
  component = component || COMPONENTS[major];
  if (!osKey || !component || !/^(jre-legacy|java-runtime-[a-z-]+)$/.test(component)) throw new Error('Mojang не предоставляет подходящую сборку для этой системы');
  const get = (url, timeout = 120000) => trustedFetch(url, { fetchImpl, signal, timeout });
  onProgress({ sub: 'Получаем список Java от Mojang…' });
  const index = JSON.parse((await responseBytes(await get(INDEX, 20000), 1024 * 1024)).toString('utf8'));
  const entry = index[osKey]?.[component]?.[0];
  const m = entry?.manifest;
  if (!m || !HEX.test(m.sha1 || '') || !Number.isSafeInteger(m.size) || m.size < 1 || m.size > 4 * 1024 * 1024) throw new Error(`Mojang не предоставляет Java ${major} (${component}) для ${osKey}`);
  const manifestBytes = await responseBytes(await get(m.url, 20000), m.size);
  if (manifestBytes.length !== m.size || sha1(manifestBytes) !== m.sha1) throw new Error('Контрольная сумма манифеста Java не совпала');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const entries = Object.entries(manifest.files || {});
  if (!entries.length || entries.length > 3000) throw new Error('Некорректный манифест Java');
  const files = [], dirs = [], links = [];
  let totalBytes = 0;
  for (const [name, item] of entries) {
    safeName(name);
    if (item.type === 'directory') dirs.push(name);
    else if (item.type === 'link') {
      if (typeof item.target !== 'string' || !item.target || item.target.includes('\\') || item.target.includes('\0') || item.target.includes(':') || item.target.startsWith('/')) throw new Error('Недопустимая ссылка Java');
      links.push({ name, target: item.target });
    } else if (item.type === 'file') {
      const raw = item.downloads?.raw;
      if (!raw || !HEX.test(raw.sha1 || '') || !Number.isSafeInteger(raw.size) || raw.size < 0 || raw.size > MAX_TOTAL) throw new Error(`Некорректный файл Java: ${name}`);
      totalBytes += raw.size;
      if (totalBytes > MAX_TOTAL) throw new Error('Java занимает слишком много места');
      files.push({ name, ...raw, executable: item.executable });
    } else throw new Error('Неизвестный тип файла Java');
  }
  if (!files.length) throw new Error('Нет файлов Java в манифесте');
  await fs.mkdir(tmpDir, { recursive: true });
  const staging = await fs.mkdtemp(path.join(tmpDir, 'java-install-'));
  let moved = false;
  const root = path.resolve(staging);
  const inside = p => p.startsWith(root + path.sep);
  let doneBytes = 0, doneCount = 0, next = 0, failure = null;
  try {
    for (const dir of dirs) await fs.mkdir(path.join(root, dir), { recursive: true });
    onProgress({ sub: 'Скачиваем Java с серверов Minecraft…', doneBytes, totalBytes, doneCount, total: files.length });
    async function worker() {
      while (!failure && next < files.length) {
        if (signal?.aborted) { failure = signal.reason || new Error('Отменено'); break; }
        const f = files[next++];
        try {
          const outPath = path.join(root, f.name);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          let last;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const res = await get(f.url);
              if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
              const file = await fs.open(outPath, 'w');
              const hash = crypto.createHash('sha1'); let count = 0;
              try {
                for await (const chunk of res.body) {
                  count += chunk.length;
                  if (count > f.size) throw new Error('Неверный размер файла Java');
                  hash.update(chunk); await file.writeFile(chunk);
                }
              } finally { await file.close(); }
              if (count !== f.size || hash.digest('hex') !== f.sha1) throw new Error('Контрольная сумма файла Java не совпала');
              if (f.executable) await fs.chmod(outPath, 0o755);
              last = null; break;
            } catch (e) {
              last = e;
              if (signal?.aborted) throw e;
              if (attempt < 2) await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
            }
          }
          if (last) throw last;
          doneBytes += f.size; doneCount++;
          onProgress({ sub: 'Скачиваем Java с серверов Minecraft…', doneBytes, totalBytes, doneCount, total: files.length });
        } catch (e) { failure = e; }
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, files.length) }, worker));
    if (failure) throw failure;
    for (const l of links) {
      const out = path.resolve(root, l.name);
      const target = path.resolve(path.dirname(out), l.target);
      if (!inside(out) || !inside(target)) throw new Error('Ссылка Java выходит за пределы папки');
      await fs.mkdir(path.dirname(out), { recursive: true });
      await fs.symlink(l.target, out);
    }
    const bin = findBin(root);
    if (!bin || validate(bin) !== major) throw new Error(`Скачанная Java не прошла проверку версии ${major}`);
    await fs.mkdir(javaDir, { recursive: true });
    const dest = path.join(javaDir, `mojang-${major}-${crypto.randomBytes(6).toString('hex')}`);
    await fs.rename(root, dest); moved = true;
    refreshJavaCache();
    return { path: path.join(dest, path.relative(root, bin)), major, dir: dest, source: 'Mojang' };
  } finally { if (!moved) await fs.rm(root, { recursive: true, force: true }); }
}

export async function installJava(major, opts = {}) {
  const errors = [];
  try { return await installMojangJava(major, opts); }
  catch (e) {
    if (opts.signal?.aborted) throw e;
    errors.push(`Mojang: ${e.cause?.code || e.message}`);
  }
  opts.onProgress?.({ sub: 'Сервер Mojang недоступен, пробуем Eclipse Temurin…' });
  try {
    const { installTemurin } = await import('./java-install.js');
    const result = await installTemurin(major, opts);
    return { ...result, source: 'Temurin' };
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    errors.push(`Temurin: ${e.cause?.code || e.message}`);
    throw new Error(`Не удалось скачать Java из двух источников (${errors.join('; ')}). Проверьте подключение и настройки прокси или укажите путь к установленной Java.`);
  }
}
