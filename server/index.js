// Alternate Launcher — сервер: статика UI + API + WebSocket.
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import {
  ROOT, DATA, GAME_ROOT, INSTANCES, LOGS, UPLOADS, TMP, IS_COMPILED, PUBLIC_DIR,
  readJson, writeJson, formatBytes, formatUuid, offlineUuid, uid,
} from './util.js';
import {
  state, saveSettings, saveAccounts, addAccount, getAccount, setActiveAccount,
  removeAccount, createInstance, getInstance, updateInstance, removeInstance, saveInstances,
  saveQuickplay, pushHistory, upsertServer, saveFriends, upsertFriend, removeFriend,
  DEFAULT_SETTINGS,
} from './store.js';
import {
  existsBatch, writeFileChecked, writeManyBase64, listDir, removePath, mkdirp, gameDir, resolveVirtual,
} from './fsapi.js';
import {
  prepare, buildCommand, startRun, stopRun, runs, findJava, inspectJava, saveVersionJson,
  versionsDir, instanceGameDir, patchOptions, wsClients, requiredJava, loadVersionJson,
  supportsQuickPlay, supportsServerArg, resolveChain, mergeVersions, extractNatives,
} from './launch.js';
import { analyzePack, applyPack, uploadPath } from './packs.js';
import { readServersDat, readLevelDat } from './nbt.js';
import { handleConnection, listFriends, addFriendLocal, deleteFriend, friendCode, peersOnline } from './friends.js';
import { refreshMicrosoft, uploadSkinToMojang } from './auth.js';
import { bundledJavas, extractJavaArchive, JAVA_DIR } from './java.js';
import { installJava } from './mojang-java.js';
import { installForge } from './loaders.js';
import { lookupHash, uploadScan, scanStatus, SCAN_LIMIT } from './virustotal.js';
import AdmZip from 'adm-zip';
import { accountSkinPath, listRecentSkins, recentSkinPath, saveSkin, seedRecentSkins } from './skins.js';

const PORT = process.env.AL_DESKTOP ? 0 : Number(process.env.PORT || 3000);
const app = express();
app.disable('x-powered-by');
// Desktop-сервер доступен только окну приложения с непредсказуемой сессионной cookie.
const desktopToken = process.env.AL_DESKTOP_TOKEN || '';
delete process.env.AL_DESKTOP_TOKEN;
function desktopAuthorized(req) {
  const host = req.headers.host || '';
  const origin = req.headers.origin;
  if (!process.env.AL_DESKTOP) {
    // Скомпилированный browser-fallback доступен только через loopback и не
    // принимает кросс-сайтовые запросы к локальным файлам или WebSocket.
    if (!IS_COMPILED) return true;
    const port = server.address()?.port;
    const valid = host === `127.0.0.1:${port}` || host === `localhost:${port}`;
    return valid && (!origin || origin === `http://${host}`);
  }
  const expected = `127.0.0.1:${server.address()?.port}`;
  if (host !== expected || (origin && origin !== `http://${expected}`)) return false;
  const cookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('al_session='));
  const supplied = cookie?.slice('al_session='.length) || '';
  const a = Buffer.from(supplied); const b = Buffer.from(desktopToken);
  return !!desktopToken && a.length === b.length && crypto.timingSafeEqual(a, b);
}
app.use((req, res, next) => desktopAuthorized(req) ? next() : res.sendStatus(403));
app.use(express.json({ limit: '100mb' }));

// ---------- утилиты ----------
function ok(res, data = {}) { res.json({ ok: true, ...data }); }
function asyncRoute(fn) {
  return (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
    res.status(e.status || 500).json({ ok: false, error: e.message || String(e) });
  });
}

// ---------- здоровье / инфо ----------
app.get('/api/health', (req, res) => {
  res.json({ ok: true, name: 'Alternate Launcher', version: '1.3.0-beta.1', time: Date.now() });
});

app.get('/api/launcher-info', asyncRoute(async (req, res) => {
  const java = findJava();
  res.json({
    ok: true,
    platform: process.platform,
    arch: process.arch,
    totalMemBytes: os.totalmem(),
    totalMemText: formatBytes(os.totalmem()),
    gameDir: gameDir(),
    dataDir: DATA,
    java,
    node: process.version,
    instancesCount: state.instances.length,
    accountsCount: state.accounts.accounts.length,
  });
}));

// ---------- настройки ----------
app.get('/api/settings', (req, res) => res.json({ ok: true, settings: state.settings }));

app.post('/api/settings', asyncRoute(async (req, res) => {
  const patch = req.body || {};
  delete patch.launchPresets; // пресеты — отдельно
  const settings = saveSettings(patch);
  res.json({ ok: true, settings });
}));

app.post('/api/settings/reset', (req, res) => {
  const presets = state.settings.launchPresets || [];
  const activePresetId = state.settings.activePresetId || '';
  saveSettings({ ...DEFAULT_SETTINGS, launchPresets: presets, activePresetId });
  res.json({ ok: true, settings: state.settings });
});

app.get('/api/presets', (req, res) => res.json({ ok: true, presets: state.settings.launchPresets || [], activeId: state.settings.activePresetId || '' }));

app.post('/api/presets', asyncRoute(async (req, res) => {
  const presets = state.settings.launchPresets || [];
  const p = req.body || {};
  if (p.id) {
    const i = presets.findIndex((x) => x.id === p.id);
    if (i < 0) throw new Error('Пресет не найден');
    presets[i] = { ...presets[i], ...p };
  } else {
    p.id = uid('preset_');
    presets.push(p);
  }
  saveSettings({ launchPresets: presets });
  res.json({ ok: true, presets });
}));

