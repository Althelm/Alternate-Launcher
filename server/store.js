// Персистентное состояние: настройки, аккаунты, сборки, быстрая игра, друзья.
import path from 'node:path';
import { DATA, readJson, writeJson, uid, offlineUuid, formatUuid } from './util.js';

const SETTINGS_FILE = path.join(DATA, 'settings.json');
const ACCOUNTS_FILE = path.join(DATA, 'accounts.json');
const INSTANCES_FILE = path.join(DATA, 'instances.json');
const QUICKPLAY_FILE = path.join(DATA, 'quickplay.json');
const FRIENDS_FILE = path.join(DATA, 'friends.json');

export const DEFAULT_MS_CLIENT_ID = 'c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb'; // публичный client id Prism Launcher

export const DEFAULT_SETTINGS = {
  gameDir: '',                 // '' = глобальная папка .launcher/game
  javaPath: '',
  memory: { min: 1024, max: 4096 },
  gc: 'default',               // default | aikar | custom
  jvmArgs: '',
  gameArgs: '',
  resolution: { width: 854, height: 480, fullscreen: false },
  demo: false,
  closeAfterLaunch: false,
  showSnapshots: true,
  showOldAlpha: false,
  cfApiKey: '',
  msClientId: DEFAULT_MS_CLIENT_ID,
  accent: '#fe3b00',
  launchPresets: [],
  activePresetId: '',
  launcherSubtitle: 'Alternate Launcher',
};

export const state = {
  settings: { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) },
  accounts: readJson(ACCOUNTS_FILE, { activeId: '', accounts: [] }),
  instances: readJson(INSTANCES_FILE, []),
  quickplay: { servers: [], history: [], ...readJson(QUICKPLAY_FILE, {}) },
  friends: { code: '', friends: [], ...readJson(FRIENDS_FILE, {}) },
};

export function saveSettings(patch = {}) {
  state.settings = { ...state.settings, ...patch };
  writeJson(SETTINGS_FILE, state.settings);
  return state.settings;
}

export function saveAccounts() {
  writeJson(ACCOUNTS_FILE, state.accounts);
  return state.accounts;
}

export function addAccount(acc) {
  const id = uid('acc_');
  const full = {
    id,
    type: 'offline',
    name: '',
    uuid: '',
    createdAt: Date.now(),
    lastUsed: 0,
    skin: { model: 'auto', file: '' },
    ...acc,
  };
  const i = state.accounts.accounts.findIndex((a) => a.uuid === full.uuid && a.type === full.type);
  if (i >= 0) {
    const existing = state.accounts.accounts[i];
    state.accounts.accounts[i] = { ...existing, ...acc, id: existing.id, createdAt: existing.createdAt };
  }
  else state.accounts.accounts.push(full);
  state.accounts.activeId = i >= 0 ? state.accounts.accounts[i].id : id;
  saveAccounts();
  return getAccount(state.accounts.activeId);
}

export function getAccount(id) {
  return state.accounts.accounts.find((a) => a.id === id) || null;
}

export function setActiveAccount(id) {
  if (getAccount(id)) {
    state.accounts.activeId = id;
    saveAccounts();
  }
  return getAccount(state.accounts.activeId);
}

export function removeAccount(id) {
  state.accounts.accounts = state.accounts.accounts.filter((a) => a.id !== id);
  if (state.accounts.activeId === id) state.accounts.activeId = state.accounts.accounts[0]?.id || '';
  saveAccounts();
}

export function makeOfflineAccount(name) {
  return addAccount({
    type: 'offline',
    name,
    uuid: formatUuid(offlineUuid(name)),
    accessToken: '0',
  });
}

// ---------- Сборки ----------

export function saveInstances() {
  writeJson(INSTANCES_FILE, state.instances);
  return state.instances;
}

export function getInstance(id) {
  return state.instances.find((i) => i.id === id) || null;
}

export function createInstance({ name, version, description = '' }) {
  const id = uid('inst_');
  const inst = {
    id,
    name,
    version,
    description,
    icon: '',
    createdAt: Date.now(),
    lastPlayed: 0,
    loader: '',
    overrides: {}, // per-instance: javaPath, memory, jvmArgs, gameArgs, resolution...
  };
  state.instances.push(inst);
  saveInstances();
  return inst;
}

export function updateInstance(id, patch) {
  const inst = getInstance(id);
  if (!inst) return null;
  Object.assign(inst, patch);
  saveInstances();
  return inst;
}

export function removeInstance(id) {
  state.instances = state.instances.filter((i) => i.id !== id);
  saveInstances();
}

// ---------- Быстрая игра ----------

export function saveQuickplay() {
  writeJson(QUICKPLAY_FILE, state.quickplay);
  return state.quickplay;
}

export function pushHistory(entry) {
  const e = { at: Date.now(), ...entry };
  state.quickplay.history = [e, ...state.quickplay.history.filter(
    (h) => !(h.type === e.type && h.key === e.key)
  )].slice(0, 50);
  saveQuickplay();
  return e;
}

export function upsertServer(srv) {
  const i = state.quickplay.servers.findIndex((s) => s.address === srv.address);
  if (i >= 0) state.quickplay.servers[i] = { ...state.quickplay.servers[i], ...srv };
  else state.quickplay.servers.push({ id: uid('srv_'), createdAt: Date.now(), ...srv });
  saveQuickplay();
  return srv;
}

// ---------- Друзья ----------

export function saveFriends() {
  if (!state.friends.code) {
    const part = () => Math.random().toString(36).slice(2, 6).toUpperCase();
    state.friends.code = `LCH-${part()}-${part()}`;
  }
  writeJson(FRIENDS_FILE, state.friends);
  return state.friends;
}

export function upsertFriend(f) {
  const i = state.friends.friends.findIndex((x) => x.id === f.id || (f.code && x.code === f.code));
  if (i >= 0) state.friends.friends[i] = { ...state.friends.friends[i], ...f, addedAt: state.friends.friends[i].addedAt };
  else state.friends.friends.push({ addedAt: Date.now(), ...f });
  saveFriends();
  return state.friends.friends;
}

export function removeFriend(id) {
  state.friends.friends = state.friends.friends.filter((f) => f.id !== id);
  saveFriends();
}
