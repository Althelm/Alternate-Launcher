// Ядро запуска: чтение версий (с наследованием), план загрузок, сборка команды, spawn, логи.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import AdmZip from 'adm-zip';
import { GAME_ROOT, LOGS, parseJavaMajor, formatUuid, offlineUuid } from './util.js';
import { gameDir, resolveVirtual, existsBatch } from './fsapi.js';
import { state, pushHistory, getInstance } from './store.js';
import { bundledJavas, javaForMajor } from './java.js';

const LAUNCHER_NAME = 'alternate-launcher';
const LAUNCHER_VERSION = '1.3.0-beta.1';

const OS_KEY = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux';
const OS_NAME = OS_KEY;

export function versionsDir() { return path.join(GAME_ROOT, 'versions'); }
export function librariesDir() { return path.join(GAME_ROOT, 'libraries'); }
export function assetsDir() { return path.join(GAME_ROOT, 'assets'); }

export function versionFile(id) { return path.join(versionsDir(), id, id + '.json'); }

export async function loadVersionJson(id) {
  try {
    return JSON.parse(await fsp.readFile(versionFile(id), 'utf8'));
  } catch (e) {
    throw new Error(`Версия «${id}» не установлена (нет ${versionFile(id)})`);
  }
}

export async function saveVersionJson(json) {
  if (!json || !json.id) throw new Error('Некорректный JSON версии');
  const dir = path.join(versionsDir(), json.id);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, json.id + '.json'), JSON.stringify(json, null, 2));
  return { id: json.id };
}

/** Цепочка наследования: [запрошенная, ..., корневая(родительская)] */
export async function resolveChain(id) {
  const chain = [];
  let cur = id;
  const seen = new Set();
  while (cur) {
    if (seen.has(cur)) throw new Error('Цикл наследования версий: ' + id);
    seen.add(cur);
    const json = await loadVersionJson(cur);
    chain.push(json);
    cur = json.inheritsFrom || null;
    if (chain.length > 10) throw new Error('Слишком длинная цепочка наследования');
  }
  return chain; // chain[0] = requested, chain[last] = root (vanilla)
}

/** Правила rules → применяется ли к текущей ОС/фичам. */
function ruleMatches(rule, features) {
  if (rule.os) {
    if (rule.os.name && rule.os.name !== OS_NAME) return false;
    if (rule.os.arch && rule.os.arch !== os.arch()) return false;
    if (rule.os.version) {
      try {
        if (!new RegExp(rule.os.version).test(os.release())) return false;
      } catch { /* некорректный regex — игнорируем */ }
    }
  }
  if (rule.features) {
    for (const [k, v] of Object.entries(rule.features)) {
      if (!!features[k] !== !!v) return false;
    }
  }
  return true;
}

export function applies(rules, features = {}) {
  if (!rules || rules.length === 0) return true;
  let decided = false;
  for (const rule of rules) {
    if (ruleMatches(rule, features)) decided = rule.action === 'allow';
  }
  return decided;
}

/** maven-имя "g:a:v[:c]" → путь "g/a/v/a-v[-c].jar" */
function mavenPath(name) {
  const parts = name.split(':');
  if (parts.length < 3) return null;
  const [g, a, v, c] = parts;
  const file = c ? `${a}-${v}-${c}.jar` : `${a}-${v}.jar`;
  return `${g.replace(/\./g, '/')}/${a}/${v}/${file}`;
}