app.post('/api/presets/delete', asyncRoute(async (req, res) => {
  const presets = (state.settings.launchPresets || []).filter((x) => x.id !== req.body.id);
  const activeId = state.settings.activePresetId === req.body.id ? '' : state.settings.activePresetId;
  saveSettings({ launchPresets: presets, activePresetId: activeId });
  res.json({ ok: true, presets });
}));

app.post('/api/presets/active', asyncRoute(async (req, res) => {
  saveSettings({ activePresetId: req.body.id || '' });
  ok(res);
}));

// ---------- Java (встроенная + автозагрузка) ----------
app.get('/api/java', (req, res) => {
  const required = Number(req.query.required) || 0;
  const instance = req.query.instanceId ? getInstance(String(req.query.instanceId)) : null;
  if (req.query.instanceId && !instance) return res.status(404).json({ ok: false, error: 'Сборка не найдена' });
  const custom = instance?.overrides?.javaPath;
  const java = custom ? inspectJava(custom) : findJava(required);
  if (custom && (!java || java.major < required)) return res.status(400).json({ ok: false, error: `В сборке указан неподходящий путь Java${java ? ` (версия ${java.major})` : ''}. Для игры нужна Java ${required} или новее. Измените путь в настройках сборки.` });
  res.json({ ok: true, java, installed: bundledJavas(), dir: JAVA_DIR });
});

app.get('/api/java/required', asyncRoute(async (req, res) => {
  const v = mergeVersions(await resolveChain(String(req.query.versionId || '')));
  ok(res, { major: requiredJava(v), component: v.javaVersion?.component || null });
}));

// Приём архива Java частями (Blob из браузера, без base64).
app.post('/api/java/upload', express.raw({ type: '*/*', limit: '80mb' }), (req, res) => {
  const file = path.basename(String(req.headers['x-file'] || ''));
  if (!/^[A-Za-z0-9._-]+$/.test(file)) return res.status(400).json({ ok: false, error: 'Плохое имя файла' });
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buf.length) return res.status(400).json({ ok: false, error: 'Пустой блок' });
  const dest = path.join(UPLOADS, file);
  if (req.headers['x-first'] === '1') fs.writeFileSync(dest, buf);
  else fs.appendFileSync(dest, buf);
  ok(res, { size: fs.statSync(dest).size });
});

let javaInstallProgress = null;
app.get('/api/java/install/progress', (req, res) => ok(res, { progress: javaInstallProgress }));
app.post('/api/java/install', asyncRoute(async (req, res) => {
  if (javaInstallProgress) return res.status(409).json({ ok: false, error: 'Установка Java уже выполняется' });
  const controller = new AbortController();
  javaInstallProgress = { sub: 'Подготовка установки Java…' };
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const result = await installJava(req.body?.major, { component: req.body?.component, signal: controller.signal, onProgress: p => { javaInstallProgress = p; } });
    if (!controller.signal.aborted) ok(res, result);
  } finally { javaInstallProgress = null; }
}));

app.post('/api/java/extract', asyncRoute(async (req, res) => {
  const { file, major } = req.body || {};
  const src = path.join(UPLOADS, path.basename(String(file || '')));
  const r = extractJavaArchive(src, major);
  fs.rmSync(src, { force: true });
  ok(res, r);
}));

// ---------- файлы ----------
app.post('/api/fs/exists', asyncRoute(async (req, res) => {
  ok(res, { results: await existsBatch((req.body.paths || []).slice(0, 5000)) });
}));

app.post('/api/fs/write', asyncRoute(async (req, res) => {
  const vpath = req.headers['x-vpath'];
  const sha1 = req.headers['x-sha1'] || '';
  const size = Number(req.headers['x-size'] || 0);
  const skip = req.headers['x-skip'] === '1';
  if (!vpath) throw new Error('Нет x-vpath');
  const r = await writeFileChecked(req, { vpath, sha1: sha1 || undefined, size: size || undefined, skipIfExists: skip });
  ok(res, r);
}));

app.post('/api/fs/write-many', asyncRoute(async (req, res) => {
  const files = req.body.files || [];
  if (files.length > 2000) throw new Error('Слишком много файлов за раз');
  ok(res, { results: await writeManyBase64(files) });
}));

app.get('/api/fs/list', asyncRoute(async (req, res) => {
  ok(res, { entries: await listDir(req.query.vpath || 'game', { deep: Number(req.query.deep || 0) }) });
}));

app.post('/api/fs/mkdir', asyncRoute(async (req, res) => ok(res, await mkdirp(req.body.vpath))));

app.post('/api/fs/remove', asyncRoute(async (req, res) => ok(res, await removePath(req.body.vpath))));

app.post('/api/fs/rename', asyncRoute(async (req, res) => {
  const { vpath, newName } = req.body;
  if (!/^[^/\\]+$/.test(newName || '')) throw new Error('Некорректное имя файла');
  const abs = resolveVirtual(vpath);
  const to = path.join(path.dirname(abs), newName);
  if (!to.startsWith(path.dirname(abs) + path.sep)) throw new Error('Некорректный путь');
  await fsp.rename(abs, to);
  ok(res, { to: newName });
}));

