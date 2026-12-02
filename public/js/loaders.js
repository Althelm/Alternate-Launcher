// Подготовка официального профиля загрузчика для отдельной сборки.
import { api, nf } from './net.js';
import { refreshInstalled } from './state.js';
import { ensureVersionInstalled, ensureVersionFiles, ensureJava } from './play.js';

export async function installLoaderProfile(kind, gameVersion, loaderVersion = '') {
  await ensureVersionInstalled(gameVersion);
  if (!kind || kind === 'vanilla') return gameVersion;
  if (kind === 'fabric' || kind === 'quilt') {
    const host = kind === 'fabric' ? 'https://meta.fabricmc.net/v2' : 'https://meta.quiltmc.org/v3';
    if (!loaderVersion) {
      const r = await nf(`${host}/versions/loader/${encodeURIComponent(gameVersion)}`);
      if (!r.ok) throw new Error(`Нет списка ${kind} для Minecraft ${gameVersion} (HTTP ${r.status})`);
      const versions = r.json();
      const hit = versions.find(x => x.loader?.stable) || versions.find(x => x.loader?.version);
      loaderVersion = hit?.loader?.version || '';
    }
    if (!loaderVersion) throw new Error(`Для Minecraft ${gameVersion} нет подходящего ${kind}`);
    const r = await nf(`${host}/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`);
    if (!r.ok) throw new Error(`${kind}: HTTP ${r.status} для ${gameVersion}`);
    const profile = r.json();
    if (!profile?.id || profile.inheritsFrom !== gameVersion) throw new Error('Некорректный профиль загрузчика');
    await api('/api/versions/save', { method: 'POST', body: { json: profile } });
    await refreshInstalled();
    return profile.id;
  }
  if (kind === 'forge' || kind === 'neoforge') {
    if (!loaderVersion) loaderVersion = await latestForge(kind, gameVersion);
    if (!loaderVersion) throw new Error(`Для Minecraft ${gameVersion} нет ${kind}`);
    await ensureVersionFiles(gameVersion, {});
    const need = await api(`/api/java/required?versionId=${encodeURIComponent(gameVersion)}`);
    await ensureJava(need.major, need.component);
    const result = await api('/api/loaders/install', { method: 'POST', body: { kind, gameVersion, loaderVersion } });
    await refreshInstalled();
    return result.version;
  }
  throw new Error(`Загрузчик ${kind} пока не поддерживается`);
}

async function latestForge(kind, game) {
  if (kind === 'forge') {
    const r = await nf('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');
    if (!r.ok) throw new Error('Каталог Forge недоступен');
    const promos = r.json().promos || {};
    return promos[`${game}-recommended`] || promos[`${game}-latest`] || '';
  }
  const r = await nf('https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml');
  if (!r.ok) throw new Error('Каталог NeoForge недоступен');
  const xml = new DOMParser().parseFromString(r.text(), 'text/xml');
  const parts = game.split('.').map(Number);
  let prefix;
  if (parts[0] === 1 && parts[1] >= 20) prefix = `${parts[1]}.${parts[2] || 0}.`;
  else if (parts[0] >= 26 && parts.length >= 2) prefix = `${parts[0]}.${parts[1]}.${parts[2] || 0}.`;
  else return '';
  const versions = [...xml.querySelectorAll('version')].map(e => e.textContent).filter(v => v.startsWith(prefix) && !/-beta|-alpha/.test(v));
  versions.sort((a,b) => b.localeCompare(a, undefined, { numeric: true }));
  return versions[0] || '';
}