/** Слияние цепочки версий в единое описание. */
export function mergeVersions(chain) {
  const root = chain[chain.length - 1];
  const child = chain[0];
  const reversed = [...chain].reverse(); // root → child

  // mainClass: ближайший к child
  let mainClass = null;
  for (const v of reversed) if (v.mainClass) mainClass = v.mainClass;

  // arguments: сначала корневые, затем дочерние (дубликаты убираем)
  const jvm = [];
  const game = [];
  const seenJ = new Set(), seenG = new Set();
  for (const v of reversed) {
    const args = v.arguments;
    if (args && Array.isArray(args.jvm)) for (const a of args.jvm) {
      const k = JSON.stringify(a); if (!seenJ.has(k)) { seenJ.add(k); jvm.push(a); }
    }
    if (args && Array.isArray(args.game)) for (const a of args.game) {
      const k = JSON.stringify(a); if (!seenG.has(k)) { seenG.add(k); game.push(a); }
    }
    if (v.minecraftArguments && !args) {
      // старый формат: строка аргументов (только если у этой версии нет нового поля)
      for (const a of v.minecraftArguments.split(' ').filter(Boolean)) {
        if (!seenG.has(a)) { seenG.add(a); game.push(a); }
      }
    }
  }

  // библиотеки: от child к root, дедуп по имени артефакта (child приоритетнее)
  const libs = [];
  const seenL = new Set();
  for (const v of chain) {
    for (const l of v.libraries || []) {
      const key = l.name || (l.downloads?.artifact?.path) || JSON.stringify(l);
      if (seenL.has(key)) continue;
      seenL.add(key);
      libs.push({ lib: v === child ? l : l, fromChild: v === child, ...l });
    }
  }

  const javaVersion = chain.find(v => v.javaVersion?.majorVersion)?.javaVersion || null;
  const assetIndex = child.assetIndex || root.assetIndex || null;
  const assets = child.assets || root.assets || null;
  const logging = child.logging || root.logging || null;
  const downloads = child.downloads || root.downloads || null;
  const type = root.type || child.type || 'release';
  const id = child.id;

  return { id, rootId: root.id, mainClass, jvm, game, libraries: libs, javaVersion, assetIndex, assets, logging, downloads, type, inheritsFrom: child.inheritsFrom || null };
}

export function requiredJava(v) {
  if (v.javaVersion && v.javaVersion.majorVersion) return v.javaVersion.majorVersion;
  const id = v.id || '';
  let m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(id);
  if (m) {
    const minor = parseInt(m[2], 10);
    if (minor <= 16) return 8;
    if (minor === 17) return 16;
    if (minor <= 20 && !(minor === 20 && parseInt(m[3] || '0', 10) >= 5)) return 17;
    return 21;
  }
  m = /^(\d{2})w(\d{2})[a-z]/.exec(id);
  if (m) {
    const year = parseInt(m[1], 10);
    if (year >= 24) return 21;
    if (year >= 22) return 17;
    if (year >= 21) return 16;
    return 8;
  }
  if (/^(a|b|c|rc|inf|pre|demo|custom)\d/i.test(id) || /^1\.[0-5]\./.test(id)) return 8;
  return 17;
}

// ---------- План загрузок ----------

/**
 * Готовит список недостающих файлов.
 * Фаза 1: индекс ассетов + jar + библиотеки + лог-конфиг.
 * Фаза 2 (после записи индекса): объекты ассетов.
 */