app.post('/api/fs/read-binary', asyncRoute(async (req, res) => {
  const abs = resolveVirtual(req.body.vpath);
  const buf = await fsp.readFile(abs);
  if (buf.length > 30 * 1024 * 1024) throw new Error('Файл слишком большой');
  ok(res, { data: buf.toString('base64'), size: buf.length });
}));

app.post('/api/fs/read-text', asyncRoute(async (req, res) => {
  const abs = resolveVirtual(req.body.vpath);
  const text = await fsp.readFile(abs, 'utf8');
  ok(res, { text });
}));

// загрузка ZIP-сборки (потоком)
app.post('/api/packs/upload', asyncRoute(async (req, res) => {
  const id = 'up_' + crypto.randomBytes(6).toString('hex');
  const file = path.join(UPLOADS, id + '.zip');
  await fsp.mkdir(UPLOADS, { recursive: true });
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    req.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    req.on('error', reject);
  });
  const st = await fsp.stat(file);
  ok(res, { id, bytes: st.size, bytesText: formatBytes(st.size) });
}));

// ---------- версии ----------
app.get('/api/versions/installed', asyncRoute(async (req, res) => {
  const out = [];
  const root = versionsDir();
  let dirs = [];
  try { dirs = await fsp.readdir(root, { withFileTypes: true }); } catch {}
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    try {
      const json = JSON.parse(await fsp.readFile(path.join(root, d.name, d.name + '.json'), 'utf8'));
      let jar = false;
      try {
        const jarId = json.inheritsFrom || json.id;
        jar = fs.existsSync(path.join(root, jarId, jarId + '.jar')) || fs.existsSync(path.join(root, d.name, d.name + '.jar'));
      } catch {}
      out.push({
        id: json.id || d.name,
        type: json.type || 'release',
        inheritsFrom: json.inheritsFrom || null,
        mainClass: json.mainClass || null,
        javaRequired: json.javaVersion?.majorVersion || requiredJava(json),
        hasJar: jar,
      });
    } catch { /* битый json — пропускаем */ }
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  ok(res, { versions: out });
}));

app.post('/api/versions/save', asyncRoute(async (req, res) => {
  const r = await saveVersionJson(req.body.json);
  ok(res, r);
}));

app.post('/api/versions/delete', asyncRoute(async (req, res) => {
  const id = String(req.body.id || '');
  if (!/^[\w.\-+]+$/.test(id)) throw new Error('Некорректный id');
  await fsp.rm(path.join(versionsDir(), id), { recursive: true, force: true });
  ok(res);
}));

app.post('/api/versions/prepare', asyncRoute(async (req, res) => {
  const plan = await prepare(req.body || {});
  try { plan.javaRequired = requiredJava(mergeVersions(await resolveChain(String(req.body.versionId)))); } catch { plan.javaRequired = 0; }
  ok(res, plan);
}));

// ---------- запуск ----------
function activePreset() {
  const id = state.settings.activePresetId;
  return (state.settings.launchPresets || []).find((p) => p.id === id) || {};
}

app.post('/api/launch/preview', asyncRoute(async (req, res) => {
  const b = req.body || {};
  const account = b.accountId ? getAccount(b.accountId) : getAccount(state.accounts.activeId);
  const cmd = await buildCommand({
    versionId: b.versionId,
    account,
    instanceId: b.instanceId || '',
    worldName: b.worldName || '',
    serverAddress: b.serverAddress || '',
    demo: b.demo ?? state.settings.demo,
    customResolution: b.customResolution || null,
    quickPlay: b.worldName ? 'singleplayer' : b.serverAddress ? 'multiplayer' : null,
    preset: { ...activePreset(), ...(b.presetOverrides || {}) },
  });
  res.json({ ok: true, command: cmd });
}));

app.post('/api/launch', asyncRoute(async (req, res) => {
  const b = req.body || {};
  const account = b.accountId ? getAccount(b.accountId) : getAccount(state.accounts.activeId);
  if (!account) throw new Error('Нет аккаунта — добавьте его на вкладке «Аккаунты»');
  if (!b.versionId) throw new Error('Не выбрана версия');

  const preset = { ...activePreset(), ...(b.presetOverrides || {}) };
  const quickPlay = b.worldName ? 'singleplayer' : b.serverAddress ? 'multiplayer' : null;
  const cmd = await buildCommand({
    versionId: b.versionId,
    account,
    instanceId: b.instanceId || '',
    worldName: b.worldName || '',
    serverAddress: b.serverAddress || '',
    demo: b.demo ?? state.settings.demo,
    customResolution: b.customResolution !== undefined ? b.customResolution : (b.useResolution ? state.settings.resolution : null),
    quickPlay,
    preset,
  });

  // Старые версии используют отдельные native-классификаторы.
  const resolvedVersion = mergeVersions(await resolveChain(b.versionId));
  await extractNatives(resolvedVersion, { has_custom_resolution: !!b.customResolution, is_demo_user: !!b.demo,
    has_quick_plays_support: !!quickPlay, is_quick_play_singleplayer: quickPlay === 'singleplayer',
    is_quick_play_multiplayer: quickPlay === 'multiplayer', is_quick_play_realms: false });
  // fullscreen → options.txt
  const gd = b.instanceId ? instanceGameDir(b.instanceId) : gameDir();
  await patchOptions(gd, { fullscreen: state.settings.resolution?.fullscreen ? 'true' : 'false' });

  const label = b.label || (b.worldName ? `Мир: ${b.worldName}` : b.serverAddress ? `Сервер: ${b.serverAddress}` : b.versionId);
  let warn2 = null;
  if (b.worldName && !supportsQuickPlay(b.versionId)) warn2 = `Версия ${b.versionId} не умеет автозапуск мира (--quickPlay*) — игра откроется в главном меню.`;
  if (b.serverAddress && !supportsServerArg(b.versionId)) warn2 = `Версия ${b.versionId} не поддерживает --server — подключитесь к ${b.serverAddress} вручную.`;
  const run = startRun({
    cmd, account, instanceId: b.instanceId || '', versionId: b.versionId,
    worldName: b.worldName || '', serverAddress: b.serverAddress || '', label,
  });

  pushHistory({
    type: b.worldName ? 'world' : b.serverAddress ? 'server' : 'version',
    key: b.worldName || b.serverAddress || b.versionId,
    label,
    detail: b.versionId + (b.instanceId ? ` · ${getInstance(b.instanceId)?.name || ''}` : ''),
    launch: {
      versionId: b.versionId,
      instanceId: b.instanceId || '',
      worldName: b.worldName || '',
      serverAddress: b.serverAddress || '',
      demo: !!b.demo,
    },
  });
  if (b.instanceId) updateInstance(b.instanceId, { lastPlayed: Date.now() });

  res.json({
    ok: true,
    runId: run.id,
    command: cmd.displayCommand,
    javaRequired: cmd.javaRequired,
    javaFound: cmd.javaFound,
    warning: warn2,
  });
}));

