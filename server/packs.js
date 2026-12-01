// Мастерская/Сборки: чтение ZIP (mrpack, CurseForge, MultiMC, мир, «свободный» набор).
import fsp from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { UPLOADS, safeResolve } from './util.js';
import { gameDir, resolveVirtual } from './fsapi.js';
import { state, getInstance, updateInstance } from './store.js';
import { saveVersionJson } from './launch.js';

export function uploadPath(id) {
  if (!/^up_[a-f0-9]+$/.test(id)) throw new Error('Некорректный ID загрузки');
  return path.join(UPLOADS, id + '.zip');
}

function norm(p) { return String(p).replace(/\\/g, '/'); }

/** Анализ ZIP: определяем формат и что нужно докачать. */
export async function analyzePack(id) {
  const file = uploadPath(id);
  let zip;
  try { zip = new AdmZip(file); } catch (e) { throw new Error('Не удалось прочитать ZIP: ' + e.message); }
  const entries = zip.getEntries().filter((e) => !e.isDirectory).map((e) => ({ name: norm(e.entryName), size: e.header.size }));
  const has = (n) => entries.some((e) => e.name === n);
  const find = (re) => entries.find((e) => re.test(e.name));

  // 1. Modrinth-сборка (.mrpack)
  if (has('modrinth.index.json')) {
    const idx = JSON.parse(zip.readAsText('modrinth.index.json'));
    const files = (idx.files || []).map((f) => ({
      path: norm(f.path),
      urls: f.downloads || [],
      size: f.fileSize || 0,
      sha1: f.hashes?.sha1 || '',
      env: f.env || null,
    }));
    const overrides = entries.filter((e) => e.name.startsWith('overrides/')).map((e) => e.name);
    return {
      type: 'mrpack',
      name: idx.name || 'Modrinth-сборка',
      description: idx.description || '',
      gameVersion: idx.dependencies?.minecraft || '',
      loader: loaderFromMrpack(idx.dependencies),
      files,
      overrides,
      summary: `Файлов в индексе: ${files.length}, overrides: ${overrides.length}`,
    };
  }

  // 2. CurseForge-сборка (manifest.json)
  if (has('manifest.json')) {
    let manifest = null;
    try { manifest = JSON.parse(zip.readAsText('manifest.json')); } catch {}
    if (manifest && manifest.minecraft) {
      const files = (manifest.files || []).map((f) => ({
        fileId: f.fileID,
        projectId: f.projectID,
        required: f.required !== false,
      }));
      const overrides = entries.filter((e) => e.name.startsWith('overrides/')).map((e) => e.name);
      return {
        type: 'curseforge',
        name: manifest.name || 'CurseForge-сборка',
        description: '',
        gameVersion: manifest.minecraft?.version || '',
        modloaders: manifest.minecraft?.modLoaders || [],
        loader: (manifest.minecraft?.modLoaders || []).map((m) => m.id || '').join(', '),
        files,
        overrides,
        summary: `Модов/файлов: ${files.length}, overrides: ${overrides.length}`,
      };
    }
  }

  // 3. MultiMC / Prism / PolyMC инстанс
  if (has('mmc-pack.json') || has('instance.cfg')) {
    let components = [];
    try { components = JSON.parse(zip.readAsText('mmc-pack.json')).components || []; } catch {}
    const mc = components.find((c) => c.uid === 'net.minecraft') || components.find((c) => /^net\.minecraft/.test(c.uid || ''));
    const loaderC = components.find((c) => /fabric|forge|quilt|neoforge/.test(c.uid || ''));
    const overrides = entries.filter((e) =>
      !e.name.startsWith('mmc-pack.json') && !e.name.startsWith('instance.cfg') && !e.name.startsWith('patches/')).map((e) => e.name);
    return {
      type: 'multimc',
      name: 'Сборка MultiMC/Prism',
      description: '',
      gameVersion: mc?.version || '',
      loader: loaderC ? `${loaderC.uid} ${loaderC.version || ''}` : '',
      components,
      files: [],
      overrides,
      summary: `Компонентов: ${components.length}, файлов: ${entries.length}`,
    };
  }

  // 4. Мир (level.dat в корне или saves/<мир>/)
  const rootLevel = find(/^level\.dat$/i);
  const savesLevel = find(/^saves\/[^/]+\/level\.dat$/i);
  if (rootLevel || savesLevel) {
    const worldFolders = new Set();
    for (const e of entries) {
      const m = /^(?:saves\/)?([^/]+)\/level\.dat$/i.exec(e.name);
      if (m) worldFolders.add(m[1]);
      if (/^level\.dat$/i.test(e.name)) worldFolders.add('(корень)');
    }
    return {
      type: 'world',
      name: [...worldFolders].join(', ') || 'Мир',
      description: 'Архив мира',
      gameVersion: '',
      files: [],
      overrides: entries.map((e) => e.name),
      worldFolders: [...worldFolders],
      summary: `Файлов: ${entries.length}`,
    };
  }

  // 5. Свободный набор (mods/, resourcepacks/, datapacks/... в корне)
  const roots = new Set(entries.map((e) => e.name.split('/')[0]));
  const interesting = ['mods', 'resourcepacks', 'shaderpacks', 'config', 'saves', 'datapacks', 'data', 'scripts', 'defaultconfigs', 'server-resource-packs'];
  const hasInteresting = [...roots].some((r) => interesting.includes(r));
  const singleJars = entries.filter((e) => e.name.endsWith('.jar')).length;
  const singleZips = entries.filter((e) => e.name.endsWith('.zip')).length;

  if (hasInteresting || singleJars || singleZips) {
    let gameVersion = '';
    const verFile = find(/version\.json$|\.launcher\.version$|mcversion/i);
    if (verFile) {
      try { gameVersion = JSON.parse(zip.readAsText(verFile.name)).id || ''; } catch {}
    }
    return {
      type: 'loose',
      name: 'Набор файлов',
      description: '',
      gameVersion,
      files: [],
      overrides: entries.map((e) => e.name),
      summary: `Папки: ${[...roots].join(', ') || '—'} · jar: ${singleJars}, zip: ${singleZips}`,
    };
  }

  return { type: 'unknown', name: 'Неизвестный архив', description: '', gameVersion: '', files: [], overrides: [], summary: `Файлов: ${entries.length}` };
}