export async function prepare(manifest) {
  const chain = await resolveChain(manifest.versionId);
  const v = mergeVersions(chain);
  const features = {
    has_custom_resolution: !!manifest.customResolution,
    is_demo_user: !!manifest.demo,
    has_quick_plays_support: manifest.quickPlay !== undefined,
    is_quick_play_singleplayer: manifest.quickPlay === 'singleplayer',
    is_quick_play_multiplayer: manifest.quickPlay === 'multiplayer',
    is_quick_play_realms: manifest.quickPlay === 'realms',
    has_custom_launcher: false,
  };

  const files = [];
  const add = (url, vpath, sha1, size) => { if (url) files.push({ url, path: vpath, sha1: sha1 || '', size: size || 0 }); };

  // 1. client jar (из корневой версии)
  const client = v.downloads?.client;
  const jarPath = `global:versions/${v.rootId}/${v.rootId}.jar`;
  if (client?.url) add(client.url, jarPath, client.sha1, client.size);

  // 2. библиотеки: артефакты + нативные классификаторы
  for (const entry of v.libraries) {
    const l = entry.lib;
    if (!applies(l.rules, features)) continue;
    const base = l.url || 'https://libraries.minecraft.net/';
    if (l.downloads?.artifact) {
      const a = l.downloads.artifact;
      add(a.url || (base.endsWith('/') ? base : base + '/') + a.path, 'global:libraries/' + a.path, a.sha1, a.size);
    } else if (l.name) {
      const p = mavenPath(l.name);
      if (p) add((base.endsWith('/') ? base : base + '/') + p, 'global:libraries/' + p, '', 0);
    }
    if (l.natives && l.natives[OS_KEY]) {
      let cls = l.natives[OS_KEY].replace('${arch}', os.arch().includes('64') ? '64' : '32');
      const c = l.downloads?.classifiers?.[cls];
      const p = c?.path || mavenPath(l.name + ':' + cls);
      if (c?.url) add(c.url, 'global:libraries/' + p, c.sha1, c.size);
      else if (p) {
        const base2 = l.url || 'https://libraries.minecraft.net/';
        add((base2.endsWith('/') ? base2 : base2 + '/') + p, 'global:libraries/' + p, c?.sha1 || '', c?.size || 0);
      }
    }
  }

  // 3. лог-конфиг
  const logClient = v.logging?.client;
  if (logClient?.file?.url) add(logClient.file.url, 'global:assets/log_configs/' + logClient.file.id, logClient.file.sha1, logClient.file.size);

  // 4. индекс ассетов (фаза 1 → фаза 2)
  let phase = 1;
  if (v.assetIndex?.url) {
    const idxVpath = `global:assets/indexes/${v.assetIndex.id}.json`;
    const exists = (await existsBatch([idxVpath]))[0].exists;
    if (!exists) {
      add(v.assetIndex.url, idxVpath, v.assetIndex.sha1, v.assetIndex.size);
      phase = 1;
    } else {
      phase = 2;
      let idx;
      try { idx = JSON.parse(await fsp.readFile(resolveVirtual(idxVpath), 'utf8')); } catch { idx = null; }
      if (idx?.objects) {
        for (const [name, o] of Object.entries(idx.objects)) {
          const p = `global:assets/objects/${o.hash.slice(0, 2)}/${o.hash}`;
          add(`https://resources.download.minecraft.net/${o.hash.slice(0, 2)}/${o.hash}`, p, o.hash, o.size || 0);
        }
      }
    }
  } else {
    phase = 2;
  }

  // проверяем, что уже есть
  const missing = [];
  for (const f of files) missing.push(f);
  const st = await existsBatch(missing.map((f) => f.path));
  const need = [];
  for (let i = 0; i < files.length; i++) {
    const s = st[i];
    if (!s.exists || (files[i].size && s.size !== files[i].size)) need.push(files[i]);
  }
  const totalBytes = need.reduce((a, f) => a + (f.size || 0), 0);
  const done = need.length === 0;
  return {
    phase: done ? 2 : phase,
    done: done && phase === 2,
    files: need,
    totalBytes,
    version: { id: v.id, rootId: v.rootId, type: v.type, mainClass: v.mainClass, javaRequired: requiredJava(v) },
  };
}

// ---------- Сборка команды ----------

function subst(str, map) {
  return String(str).replace(/\$\{([a-zA-Z0-9_]+)\}/g, (m, k) => (k in map ? String(map[k]) : m));
}

function evalArgValue(arg, features) {
  if (typeof arg === 'string') return [arg];
  if (arg && arg.rules && !applies(arg.rules, features)) return null;
  if (arg && arg.value !== undefined) return Array.isArray(arg.value) ? arg.value : [arg.value];
  return null;
}