app.get('/api/runs', (req, res) => {
  const list = [...runs.values()].map((r) => ({
    id: r.id, label: r.label, versionId: r.versionId, instanceId: r.instanceId,
    startedAt: r.startedAt, lanPort: r.lanPort, exitCode: r.exitCode, pid: r.proc.pid,
  }));
  res.json({ ok: true, runs: list });
});

app.post('/api/launch/stop', (req, res) => ok(res, stopRun(req.body.runId)));

app.get('/api/runs/:id/info', (req, res) => {
  const r = runs.get(req.params.id);
  if (!r) return res.status(404).json({ ok: false, error: 'Запуск не найден' });
  res.json({ ok: true, run: { id: r.id, lanPort: r.lanPort, exitCode: r.exitCode, logFile: r.logFile } });
});

app.get('/api/runs/:id/log', asyncRoute(async (req, res) => {
  const r = runs.get(req.params.id);
  if (!r) throw new Error('Запуск не найден');
  let text = '';
  try {
    const buf = await fsp.readFile(r.logFile);
    text = buf.length > 512 * 1024 ? buf.subarray(buf.length - 512 * 1024).toString('utf8') : buf.toString('utf8');
  } catch { /* файла ещё нет */ }
  res.json({ ok: true, text, exitCode: r.exitCode, lanPort: r.lanPort });
}));

// ---------- аккаунты ----------
function sanitizeAccount(a) {
  const { accessToken, refreshToken, ...rest } = a;
  return {
    ...rest,
    hasToken: !!accessToken,
    tokenExpired: a.type === 'microsoft' && a.mcExpiresAt ? a.mcExpiresAt < Date.now() : false,
  };
}

app.get('/api/accounts', (req, res) => {
  res.json({
    ok: true,
    activeId: state.accounts.activeId,
    accounts: state.accounts.accounts.map(sanitizeAccount),
  });
});

app.post('/api/accounts/offline', asyncRoute(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw new Error('Ник: 3–16 символов, латиница, цифры и _');
  const acc = addAccount({
    type: 'offline', name,
    uuid: formatUuid(offlineUuid(name)),
    accessToken: '0', lastUsed: Date.now(),
  });
  res.json({ ok: true, account: sanitizeAccount(acc), activeId: state.accounts.activeId });
}));

app.post('/api/accounts/microsoft', asyncRoute(async (req, res) => {
  const b = req.body || {};
  if (!b.uuid || !b.name || !b.accessToken) throw new Error('Неполные данные аккаунта');
  const acc = addAccount({
    type: 'microsoft',
    name: b.name,
    uuid: formatUuid(b.uuid),
    accessToken: b.accessToken,
    refreshToken: b.refreshToken || '',
    mcExpiresAt: b.mcExpiresAt || Date.now() + 24 * 3600 * 1000,
    msExpiresAt: b.msExpiresAt || 0,
    xuid: b.xuid || '',
    lastUsed: Date.now(),
  });
  res.json({ ok: true, account: sanitizeAccount(acc), activeId: state.accounts.activeId });
}));

app.post('/api/accounts/update', asyncRoute(async (req, res) => {
  const acc = getAccount(req.body.id);
  if (!acc) return res.status(404).json({ ok: false, error: 'Аккаунт не найден' });
  const label = String(req.body.label || '').trim();
  if (label.length > 32) return res.status(400).json({ ok: false, error: 'Название профиля — не более 32 символов' });
  if (acc.type === 'offline') {
    const name = String(req.body.name || '').trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) return res.status(400).json({ ok: false, error: 'Ник: 3–16 символов, латиница, цифры и _' });
    const uuid = formatUuid(offlineUuid(name));
    if (state.accounts.accounts.some(a => a.id !== acc.id && a.type === 'offline' && a.uuid === uuid)) return res.status(409).json({ ok: false, error: 'Такой оффлайн-аккаунт уже существует' });
    if (uuid !== acc.uuid && acc.skin?.file && accountSkinPath(acc.uuid) && fs.existsSync(accountSkinPath(acc.uuid))) {
      await fsp.copyFile(accountSkinPath(acc.uuid), accountSkinPath(uuid));
      acc.skin = { ...acc.skin, file: uuid + '.png', updatedAt: Date.now() };
    }
    acc.name = name;
    acc.uuid = uuid;
  }
  acc.label = label;
  saveAccounts();
  res.json({ ok: true, account: sanitizeAccount(acc) });
}));

