// Установка Temurin на стороне лаунчера: без CORS, с проверкой SHA-256.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { UPLOADS } from './util.js';
import { extractJavaArchive } from './java.js';

const LIMIT = 512 * 1024 * 1024;
const HOSTS = new Set(['api.adoptium.net', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'piston-meta.mojang.com', 'piston-data.mojang.com', 'launchermeta.mojang.com', 'maven.minecraftforge.net', 'maven.neoforged.net']);

export async function trustedFetch(url, { fetchImpl = globalThis.__launcherFetch || fetch, signal, timeout = 90000 } = {}) {
  for (let i = 0; i < 8; i++) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !HOSTS.has(parsed.hostname.toLowerCase()) || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) {
      throw new Error('Недопустимый адрес загрузки Java');
    }
    const response = await fetchImpl(parsed.href, { redirect: 'manual', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout) });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) throw new Error('Некорректное перенаправление загрузки Java');
    url = new URL(location, parsed).href;
  }
  throw new Error('Слишком много перенаправлений загрузки Java');
}

export async function installTemurin(major, { fetchImpl = globalThis.__launcherFetch || fetch, signal, uploadsDir = UPLOADS, extract = extractJavaArchive, platform = process.platform, arch = process.arch } = {}) {
  major = Number(major);
  if (!Number.isInteger(major) || major < 8 || major > 99) throw new Error('Некорректная версия Java');
  const osName = { win32: 'windows', linux: 'linux', darwin: 'mac' }[platform];
  const archName = { x64: 'x64', arm64: 'aarch64', ia32: 'x86' }[arch];
  if (!osName || !archName) throw new Error('Для этой системы автоматическая установка Java не поддерживается');
  let pkg;
  for (const image of ['jre', 'jdk']) {
    const url = `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${archName}&image_type=${image}&os=${osName}&vendor=eclipse`;
    const res = await trustedFetch(url, { fetchImpl, signal, timeout: 20000 });
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`Каталог Java недоступен (HTTP ${res.status})`);
    const list = await res.json();
    pkg = Array.isArray(list) ? list[0]?.binary?.package : null;
    if (pkg?.link) break;
  }
  if (!pkg?.link) throw new Error(`Не найдена сборка Java ${major} для этой системы`);
  const checksum = String(pkg.checksum || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(checksum)) throw new Error('Каталог Java не предоставил контрольную сумму');
  const expected = Number(pkg.size) || 0;
  if (expected < 0 || expected > LIMIT) throw new Error('Архив Java слишком большой');
  const response = await trustedFetch(pkg.link, { fetchImpl, signal, timeout: 180000 });
  if (!response.ok || !response.body) throw new Error(`Не удалось скачать Java (HTTP ${response.status})`);
  const file = path.join(uploadsDir, `java-${major}-${crypto.randomBytes(8).toString('hex')}.download`);
  await fs.mkdir(uploadsDir, { recursive: true });
  try {
    const out = await fs.open(file, 'wx');
    const hash = crypto.createHash('sha256'); let total = 0;
    try {
      for await (const chunk of response.body) {
        total += chunk.length;
        if (total > LIMIT || (expected && total > expected)) throw new Error('Архив Java больше заявленного размера');
        hash.update(chunk);
        await out.writeFile(chunk);
      }
    } finally { await out.close(); }
    if (expected && total !== expected) throw new Error('Архив Java скачан не полностью');
    if (hash.digest('hex') !== checksum) throw new Error('Контрольная сумма Java не совпала; загрузка отменена');
    return await extract(file, major);
  } finally { await fs.rm(file, { force: true }); }
}