/** Проверяет исполняемый файл Java и возвращает обнаруженную версию. */
export function inspectJava(bin) {
  if (!bin || typeof bin !== 'string') return null;
  try {
    const r = spawnSync(bin, ['-version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    const text = (r.stderr || '') + (r.stdout || '');
    if (r.error || r.status !== 0 || !/version/i.test(text)) return null;
    const major = parseJavaMajor(text);
    return major ? { path: bin, major, raw: text.split('\n')[0].trim() } : null;
  } catch { return null; }
}

/** Выбирает точную версию или более новую, но никогда не устаревшую. */
export function findJava(wantMajor = 0) {
  wantMajor = Number(wantMajor) || 0;
  if (wantMajor) {
    const bundled = javaForMajor(wantMajor);
    if (bundled) return { path: bundled.path, major: bundled.major, raw: 'bundled', bundled: true };
  }
  const candidates = [];
  if (state.settings.javaPath) candidates.push(state.settings.javaPath);
  for (const j of bundledJavas()) candidates.push(j.path);
  const bin = process.platform === 'win32' ? 'java.exe' : 'java';
  if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', bin));
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['java'], { encoding: 'utf8', windowsHide: true });
  if (which.status === 0 && which.stdout) candidates.push(...which.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
  const home = os.homedir();
  const dirs = [path.join(home, '.jdks'), '/usr/lib/jvm'];
  const runtimes = [path.join(process.env.APPDATA || home, '.minecraft', 'runtime'), path.join(home, '.minecraft', 'runtime')];
  if (process.env.LOCALAPPDATA) runtimes.push(path.join(process.env.LOCALAPPDATA, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', 'runtime'));
  const components = ['java-runtime-epsilon', 'java-runtime-delta', 'java-runtime-gamma', 'java-runtime-beta', 'java-runtime-alpha', 'jre-legacy'];
  const runtimeOS = process.platform === 'win32' ? ['windows-x64', 'windows-arm64', 'windows-x86'] : process.platform === 'darwin' ? ['mac-os', 'mac-os-arm64'] : ['linux', 'linux-i386'];
  for (const root of runtimes) for (const component of components) for (const system of runtimeOS) {
    const base = path.join(root, component, system, component);
    candidates.push(path.join(base, 'bin', bin), path.join(base, 'jre.bundle', 'Contents', 'Home', 'bin', bin));
  }
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean)) {
      for (const vendor of ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'Amazon Corretto']) dirs.push(path.join(base, vendor));
    }
  }
  for (const dir of dirs) {
    try {
      for (const e of fs.readdirSync(dir)) {
        candidates.push(path.join(dir, e, 'bin', bin));
        candidates.push(path.join(dir, e, 'Contents', 'Home', 'bin', bin));
      }
    } catch { /* каталог отсутствует */ }
  }
  const seen = new Set(); let compatible = null;
  for (const c of candidates) {
    if (!c || seen.has(c)) continue;
    seen.add(c);
    const hit = inspectJava(c);
    if (!hit) continue;
    if (!wantMajor || hit.major === wantMajor) return hit;
    if (hit.major > wantMajor && (!compatible || hit.major < compatible.major)) compatible = hit;
  }
  return compatible;
}