app.post('/api/accounts/active', (req, res) => {
  const acc = setActiveAccount(req.body.id);
  res.json({ ok: !!acc, activeId: state.accounts.activeId });
});

app.post('/api/accounts/delete', (req, res) => {
  removeAccount(req.body.id);
  res.json({ ok: true, activeId: state.accounts.activeId });
});

app.post('/api/accounts/refresh', asyncRoute(async (req, res) => {
  const acc = getAccount(req.body.id);
  if (!acc) throw new Error('Аккаунт не найден');
  if (acc.type !== 'microsoft') throw new Error('Не нужен');
  await refreshMicrosoft(acc);
  res.json({ ok: true, account: sanitizeAccount(acc) });
}));

// ---------- скины ----------
async function applySkin(acc, buf, model, record = true) {
  seedRecentSkins(state.accounts.accounts);
  await saveSkin(acc, buf, model, { record });
  saveAccounts();
  let mojang = false, mojangError = null;
  if (acc.type === 'microsoft') {
    try { await uploadSkinToMojang(acc, buf, model); mojang = true; }
    catch (e) { mojangError = e.message; }
  }
  return { ok: true, saved: true, mojang, mojangError };
}

app.get('/api/skins/recent', (req, res) => {
  seedRecentSkins(state.accounts.accounts);
  res.json({ ok: true, skins: listRecentSkins() });
});
app.get('/api/skins/recent/:id', (req, res) => {
  const file = recentSkinPath(req.params.id);
  if (!file || !fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.type('png').sendFile(file);
});
app.post('/api/skins/apply', asyncRoute(async (req, res) => {
  const acc = getAccount(req.body.accountId);
  const selected = listRecentSkins().find(s => s.id === req.body.id);
  if (!acc || !selected) return res.status(404).json({ ok: false, error: 'Аккаунт или скин не найден' });
  const buf = await fsp.readFile(recentSkinPath(selected.id));
  res.json(await applySkin(acc, buf, selected.model, false));
}));
// Кэш текущего официального скина без повторной отправки на серверы Mojang.
app.post('/api/skins/cache', asyncRoute(async (req, res) => {
  const acc = state.accounts.accounts.find(a => a.uuid === String(req.headers['x-uuid'] || '') && a.type === 'microsoft');
  if (!acc) return res.status(404).json({ ok: false, error: 'Аккаунт не найден' });
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 2 * 1024 * 1024) return res.status(413).json({ ok: false, error: 'Файл больше 2 МБ' }); chunks.push(c); }
  await saveSkin(acc, Buffer.concat(chunks), req.headers['x-model'] === 'slim' ? 'slim' : 'classic', { record: false });
  saveAccounts(); ok(res);
}));
app.post('/api/skins/upload', asyncRoute(async (req, res) => {
  const uuid = String(req.headers['x-uuid'] || '');
  const acc = state.accounts.accounts.find(a => a.uuid === uuid);
  if (!acc) return res.status(404).json({ ok: false, error: 'Аккаунт не найден' });
  const model = String(req.headers['x-model'] || 'auto');
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 2 * 1024 * 1024) return res.status(413).json({ ok: false, error: 'Файл больше 2 МБ' });
    chunks.push(c);
  }
  res.json(await applySkin(acc, Buffer.concat(chunks), model));
}));
app.get('/api/skins/:uuid', (req, res) => {
  const file = accountSkinPath(req.params.uuid);
  if (!file || !fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'no-cache');
  res.type('png').sendFile(file);
});

// Официальные установщики Forge и NeoForge (с проверкой SHA-1).
app.post('/api/loaders/install', asyncRoute(async (req, res) => {
  const controller = new AbortController();
  res.on('close', () => { if (!res.writableEnded) controller.abort(); });
  const version = await installForge({ ...req.body, signal: controller.signal });
  if (!controller.signal.aborted) ok(res, { version });
}));

// ---------- сборки ----------
app.get('/api/instances', asyncRoute(async (req, res) => {
  const out = [];
  for (const inst of state.instances) {
    const gdir = path.join(INSTANCES, inst.id, 'game');
    let mods = 0, worlds = 0;
    try { mods = (await fsp.readdir(path.join(gdir, 'mods'))).filter((f) => f.endsWith('.jar')).length; } catch {}
    try { worlds = (await fsp.readdir(path.join(gdir, 'saves'))).filter((f) => !f.startsWith('.')).length; } catch {}
    let versionInstalled = false;
    try { versionInstalled = fs.existsSync(path.join(versionsDir(), inst.version, inst.version + '.json')); } catch {}
    out.push({ ...inst, mods, worlds, versionInstalled });
  }
  out.sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
  res.json({ ok: true, instances: out });
}));

app.post('/api/instances', asyncRoute(async (req, res) => {
  const { name, version, description } = req.body;
  if (!name || !version) throw new Error('Нужны название и версия');
  const inst = createInstance({ name: String(name).slice(0, 64), version, description: String(description || '').slice(0, 300) });
  await fsp.mkdir(path.join(INSTANCES, inst.id, 'game'), { recursive: true });
  res.json({ ok: true, instance: inst });
}));

