// Глобальное состояние клиента.
import { api } from './net.js';

export const S = {
  info: null,          // launcher-info
  settings: null,
  accounts: [],
  activeId: '',
  instances: [],
  installed: [],       // установленные версии
  manifest: null,      // Mojang manifest
  manifestAt: 0,
  selectedVersion: '',
  selectedInstance: '', // '' = глобальная папка
  peers: [],           // онлайн-пиры с хаба
  wsOpen: false,
  friendsCode: '',
  friends: [],
  running: null,       // активный запуск {runId, label}
};

export function activeAccount() {
  return S.accounts.find((a) => a.id === S.activeId) || S.accounts[0] || null;
}

export function instanceById(id) {
  return S.instances.find((i) => i.id === id) || null;
}

export function installedVersion(id) {
  return S.installed.find((v) => v.id === id) || null;
}

export async function loadCore() {
  const [info, settings, accounts, instances, installed, friends] = await Promise.all([
    api('/api/launcher-info'),
    api('/api/settings'),
    api('/api/accounts'),
    api('/api/instances'),
    api('/api/versions/installed'),
    api('/api/friends').catch(() => ({ code: '', friends: [], peers: [] })),
  ]);
  S.info = info;
  S.settings = settings.settings;
  S.accounts = accounts.accounts;
  S.activeId = accounts.activeId;
  S.instances = instances.instances;
  S.installed = installed.versions;
  S.friendsCode = friends.code;
  S.friends = friends.friends || [];
  S.peers = friends.peers || [];

  // выбранная версия: из localStorage или последняя установленная
  const saved = localStorage.getItem('al_selected_version');
  if (saved && installed.versions.some((v) => v.id === saved)) S.selectedVersion = saved;
  else {
    const releases = installed.versions.filter((v) => v.type === 'release' && !v.inheritsFrom);
    S.selectedVersion = releases[releases.length - 1]?.id || installed.versions[0]?.id || '';
  }
  const savedInst = localStorage.getItem('al_selected_instance');
  if (savedInst && instances.instances.some((i) => i.id === savedInst)) S.selectedInstance = savedInst;
  else S.selectedInstance = '';

  // акцент
  if (S.settings.accent && S.settings.accent.toLowerCase() !== '#00a9fe') document.documentElement.style.setProperty('--accent', S.settings.accent);
  return S;
}

export function setSelectedVersion(id) {
  S.selectedVersion = id;
  localStorage.setItem('al_selected_version', id);
}
export function setSelectedInstance(id) {
  S.selectedInstance = id;
  localStorage.setItem('al_selected_instance', id);
}

export async function refreshAccounts() {
  const r = await api('/api/accounts');
  S.accounts = r.accounts;
  S.activeId = r.activeId;
}

export async function refreshInstances() {
  const r = await api('/api/instances');
  S.instances = r.instances;
}

export async function refreshInstalled() {
  const r = await api('/api/versions/installed');
  S.installed = r.versions;
}

export async function refreshSettings() {
  const r = await api('/api/settings');
  S.settings = r.settings;
  if (S.settings.accent && S.settings.accent.toLowerCase() !== '#00a9fe') document.documentElement.style.setProperty('--accent', S.settings.accent);
}

export async function refreshFriends() {
  const r = await api('/api/friends');
  S.friendsCode = r.code;
  S.friends = r.friends;
  S.peers = r.peers;
  return r;
}

// ---------- Mojang manifest (кэш в localStorage) ----------

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const MC = { nf: null };
export function bindNet(nf) { MC.nf = nf; }

export async function loadManifest({ force = false } = {}) {
  const cached = localStorage.getItem('al_manifest');
  const at = Number(localStorage.getItem('al_manifest_at') || 0);
  if (!force && cached && Date.now() - at < 1000 * 60 * 60 * 6) {
    try {
      S.manifest = JSON.parse(cached);
      S.manifestAt = at;
      return S.manifest;
    } catch {}
  }
  const r = await MC.nf(MANIFEST_URL);
  if (!r.ok) throw new Error(`Mojang manifest: HTTP ${r.status}`);
  S.manifest = r.json();
  S.manifestAt = Date.now();
  localStorage.setItem('al_manifest', JSON.stringify(S.manifest));
  localStorage.setItem('al_manifest_at', String(Date.now()));
  return S.manifest;
}

export async function fetchVersionJson(url) {
  const r = await MC.nf(url);
  if (!r.ok) throw new Error(`JSON версии: HTTP ${r.status}`);
  return r.json();
}