export async function buildCommand(opts) {
  const {
    versionId, account, extraGameArgs = [], demo, customResolution, quickPlay,
    preset: requestedPreset = {}, instanceId = '',
  } = opts;
  const instance = instanceId ? getInstance(instanceId) : null;
  if (instanceId && !instance) throw new Error('Сборка не найдена');
  const preset = { ...requestedPreset, ...(instance?.overrides || {}) };

  const chain = await resolveChain(versionId);
  const v = mergeVersions(chain);
  const gd = instanceId ? instanceGameDir(instanceId) : gameDir();
  await fsp.mkdir(gd, { recursive: true });

  const features = {
    has_custom_resolution: !!customResolution,
    is_demo_user: !!demo,
    has_quick_plays_support: !!quickPlay,
    is_quick_play_singleplayer: quickPlay === 'singleplayer',
    is_quick_play_multiserver: quickPlay === 'multiplayer',
    is_quick_play_multiplayer: quickPlay === 'multiplayer',
    is_quick_play_realms: false,
    has_custom_launcher: false,
  };

  const acc = account || { name: 'Player', uuid: offlineUuid('Player'), accessToken: '0', type: 'offline' };
  const uuid = formatUuid(acc.uuid || offlineUuid(acc.name || 'Player'));
  const userType = acc.type === 'microsoft' ? 'msa' : 'legacy';

  const nativesDir = path.join(versionsDir(), v.rootId, `${v.rootId}-natives`);
  const res = customResolution || state.settings.resolution;

  const map = {
    auth_player_name: acc.name || 'Player',
    version_name: v.id,
    game_directory: gd,
    assets_root: assetsDir(),
    assets_index_name: v.assetIndex?.id || v.assets || 'legacy',
    auth_uuid: uuid,
    auth_access_token: acc.accessToken || '0',
    clientid: acc.type === 'microsoft' ? (state.settings.msClientId || '') : '',
    auth_xuid: acc.xuid || '0',
    user_type: userType,
    version_type: v.type,
    natives_directory: nativesDir,
    launcher_name: LAUNCHER_NAME,
    launcher_version: LAUNCHER_VERSION,
    classpath: buildClasspath(v, features),
    classpath_separator: path.delimiter,
    library_directory: librariesDir(),
    resolution_width: res?.width || 854,
    resolution_height: res?.height || 480,
    quickPlayPath: path.join(gd, 'quickPlay'),
    quickPlaySingleplayer: quickPlay === 'singleplayer' ? (opts.worldName || '') : '',
    quickPlayMultiplayer: quickPlay === 'multiplayer' ? (opts.serverAddress || '') : '',
    quickPlayRealms: '',
    auth_session: acc.accessToken || '0',
  };

  // --- JVM-аргументы версии ---
  let jvmArgs = [];
  for (const a of v.jvm) {
    const vals = evalArgValue(a, features);
    if (vals) jvmArgs.push(...vals.map((x) => subst(x, map)));
  }

  const hasCp = jvmArgs.some((a) => a === '-cp' || a === '-classpath' || a === '${classpath}');
  const hasLibraryPath = jvmArgs.some((a) => String(a).includes('-Djava.library.path'));

  // --- пользовательские JVM-аргументы (настройки + пресет) ---
  const userJvm = tokenize(preset.jvmArgs ?? state.settings.jvmArgs);
  const gcArgs = gcFlags(state.settings.gc);

  const mem = preset.memory || state.settings.memory || { min: 1024, max: 4096 };
  const needJava = requiredJava(v);
  const java = preset.javaPath ? inspectJava(preset.javaPath) : findJava(needJava);
  if (!java || java.major < needJava) {
    const detail = java ? `Найдена Java ${java.major}, но она слишком старая.` : 'Подходящая Java не найдена.';
    const error = new Error(`Для ${v.id} нужна Java ${needJava} или новее. ${detail} Установите подходящую Java или проверьте путь в настройках запуска.`);
    error.status = 400;
    throw error;
  }
  const javaBin = java.path;

  const argv = [];
  argv.push(`-Xms${Math.max(64, Number(mem.min) || 1024)}M`);
  argv.push(`-Xmx${Math.max(64, Number(mem.max) || 4096)}M`);
  argv.push(...gcArgs);
  argv.push(...jvmArgs);
  argv.push(...userJvm);
  if (!hasLibraryPath) argv.push(`-Djava.library.path=${nativesDir}`);
  if (!hasCp) argv.push('-cp', map.classpath);

  // --- game-аргументы ---
  let gameArgs = [];
  for (const a of v.game) {
    const vals = evalArgValue(a, features);
    if (vals) gameArgs.push(...vals.map((x) => subst(x, map)));
  }
  gameArgs = gameArgs.map((a) => subst(a, map));

  if (customResolution) {
    gameArgs.push('--width', String(res.width || 854), '--height', String(res.height || 480));
  }
  if (demo) gameArgs.push('--demo');
  const qp = supportsQuickPlay(v.id);
  const srv = supportsServerArg(v.id);
  if (quickPlay === 'singleplayer' && opts.worldName && qp) gameArgs.push('--quickPlaySingleplayer', opts.worldName);
  if (quickPlay === 'multiplayer' && opts.serverAddress && srv) {
    const [h, p] = splitAddress(opts.serverAddress);
    gameArgs.push('--server', h);
    if (p) gameArgs.push('--port', p);
  }
  gameArgs.push(...tokenize(preset.gameArgs ?? state.settings.gameArgs));
  gameArgs.push(...extraGameArgs);

  const wrapper = tokenize(preset.wrapper || '');
  const full = [
    ...wrapper,
    javaBin,
    ...argv,
    v.mainClass || 'net.minecraft.client.main.Main',
    ...gameArgs,
  ];

  return {
    command: javaBin,
    wrapper,
    argv: full,
    cwd: gd,
    mainClass: v.mainClass,
    version: { id: v.id, rootId: v.rootId, type: v.type },
    javaRequired: requiredJava(v),
    javaFound: java,
    env: preset.env || {},
    classpathCount: map.classpath.split(path.delimiter).length,
    displayCommand: full.map(shellQuote).join(' '),
  };
}

function splitAddress(addr) {
  // "host:port" | "[v6]:port" | "host"
  const m = /^\[([^\]]+)\]:(\d+)$/.exec(addr);
  if (m) return [m[1], m[2]];
  const i = addr.lastIndexOf(':');
  if (i > 0 && /^\d+$/.test(addr.slice(i + 1))) return [addr.slice(0, i), addr.slice(i + 1)];
  return [addr, ''];
}

export function instanceGameDir(instanceId) {
  const inst = getInstance(instanceId);
  if (!inst) return gameDir();
  return path.join(GAME_ROOT, '..', 'instances', instanceId, 'game');
}