app.post('/api/instances/update', asyncRoute(async (req, res) => {
  const inst = updateInstance(req.body.id, req.body.patch || {});
  if (!inst) throw new Error('Не найдена');
  res.json({ ok: true, instance: inst });
}));

app.post('/api/instances/delete', asyncRoute(async (req, res) => {
  const inst = getInstance(req.body.id);
  if (!inst) throw new Error('Не найдена');
  removeInstance(inst.id);
  if (req.body.deleteFiles) await fsp.rm(path.join(INSTANCES, inst.id), { recursive: true, force: true });
  ok(res);
}));

app.get('/api/instances/:id/icon', (req, res) => {
  const file = path.join(INSTANCES, req.params.id, 'icon.png');
  if (!fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'no-cache');
  fs.createReadStream(file).pipe(res);
});

app.get('/api/instances/:id/export', asyncRoute(async (req, res) => {
  const inst = getInstance(req.params.id);
  if (!inst) throw new Error('Сборка не найдена');
  const root = instanceGameDir(req.params.id);
  if (!fs.existsSync(root)) throw new Error('Папка сборки пуста');
  const zip = new AdmZip();
  zip.addLocalFolder(root);
  const buf = zip.toBuffer();
  const name = String(inst.name || inst.id).replace(/[^\wА-Яа-я .-]/g, '') || 'instance';
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name + '.zip')}`);
  res.end(buf);
}));

app.get('/api/instances/:id/files', asyncRoute(async (req, res) => {
  const inst = getInstance(req.params.id);
  if (!inst) throw new Error('Не найдена');
  const sub = String(req.query.sub || 'mods').replace(/[^a-zA-Z0-9_\-]/g, '');
  ok(res, { entries: await listDir(`instances:${inst.id}/game/${sub}`) });
}));

app.post('/api/instances/:id/icon', asyncRoute(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const buf = Buffer.concat(chunks);
  const file = path.join(INSTANCES, req.params.id, 'icon.png');
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, buf);
  updateInstance(req.params.id, { icon: 'icon.png' });
  ok(res);
}));

// ---------- быстрая игра ----------
async function scanWorlds() {
  const roots = [{ key: 'game', dir: gameDir() }];
  for (const inst of state.instances) roots.push({ key: 'inst:' + inst.id, dir: path.join(INSTANCES, inst.id, 'game') });
  const worlds = [];
  for (const r of roots) {
    let names = [];
    try { names = await fsp.readdir(path.join(r.dir, 'saves')); } catch { continue; }
    for (const n of names) {
      if (n.startsWith('.')) continue;
      const level = path.join(r.dir, 'saves', n, 'level.dat');
      let info = { levelName: n, version: '' };
      try { info = readLevelDat(await fsp.readFile(level)); } catch {}
      let st = null;
      try { st = await fsp.stat(path.join(r.dir, 'saves', n)); } catch {}
      worlds.push({
        key: r.key + '/' + n,
        folder: n,
        name: info.levelName || n,
        version: info.version || '',
        root: r.key,
        mtime: st?.mtimeMs || 0,
        mtimeText: st ? new Date(st.mtimeMs).toLocaleString('ru-RU') : '',
      });
    }
  }
  worlds.sort((a, b) => b.mtime - a.mtime);
  return worlds;
}

async function scanServers() {
  const out = [];
  const roots = [{ key: 'game', dir: gameDir() }];
  for (const inst of state.instances) roots.push({ key: 'inst:' + inst.id, dir: path.join(INSTANCES, inst.id, 'game') });
  for (const r of roots) {
    try {
      const list = readServersDat(await fsp.readFile(path.join(r.dir, 'servers.dat')));
      for (const s of list) out.push({ ...s, root: r.key, source: 'servers.dat' });
    } catch { /* нет файла */ }
  }
  return out;
}

app.get('/api/quickplay', asyncRoute(async (req, res) => {
  const [worlds, servers] = await Promise.all([scanWorlds(), scanServers()]);
  res.json({
    ok: true,
    worlds,
    datServers: servers,
    manualServers: state.quickplay.servers,
    history: state.quickplay.history,
  });
}));

app.post('/api/quickplay/servers', asyncRoute(async (req, res) => {
  const { name, address } = req.body;
  if (!address) throw new Error('Нужен адрес');
  upsertServer({ name: name || address, address, lastPlayed: Date.now() });
  ok(res, { servers: state.quickplay.servers });
}));

app.post('/api/quickplay/servers/delete', asyncRoute(async (req, res) => {
  state.quickplay.servers = state.quickplay.servers.filter((s) => s.id !== req.body.id);
  saveQuickplay();
  ok(res, { servers: state.quickplay.servers });
}));

app.post('/api/quickplay/history/clear', (req, res) => {
  state.quickplay.history = [];
  saveQuickplay();
  ok(res);
});

// ---------- пакеты / мастерская ----------
app.post('/api/packs/analyze', asyncRoute(async (req, res) => {
  ok(res, { pack: await analyzePack(req.body.id) });
}));

app.post('/api/packs/apply', asyncRoute(async (req, res) => {
  ok(res, await applyPack(req.body.id, req.body));
}));

app.post('/api/packs/discard', asyncRoute(async (req, res) => {
  await fsp.rm(uploadPath(req.body.id), { force: true }).catch(() => {});
  ok(res);
}));

// ---------- друзья ----------
app.get('/api/friends', (req, res) => {
  res.json({ ok: true, code: friendCode(), friends: listFriends(), peers: peersOnline() });
});

app.post('/api/friends/add', (req, res) => {
  // локально просто добавляем; заявка уходит по WS (фронт)
  ok(res, { code: friendCode() });
});

app.post('/api/friends/accept', (req, res) => {
  const f = addFriendLocal({ id: req.body.id, name: req.body.name, code: req.body.code || '' });
  res.json({ ok: true, friends: listFriends() });
});

app.post('/api/friends/remove', (req, res) => {
  deleteFriend(req.body.id);
  res.json({ ok: true, friends: listFriends() });
});

app.get('/api/friends/session', asyncRoute(async (req, res) => {
  const nets = os.networkInterfaces();
  const lanIps = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) lanIps.push({ iface: name, ip: a.address });
      if (a.family === 'IPv6' && !a.internal && !a.address.startsWith('fe80')) lanIps.push({ iface: name, ip: a.address });
    }
  }
  const lastWithPort = [...runs.values()].filter((r) => r.lanPort).sort((a, b) => b.startedAt - a.startedAt)[0];
  res.json({
    ok: true,
    lanIps,
    hostname: os.hostname(),
    detectedPort: lastWithPort?.lanPort || 0,
    activeRuns: [...runs.values()].filter((r) => r.exitCode === null).map((r) => ({ id: r.id, label: r.label, lanPort: r.lanPort })),
  });
}));

// ---------- прокси (фолбэк для CORS при локальном запуске) ----------
const PROXY_ALLOW = [
  /^https:\/\/([a-z0-9.-]+\.)?mojang\.com\//i,
  /^https:\/\/([a-z0-9.-]+\.)?minecraft\.net\//i,
  /^https:\/\/([a-z0-9.-]+\.)?minecraftservices\.com\//i,
  /^https:\/\/([a-z0-9.-]+\.)?xboxlive\.com\//i,
  /^https:\/\/([a-z0-9.-]+\.)?microsoftonline\.com\//i,
  /^https:\/\/([a-z0-9.-]+\.)?microsoft\.com\//i,
  /^https:\/\/([a-z0-9.-]+\.)?modrinth\.com\//i,
  /^https:\/\/([a-z0-9.-]+\.)?curseforge\.com\//i,
  /^https:\/\/([a-z0-9.-]+\.)?forgecdn\.net\//i,
  /^https:\/\/(?:api|files|cdn)\.feed-the-beast\.com\//i,
  /^https:\/\/api\.cfwidget\.com\//i,
  /^https:\/\/meta\.fabricmc\.net\//i,
  /^https:\/\/meta\.quiltmc\.org\//i,
  /^https:\/\/(?:files|maven)\.minecraftforge\.net\//i,
  /^https:\/\/maven\.neoforged\.net\//i,
  /^https:\/\/maven\.fabricmc\.net\//i,
  /^https:\/\/maven\.quiltmc\.org\//i,
  /^https:\/\/libraries\.minecraft\.net\//i,
  /^https:\/\/resources\.download\.minecraft\.net\//i,
  /^https:\/\/piston-[a-z]+\.mojang\.com\//i,
  /^https:\/\/launchermeta\.mojang\.com\//i,
  /^https:\/\/sessionserver\.mojang\.com\//i,
  /^https:\/\/api\.ipify\.org\//i,
];

async function proxyFetch(url, { method = 'GET', headers = {}, body = null } = {}) {
  const transport = globalThis.__launcherFetch || fetch;
  let res;
  for (let i = 0; i < 8; i++) {
    if (!PROXY_ALLOW.some((re) => re.test(url))) throw new Error('URL вне белого списка: ' + url);
    if (/^https:\/\/(?:api|files|cdn)\.feed-the-beast\.com\//i.test(url)) headers['User-Agent'] = 'AlternateLauncher/1.3 (github.com/Althelm/Alternate-Launcher)';
    res = await transport(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(120000) });
    if (![301, 302, 303, 307, 308].includes(res.status)) break;
    const location = res.headers.get('location');
    if (!location) throw new Error('Некорректное перенаправление');
    const next = new URL(location, url);
    if (next.origin !== new URL(url).origin) {
      headers = Object.fromEntries(Object.entries(headers).filter(([key]) => !/^(authorization|x-api-key|cookie)$/i.test(key)));
    }
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method.toUpperCase() === 'POST')) { method = 'GET'; body = null; }
    url = next.href; res = null;
  }
  if (!res) throw new Error('Слишком много перенаправлений');
  const buf = Buffer.from(await res.arrayBuffer());
  const hdrs = {};
  for (const k of ['content-type', 'content-length', 'etag', 'last-modified', 'x-remaining-minutes']) {
    if (res.headers.get(k)) hdrs[k] = res.headers.get(k);
  }
  return { status: res.status, headers: hdrs, body: buf.toString('base64'), base64: true };
}

app.post('/api/proxy', asyncRoute(async (req, res) => {
  const { url, method = 'GET', headers = {}, bodyBase64 } = req.body || {};
  const body = bodyBase64 ? Buffer.from(bodyBase64, 'base64') : null;
  const r = await proxyFetch(url, { method, headers, body });
  res.json(r);
}));

app.get('/api/proxy', asyncRoute(async (req, res) => {
  const r = await proxyFetch(String(req.query.url || ''), { method: 'GET' });
  res.status(r.status).json(r);
}));

// FTB разрешает сторонние клиенты и просит представляться собственным User-Agent.
async function ftbRequest(resource) {
  const url = `https://api.feed-the-beast.com/v1/modpacks/public/modpack/${resource}`;
  const transport = globalThis.__launcherFetch || fetch;
  const response = await transport(url, { headers: { 'User-Agent': 'AlternateLauncher/1.3 (github.com/Althelm/Alternate-Launcher)', accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`FTB: HTTP ${response.status}`);
  return response.json();
}
app.get('/api/ftb/search', asyncRoute(async (req, res) => {
  const term = String(req.query.term || '').trim();
  if (term.length < 3 || term.length > 100) return res.status(400).json({ ok:false, error:'Введите от 3 до 100 символов' });
  ok(res, await ftbRequest(`search/8?term=${encodeURIComponent(term)}`));
}));
app.get('/api/ftb/pack/:id/:version?', asyncRoute(async (req, res) => {
  if (!/^\d{1,12}$/.test(req.params.id) || (req.params.version && !/^\d{1,12}$/.test(req.params.version))) return res.status(400).json({ ok:false, error:'Некорректный номер сборки' });
  ok(res, await ftbRequest(req.params.id + (req.params.version ? '/' + req.params.version : '')));
}));

// Проверка файлов: ключ не сохраняем, загрузка разрешена только после явного согласия.
app.post('/api/scan/hash', asyncRoute(async (req, res) => ok(res, await lookupHash(req.body?.hash, req.body?.key))));
app.post('/api/scan/status', asyncRoute(async (req, res) => ok(res, await scanStatus(req.body?.id, req.body?.key))));
app.post('/api/scan/upload', asyncRoute(async (req, res) => {
  if (req.headers['x-scan-consent'] !== 'yes') return res.status(400).json({ ok: false, error: 'Нужно подтвердить отправку файла стороннему сервису' });
  const parts = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > SCAN_LIMIT) return res.status(413).json({ ok: false, error: 'Максимальный размер файла — 32 МБ' }); parts.push(c); }
  ok(res, await uploadScan(Buffer.concat(parts), req.headers['x-api-key']));
}));