function loaderFromMrpack(deps = {}) {
  const out = [];
  if (deps.fabric) out.push('fabric ' + deps.fabric);
  if (deps.quilt) out.push('quilt ' + deps.quilt);
  if (deps.forge) out.push('forge ' + deps.forge);
  if (deps.neoforge) out.push('neoforge ' + deps.neoforge);
  return out.join(', ');
}

/**
 * Применение пакета: распаковка overrides/корневых файлов в цель + запись
 * заранее скачанных файлов (browser положил их через /api/fs/write).
 * target: 'game' | 'instances:<id>'
 */
export async function applyPack(id, { target = 'game', createInstance = false, instanceName = '', instanceVersion = '' } = {}) {
  const file = uploadPath(id);
  const info = await analyzePack(id);
  const zip = new AdmZip(file);

  let destVirtual;
  let instanceId = '';
  if (target.startsWith('instances:')) {
    instanceId = target.split(':')[1];
    if (!getInstance(instanceId)) throw new Error('Сборка не найдена');
    destVirtual = `instances:${instanceId}/game`;
  } else {
    destVirtual = 'game';
  }

  // Цель-папка для мира: saves/<имя>
  const written = [];

  const entriesToExtract = [];
  if (info.type === 'world') {
    // level.dat в корне → папка по имени мира
    const rootLevel = zip.getEntries().find((e) => norm(e.entryName) === 'level.dat');
    if (rootLevel) {
      const buf = rootLevel.getData();
      let worldName = 'imported_world';
      try {
        const { readLevelDat } = await import('./nbt.js');
        worldName = readLevelDat(buf).levelName || worldName;
      } catch {}
      for (const e of zip.getEntries()) {
        if (e.isDirectory) continue;
        entriesToExtract.push({ entry: e, dest: `game/saves/${sanitize(worldName)}/${norm(e.entryName)}` });
      }
    } else {
      for (const e of zip.getEntries()) {
        if (e.isDirectory) continue;
        entriesToExtract.push({ entry: e, dest: `game/${norm(e.entryName)}` }); // уже содержит saves/<мир>/...
      }
    }
  } else if (info.type === 'mrpack' || info.type === 'curseforge') {
    for (const e of zip.getEntries()) {
      if (e.isDirectory) continue;
      const n = norm(e.entryName);
      if (n.startsWith('overrides/')) {
        const rel = n.slice('overrides/'.length);
        if (!rel || rel.startsWith('..')) continue;
        entriesToExtract.push({ entry: e, dest: `${destVirtual}/${rel}` });
      }
      // служебные json не копируем
    }
  } else if (info.type === 'multimc') {
    for (const e of zip.getEntries()) {
      if (e.isDirectory) continue;
      const n = norm(e.entryName);
      if (n === 'mmc-pack.json' || n === 'instance.cfg' || n.startsWith('patches/')) continue;
      entriesToExtract.push({ entry: e, dest: `${destVirtual}/${n}` });
    }
  } else {
    // loose / unknown — всё, кроме мусора
    for (const e of zip.getEntries()) {
      if (e.isDirectory) continue;
      const n = norm(e.entryName);
      if (n.startsWith('__MACOSX/') || n.startsWith('.')) continue;
      entriesToExtract.push({ entry: e, dest: `${destVirtual}/${n}` });
    }
  }

  for (const { entry, dest } of entriesToExtract) {
    const abs = resolveVirtual(dest);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, entry.getData());
    written.push(dest);
  }

  // Создание сборки по желанию (для mrpack/CF)
  let instance = null;
  if (createInstance) {
    const { createInstance: mk } = await import('./store.js');
    instance = mk({
      name: instanceName || info.name,
      version: instanceVersion || info.gameVersion,
      description: info.description || info.summary || '',
    });
    updateInstance(instance.id, { loader: info.loader || '', packType: info.type, packFile: id });
  }

  return {
    type: info.type,
    name: info.name,
    gameVersion: info.gameVersion,
    loader: info.loader || '',
    extracted: written.length,
    written: written.slice(0, 500),
    instance,
    summary: info.summary,
  };
}

function sanitize(name) {
  return String(name).replace(/[\\/:*?"<>|]/g, '_').slice(0, 64) || 'world';
}

/** Сохранение JSON версии (для установки версий/загрузчиков из браузера). */
export async function storeVersion(json) {
  await saveVersionJson(json);
  return { ok: true, id: json.id };
}