export function buildClasspath(v, features) {
  const parts = [];
  for (const entry of v.libraries) {
    const l = entry.lib;
    if (!applies(l.rules, features)) continue;
    if (l.natives && l.natives[OS_KEY] && !l.downloads?.artifact) continue; // только нативы
    let p = l.downloads?.artifact?.path || (l.name ? mavenPath(l.name) : null);
    if (!p) continue;
    parts.push(path.join(librariesDir(), p));
  }
  // jar корневой версии
  parts.push(path.join(versionsDir(), v.rootId, v.rootId + '.jar'));
  return parts.join(path.delimiter);
}

/** Есть ли в версии аргумент --quickPlaySingleplayer (появился в 1.20). */
export function supportsQuickPlay(id) {
  let m = /^(\d+)\.(\d+)/.exec(id);
  if (m) {
    const major = +m[1], minor = +m[2];
    if (major > 1) return true;
    return major === 1 && minor >= 20;
  }
  m = /^(\d{2})w(\d{2})/.exec(id);
  if (m) return +m[1] >= 24; // снапшоты 24w+
  return false;
}

/** Есть ли --server/--port (с 1.6; старые альфы/беты — нет). */
export function supportsServerArg(id) {
  if (/^(a|b)\d/i.test(id)) return false;
  let m = /^(\d+)\.(\d+)/.exec(id);
  if (m) return +m[1] > 1 || +m[2] >= 6;
  if (/^(rc|pre|inf|custom)/i.test(id)) return false;
  if (/^\d{2}w/.test(id)) return true;
  if (/^1\./.test(id)) return false;
  return true;
}

export function gcFlags(kind) {
  if (kind === 'aikar') return [
    '-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions', '-XX:+DisableExplicitGC', '-XX:+AlwaysPreTouch',
    '-XX:G1NewSizePercent=30', '-XX:G1MaxNewSizePercent=40', '-XX:G1HeapRegionSize=8M',
    '-XX:G1ReservePercent=20', '-XX:G1HeapWastePercent=5', '-XX:G1MixedGCCountTarget=4',
    '-XX:InitiatingHeapOccupancyPercent=15', '-XX:G1MixedGCLiveThresholdPercent=90',
    '-XX:G1RSetUpdatingPauseTimePercent=5', '-XX:SurvivorRatio=32',
    '-XX:+PerfDisableSharedMem', '-XX:MaxTenuringThreshold=1',
    '-Dusing.aikars.flags=https://mcflags.emc.gs', '-Daikars.new.flags=true',
  ];
  if (kind === 'custom') return [];
  return ['-XX:+UseG1GC', '-XX:+UnlockExperimentalVMOptions', '-XX:MaxGCPauseMillis=50'];
}