// ---------- статика ----------
// DEV: файлы из public/. EXE: встроенная карта (server/embedded-public.js).
const embedded = await import('./embedded-public.js').catch(() => ({ EMBEDDED: {} }));
const EMBEDDED = embedded.EMBEDDED || {};

function sendEmbedded(res, rel) {
  const f = EMBEDDED[rel];
  if (!f) return false;
  res.setHeader('Content-Type', f.t);
  res.setHeader('Cache-Control', /\.(html|css|m?js)$/.test(rel) ? 'no-cache' : 'public, max-age=300');
  res.end(Buffer.from(f.d, 'base64'));
  return true;
}

if (!IS_COMPILED) {
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: 0 }));
}
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ ok: false, error: 'Не найдено: ' + req.path });
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const hasExt = path.extname(req.path) !== '';
  if (IS_COMPILED) {
    const rel = req.path === '/' ? '/index.html' : req.path;
    if (sendEmbedded(res, rel)) return;
    if (!hasExt && sendEmbedded(res, '/index.html')) return; // SPA-фолбэк
    return res.status(404).send('Not found');
  }
  if (hasExt) return res.status(404).send('Not found');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ---------- HTTP + WS ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', verifyClient: ({ req }) => desktopAuthorized(req) });
wss.on('connection', (ws) => {
  wsClients.add(ws);
  handleConnection(ws);
  ws.on('close', () => wsClients.delete(ws));
  ws.on('error', () => wsClients.delete(ws));
});

