// Установка Forge/NeoForge официальным установщиком в общую папку версий.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { GAME_ROOT, TMP } from './util.js';
import { trustedFetch } from './java-install.js';
import { findJava, requiredJava, mergeVersions, resolveChain, versionsDir } from './launch.js';

export async function installForge({ kind, gameVersion, loaderVersion, signal }) {
  if (!['forge', 'neoforge'].includes(kind) || !/^[A-Za-z0-9._-]{1,50}$/.test(gameVersion || '') || !/^[A-Za-z0-9._-]{1,80}$/.test(loaderVersion || '')) throw new Error('Некорректная версия загрузчика');
  if (kind === 'neoforge' && gameVersion === '1.20.1') throw new Error('NeoForge для 1.20.1 требует отдельной поддержки; выберите Forge или другую версию');
  const v = mergeVersions(await resolveChain(gameVersion));
  const need = requiredJava(v); const java = findJava(need);
  if (!java) throw new Error(`Для установки нужна Java ${need} или новее`);
  const raw = kind === 'forge' ? `${gameVersion}-${loaderVersion}` : loaderVersion;
  const url = kind === 'forge'
    ? `https://maven.minecraftforge.net/net/minecraftforge/forge/${raw}/forge-${raw}-installer.jar`
    : `https://maven.neoforged.net/releases/net/neoforged/neoforge/${raw}/neoforge-${raw}-installer.jar`;
  const expectedId = kind === 'forge' ? `${gameVersion}-forge-${loaderVersion}` : `${gameVersion}-neoforge-${loaderVersion}`;
  try { const old = JSON.parse(await fs.readFile(path.join(versionsDir(), expectedId, expectedId + '.json'), 'utf8')); if (old.inheritsFrom === gameVersion) return expectedId; } catch {}
  const hashRes = await trustedFetch(url + '.sha1', { signal, timeout: 20000 });
  if (!hashRes.ok) throw new Error(`Не удалось получить контрольную сумму ${kind} (HTTP ${hashRes.status})`);
  const hash = (await hashRes.text()).trim().split(/\s+/)[0].toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(hash)) throw new Error('Некорректная контрольная сумма установщика');
  const response = await trustedFetch(url, { signal, timeout: 120000 });
  if (!response.ok || !response.body) throw new Error(`Установщик ${kind} недоступен (HTTP ${response.status})`);
  await fs.mkdir(TMP, { recursive: true }); const file = path.join(TMP, `loader-${crypto.randomBytes(8).toString('hex')}.jar`);
  try {
    const out = await fs.open(file, 'wx'); const digest = crypto.createHash('sha1'); let size = 0;
    try { for await (const chunk of response.body) { size += chunk.length; if (size > 64 * 1024 * 1024) throw new Error('Установщик слишком большой'); digest.update(chunk); await out.writeFile(chunk); } } finally { await out.close(); }
    if (digest.digest('hex') !== hash) throw new Error('Контрольная сумма установщика не совпала');
    await fs.mkdir(GAME_ROOT, { recursive: true });
    const profiles = path.join(GAME_ROOT, 'launcher_profiles.json');
    try { await fs.writeFile(profiles, JSON.stringify({ profiles: {} }), { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    let log = '';
    await new Promise((resolve, reject) => {
      const proc = spawn(java.path, ['-jar', file, '--installClient', GAME_ROOT], { cwd: GAME_ROOT, windowsHide: true, stdio: ['ignore','pipe','pipe'] });
      const timer = setTimeout(() => { proc.kill(); reject(new Error('Установка загрузчика заняла слишком много времени')); }, 8 * 60 * 1000);
      const abort = () => proc.kill(); signal?.addEventListener('abort', abort, { once:true });
      const collect = c => { log = (log + c.toString()).slice(-6000); }; proc.stdout.on('data', collect); proc.stderr.on('data', collect);
      proc.on('error', reject);
      proc.on('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', abort); if (signal?.aborted) reject(new Error('Отменено')); else if (code !== 0) reject(new Error(`${kind} не установился (код ${code}). ${log.slice(-900)}`)); else resolve(); });
    });
    const dirs = await fs.readdir(versionsDir());
    const candidates = [expectedId, ...dirs.filter(x => x.toLowerCase().includes(kind) && x.includes(loaderVersion))];
    for (const id of candidates) {
      try { const profile = JSON.parse(await fs.readFile(path.join(versionsDir(), id, id + '.json'), 'utf8')); if (profile.inheritsFrom === gameVersion) return id; } catch {}
    }
    throw new Error(`Установщик ${kind} завершился, но профиль не найден`);
  } finally { await fs.rm(file, { force: true }); }
}