export function tokenize(s) {
  if (!s) return [];
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function shellQuote(s) {
  s = String(s);
  if (/^[a-zA-Z0-9_\-./:\\=+,@%^]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

// ---------- Natives ----------

export async function extractNatives(v, features) {
  const nativesDir = path.join(versionsDir(), v.rootId, `${v.rootId}-natives`);
  await fsp.mkdir(nativesDir, { recursive: true });
  const zips = [];
  for (const entry of v.libraries) {
    const l = entry.lib;
    if (!l.natives || !l.natives[OS_KEY]) continue;
    if (!applies(l.rules, features)) continue;
    const cls = l.natives[OS_KEY].replace('${arch}', os.arch().includes('64') ? '64' : '32');
    const p = l.downloads?.classifiers?.[cls]?.path || (l.name ? mavenPath(l.name + ':' + cls) : null);
    if (!p) continue;
    const abs = path.join(librariesDir(), p);
    if (fs.existsSync(abs)) zips.push({ abs, exclude: l.extract?.exclude || [] });
  }
  const marker = path.join(nativesDir, '.extracted');
  const sig = crypto.createHash('sha1').update(zips.map((z) => z.abs + fs.statSync(z.abs).mtimeMs).join('|')).digest('hex');
  try {
    if ((await fsp.readFile(marker, 'utf8')) === sig) return nativesDir;
  } catch { /* извлечь заново */ }

  for (const f of fs.readdirSync(nativesDir)) {
    if (f === '.extracted') continue;
    await fsp.rm(path.join(nativesDir, f), { recursive: true, force: true }).catch(() => {});
  }
  for (const z of zips) {
    const zip = new AdmZip(z.abs);
    for (const e of zip.getEntries()) {
      if (e.isDirectory) continue;
      const name = e.entryName.replace(/\\/g, '/');
      if (name.startsWith('META-INF/')) continue;
      if (z.exclude.some((x) => name.startsWith(x))) continue;
      const target = path.join(nativesDir, path.basename(name));
      if (!target.startsWith(nativesDir)) continue;
      await fsp.writeFile(target, e.getData());
    }
  }
  await fsp.writeFile(marker, sig);
  return nativesDir;
}

// ---------- Запуск процесса ----------

export const runs = new Map();
let runSeq = 0;

const LAN_PATTERNS = [
  /Started a local server on port (\d+)/i,
  /Listening on (?:\[?[\d.]+\]?|\*|0\.0\.0\.0):(\d+)/i,
  /local(?:ly)?(?:\s+server)?\s+(?:on|:)\s+(?:port\s+)?(\d+)/i,
  /You can now play in this world![^(]*\((?:[^)]*?:)?(\d+)\)/i,
  /Local:\s+\S*?:(\d+)/i,
];

export function startRun({ cmd, account, instanceId, versionId, worldName, serverAddress, label }) {
  const id = 'run_' + (++runSeq) + '_' + Date.now().toString(36);
  const java = cmd.command;
  const args = cmd.argv.slice(cmd.wrapper.length + 1);
  const logFile = path.join(LOGS, `launch-${new Date().toISOString().replace(/[:.]/g, '-')}-${versionId}.log`);

  let proc;
  try {
    proc = spawn(java, args, { cwd: cmd.cwd, env: { ...process.env, ...(cmd.env || {}) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error('Не удалось запустить Java: ' + e.message);
  }

  const run = {
    id, proc, logFile, startedAt: Date.now(), versionId, instanceId,
    label: label || versionId, worldName: worldName || '', serverAddress: serverAddress || '',
    lanPort: 0, exitCode: null, cmd,
  };
  runs.set(id, run);

  const logStream = fs.createWriteStream(logFile, { flags: 'a' });
  const broadcast = (obj) => {
    const payload = JSON.stringify({ topic: 'run:' + id, ...obj });
    for (const c of wsClients) {
      try { if (c.readyState === 1) c.send(payload); } catch {}
    }
  };

  let buf = '';
  run.logSeq = 0;
  const onChunk = (chunk) => {
    logStream.write(chunk);
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!run.lanPort) {
        for (const re of LAN_PATTERNS) {
          const m = re.exec(line);
          if (m) { run.lanPort = parseInt(m[1], 10); broadcast({ e: 'lan', port: run.lanPort }); break; }
        }
      }
      broadcast({ e: 'log', line, seq: run.logSeq++ });
    }
  };
  proc.stdout.on('data', onChunk);
  proc.stderr.on('data', onChunk);

  proc.on('error', (err) => {
    run.exitCode = -1;
    broadcast({ e: 'log', line: 'Ошибка запуска: ' + err.message });
    broadcast({ e: 'exit', code: -1, error: err.message });
    logStream.end();
  });
  proc.on('close', (code) => {
    run.exitCode = code;
    broadcast({ e: 'exit', code });
    logStream.end();
    setTimeout(() => runs.delete(id), 60_000);
  });

  return run;
}

export function stopRun(id) {
  const run = runs.get(id);
  if (!run || run.exitCode !== null) return { ok: false, reason: 'not running' };
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(run.proc.pid), '/t', '/f']);
    else run.proc.kill('SIGTERM');
    setTimeout(() => { try { if (run.exitCode === null) run.proc.kill('SIGKILL'); } catch {} }, 5000);
  } catch (e) {
    return { ok: false, reason: e.message };
  }
  return { ok: true };
}

/** WS-клиенты для трансляции логов (заполняется index.js). */
export const wsClients = new Set();

// ---------- options.txt (fullscreen) ----------

export async function patchOptions(gd, patch) {
  const file = path.join(gd, 'options.txt');
  let text = '';
  try { text = await fsp.readFile(file, 'utf8'); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  for (const [k, v] of Object.entries(patch)) {
    const re = new RegExp(`^${k}:.*$`, 'm');
    if (re.test(text)) text = text.replace(re, `${k}:${v}`);
    else text += `${text && !text.endsWith('\n') ? '\n' : ''}${k}:${v}\n`;
  }
  await fsp.mkdir(gd, { recursive: true });
  await fsp.writeFile(file, text);
}