// Лог старта: в файл (в GUI-EXE stdout нет) + в консоль, если она есть.
function log(...args) {
  try { fs.appendFileSync(path.join(LOGS, 'server.log'), new Date().toISOString() + ' ' + args.join(' ') + '\n'); } catch {}
  try { console.log(...args); } catch {}
}

function openBrowser(url) {
  if (process.env.AL_NO_BROWSER) return;
  try {
    const cmd = process.platform === 'win32' ? 'cmd'
      : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const a = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    spawn(cmd, a, { detached: true, stdio: 'ignore' }).unref();
  } catch { /* нет браузера — не страшно */ }
}

export const serverReady = new Promise((resolve, reject) => {
  server.once('error', (e) => {
    if (!process.env.AL_DESKTOP && e?.code === 'EADDRINUSE') openBrowser(`http://localhost:${PORT}/`);
    log('server error:', e?.message);
    reject(e);
  });
  server.listen(PORT, process.env.AL_DESKTOP || IS_COMPILED ? '127.0.0.1' : '0.0.0.0', () => {
    const port = server.address().port;
    const url = `http://${process.env.AL_DESKTOP ? '127.0.0.1' : 'localhost'}:${port}/`;
    log(`Alternate Launcher: ${url} (data: ${DATA}${IS_COMPILED ? ', bundled' : ', dev'})`);
    const j = findJava();
    log(j ? `Java: ${j.path} (major ${j.major})` : 'Java не найдена — установите её и укажите в настройках');
    if (!process.env.AL_DESKTOP && (IS_COMPILED || process.env.AL_OPEN_BROWSER)) openBrowser(url);
    resolve({ server, wss, url });
  });
});
serverReady.catch(() => { if (!process.env.AL_DESKTOP) process.exit(1); });

process.on('uncaughtException', (e) => log('uncaught:', e && e.stack || e));
process.on('unhandledRejection', (e) => log('unhandled:', e && e.stack || e));
