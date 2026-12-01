// Мастерская: Modrinth + CurseForge, управление установленным, установка из ZIP.
import { api, nf, downloadPlan, b64 } from '../net.js';
import { S, refreshInstances } from '../state.js';
import { esc, toast, fmtBytes, openModal, confirmDialog, debounce } from '../ui.js';
import { ic } from '../icons.js';

const PROJECT_TYPES = [
  { id: 'mod', label: 'Моды', folder: 'mods', ext: 'jar', mr: 'mod', cfClass: 6, icon: 'puzzle' },
  { id: 'resourcepack', label: 'Ресурспаки', folder: 'resourcepacks', ext: 'zip', mr: 'resourcepack', cfClass: 12, icon: 'palette' },
  { id: 'datapack', label: 'Датапаки', folder: 'datapacks', ext: 'zip', mr: 'datapack', cfClass: 6945, icon: 'folder' },
  { id: 'shader', label: 'Шейдеры', folder: 'shaderpacks', ext: 'zip', mr: 'shader', cfClass: 6552, icon: 'bulb' },
  { id: 'modpack', label: 'Модпаки', folder: '', ext: '', mr: 'modpack', cfClass: 4471, icon: 'package' },
];

let tab = 'modrinth';
let ptype = 'mod';
let query = '';
let target = 'game'; // 'game' | 'instances:<id>'
let loader = '';      // '' | fabric | forge | quilt | neoforge
let category = '';    // slug категории Modrinth
let sort = 'downloads'; // relevance | downloads | follows | newest | updated
let mrCategories = null; // кэш /v2/tag/category

export async function render(root) {
  root.innerHTML = `
    <div class="view-head">
      <div><h1>Мастерская</h1><p>Моды, ресурспаки, датапаки и шейдеры с Modrinth и CurseForge — или свой архив.</p></div>
    </div>
    <div class="tabs" id="w-tabs">
      <button class="tab" data-tab="modrinth"><span class="dot mr"></span>Modrinth</button>
      <button class="tab" data-tab="curseforge"><span class="dot cf"></span>CurseForge</button>
      <button class="tab" data-tab="installed">${ic('folder')} Установлено</button>
      <button class="tab" data-tab="zip">${ic('package')} Установить из ZIP</button>
    </div>
    <div id="w-body"></div>`;

  root.querySelectorAll('#w-tabs .tab').forEach((b) => b.onclick = () => { tab = b.dataset.tab; draw(root); });
  draw(root);
}

function targetSelectHtml() {
  return `
    <select class="input" id="w-target" style="width:auto">
      <option value="game" ${target === 'game' ? 'selected' : ''}>Основная папка</option>
      ${S.instances.map((i) => `<option value="instances:${esc(i.id)}" ${target === `instances:${i.id}` ? 'selected' : ''}> ${esc(i.name)}</option>`).join('')}
    </select>`;
}

function draw(root) {
  root.querySelectorAll('#w-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const body = root.querySelector('#w-body');
  if (tab === 'modrinth') drawSearch(root, body, 'modrinth');
  else if (tab === 'curseforge') drawSearch(root, body, 'curseforge');
  else if (tab === 'installed') drawInstalled(root, body);
  else drawZip(root, body);
}

// ---------- Поиск ----------

function drawSearch(root, body, source) {
  body.innerHTML = `
    <div class="toolbar">
      <input class="input" id="s-q" placeholder="Поиск ${source === 'modrinth' ? 'на Modrinth' : 'в CurseForge'}…">
      <select class="input" id="s-type">
        ${PROJECT_TYPES.map((t) => `<option value="${t.id}" ${t.id === ptype ? 'selected' : ''}>${t.label}</option>`).join('')}
      </select>
      <select class="input" id="s-ver"></select>
      <select class="input" id="s-loader" title="Загрузчик">
        <option value="">Любой загрузчик</option>
        <option value="fabric" ${loader === 'fabric' ? 'selected' : ''}>Fabric</option>
        <option value="forge" ${loader === 'forge' ? 'selected' : ''}>Forge</option>
        <option value="quilt" ${loader === 'quilt' ? 'selected' : ''}>Quilt</option>
        <option value="neoforge" ${loader === 'neoforge' ? 'selected' : ''}>NeoForge</option>
      </select>
      <select class="input" id="s-cat" title="Категория"><option value="">Любая категория</option></select>
      <select class="input" id="s-sort" title="Сортировка">
        <option value="downloads" ${sort === 'downloads' ? 'selected' : ''}>Популярные</option>
        <option value="relevance" ${sort === 'relevance' ? 'selected' : ''}>По релевантности</option>
        <option value="follows" ${sort === 'follows' ? 'selected' : ''}>По подпискам</option>
        <option value="newest" ${sort === 'newest' ? 'selected' : ''}>Новые</option>
        <option value="updated" ${sort === 'updated' ? 'selected' : ''}>Обновлённые</option>
      </select>
      ${targetSelectHtml()}
      <span class="muted small" id="s-count"></span>
    </div>
    ${source === 'curseforge' && !S.settings.cfApiKey ? `
      <div class="banner">${ic('key')} <div><b>CurseForge API требует ключ.</b> Получите бесплатный ключ на
      <a href="https://console.curseforge.com" target="_blank" rel="noopener">console.curseforge.com</a>
      и вставьте его в <a href="#/settings">настройках</a>. Пока можно пользоваться Modrinth.</div></div>` : ''}
    <div class="grid cols-3" id="s-results"><div class="muted">Загрузка…</div></div>`;

  const verSel = body.querySelector('#s-ver');
  const versions = [...new Set((S.manifest?.versions || []).filter((v) => v.type === 'release').map((v) => v.id))];
  verSel.innerHTML = `<option value="">Любая версия</option>` + versions.slice(0, 60).map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if (S.selectedVersion) verSel.value = versions.includes(S.selectedVersion) ? S.selectedVersion : '';

  const loaderSel = body.querySelector('#s-loader');
  const catSel = body.querySelector('#s-cat');
  const sortSel = body.querySelector('#s-sort');
  const syncFilters = () => {
    const withLoader = ptype === 'mod' || ptype === 'modpack';
    loaderSel.style.display = withLoader ? '' : 'none';
    catSel.style.display = source === 'modrinth' ? '' : 'none';
    if (!withLoader) loader = '';
    if (source !== 'modrinth') category = '';
  };

  body.querySelector('#s-q').oninput = debounce(() => {
    query = body.querySelector('#s-q').value.trim();
    doSearch(body, source);
  }, 350);
  body.querySelector('#s-type').onchange = (e) => {
    ptype = e.target.value;
    category = '';
    syncFilters();
    if (source === 'modrinth') fillCategories(body);
    doSearch(body, source);
  };
  verSel.onchange = () => doSearch(body, source);
  loaderSel.onchange = (e) => { loader = e.target.value; doSearch(body, source); };
  catSel.onchange = (e) => { category = e.target.value; doSearch(body, source); };
  sortSel.onchange = (e) => { sort = e.target.value; doSearch(body, source); };
  body.querySelector('#w-target').onchange = (e) => { target = e.target.value; };

  syncFilters();
  if (source === 'modrinth') fillCategories(body);
  // Сразу показываем популярное (без запроса) — моды видны при открытии.
  doSearch(body, source);
}

/** Категории Modrinth для выбранного типа проекта. */
async function ensureCategories() {
  if (mrCategories) return mrCategories;
  try {
    const r = await nf('https://api.modrinth.com/v2/tag/category');
    mrCategories = r.ok ? r.json() : [];
  } catch { mrCategories = []; }
  return mrCategories || [];
}

async function fillCategories(body) {
  const sel = body.querySelector('#s-cat');
  if (!sel) return;
  const list = await ensureCategories();
  const mrType = (PROJECT_TYPES.find((x) => x.id === ptype) || {}).mr;
  const opts = list
    .filter((c) => c.project_type === mrType && !c.header)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ru'))
    .map((c) => `<option value="${esc(c.slug)}" ${c.slug === category ? 'selected' : ''}>${esc(c.name)}</option>`)
    .join('');
  sel.innerHTML = `<option value="">Любая категория</option>` + opts;
}

async function doSearch(body, source) {
  const resEl = body.querySelector('#s-results');
  const q = body.querySelector('#s-q').value.trim();
  const ver = body.querySelector('#s-ver').value;
  resEl.innerHTML = `<div class="muted">Поиск…</div>`;
  try {
    if (source === 'modrinth') {
      const t = PROJECT_TYPES.find((x) => x.id === ptype);
      const facets = [[`project_type:${t.mr}`]];
      if (ver) facets.push([`versions:${ver}`]);
      if ((ptype === 'mod' || ptype === 'modpack') && loader) facets.push([`categories:${loader}`]);
      if (category) facets.push([`categories:${category}`]);
      const idx = sort && sort !== 'relevance' ? `&index=${sort}` : '';
      const url = `https://api.modrinth.com/v2/search?query=${encodeURIComponent(q)}&limit=24&facets=${encodeURIComponent(JSON.stringify(facets))}${idx}`;
      const r = await nf(url);
      if (!r.ok) throw new Error('Modrinth: HTTP ' + r.status);
      const data = r.json();
      body.querySelector('#s-count').textContent = `${data.total_hits} найдено`;
      resEl.innerHTML = data.hits.map((h) => `
        <div class="card">
          <div class="row" style="gap:10px;align-items:flex-start">
            ${h.icon_url ? `<img src="${esc(h.icon_url)}" alt="" style="width:44px;height:44px;border-radius:10px;object-fit:cover;background:#eef0f4">` : `<div class="ico" style="width:44px;height:44px">${ic(h.project_type === 'resourcepack' ? 'palette' : h.project_type === 'shader' ? 'bulb' : h.project_type === 'datapack' ? 'folder' : 'puzzle')}</div>`}
            <div style="min-width:0">
              <h4>${esc(h.title)}</h4>
              <div class="sub">by ${esc((h.author || '').split(',').slice(0, 2).join(', '))}</div>
            </div>
          </div>
          <div class="sub mt" style="min-height:34px">${esc((h.description || '').slice(0, 120))}${(h.description || '').length > 120 ? '…' : ''}</div>
          <div class="row" style="gap:6px;margin-top:8px">
            <span class="badge">${Number(h.downloads || 0).toLocaleString('ru-RU')} ${ic('download', 12)}</span>
            <span class="badge">${esc((h.versions || []).slice(-3).join(', '))}</span>
            <span class="badge ${h.project_type === 'mod' ? 'installed' : ''}">${esc(h.project_type)}</span>
          </div>
          <div class="card-actions">
            <button class="btn sm primary" data-install>Установить</button>
            <a class="btn sm ghost" href="https://modrinth.com/${esc(h.project_type)}/${esc(h.slug)}" target="_blank" rel="noopener">Открыть ↗</a>
          </div>
        </div>`).join('') || `<div class="empty" style="grid-column:1/-1"><div class="e-ico">${ic('search', 36)}</div><b>Ничего не найдено</b>Попробуйте другой запрос.</div>`;

      resEl.querySelectorAll('.card').forEach((card, i) => {
        card.querySelector('[data-install]').onclick = () => installModrinth(data.hits[i], body);
      });
    } else {
      // CurseForge
      const t = PROJECT_TYPES.find((x) => x.id === ptype);
      const headers = {};
      if (S.settings.cfApiKey) headers['x-api-key'] = S.settings.cfApiKey;
      const CF_SORT = { relevance: 2, downloads: 6, follows: 2, newest: 11, updated: 3 };
      const CF_LOADER = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };
      const params = new URLSearchParams({ gameId: '432', classId: String(t.cfClass), pageSize: '24', sortField: String(CF_SORT[sort] || 2), sortOrder: 'desc', searchFilter: q });
      if (ver) params.set('gameVersion', ver);
      if ((ptype === 'mod' || ptype === 'modpack') && loader && CF_LOADER[loader]) params.set('modLoaderType', String(CF_LOADER[loader]));
      const url = `https://api.curseforge.com/v1/mods/search?${params}`;
      const r = await nf(url, { headers });
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403
        ? 'CurseForge отклонил ключ (401/403) — проверьте API-ключ в настройках'
        : 'CurseForge: HTTP ' + r.status);
      const data = r.json();
      const list = data.data || [];
      body.querySelector('#s-count').textContent = `${data.pagination?.totalCount ?? list.length} найдено`;
      resEl.innerHTML = list.map((h) => `
        <div class="card">
          <div class="row" style="gap:10px;align-items:flex-start">
            ${h.logo?.thumbnailUrl ? `<img src="${esc(h.logo.thumbnailUrl)}" alt="" style="width:44px;height:44px;border-radius:10px;object-fit:cover;background:#eef0f4">` : `<div class="ico" style="width:44px;height:44px">${ic(h.project_type === 'resourcepack' ? 'palette' : h.project_type === 'shader' ? 'bulb' : h.project_type === 'datapack' ? 'folder' : 'puzzle')}</div>`}
            <div style="min-width:0">
              <h4>${esc(h.name)}</h4>
              <div class="sub">by ${esc(h.author || '')}</div>
            </div>
          </div>
          <div class="sub mt" style="min-height:34px">${esc((h.summary || '').slice(0, 120))}</div>
          <div class="row" style="gap:6px;margin-top:8px">
            <span class="badge">${Number(h.downloadCount || 0).toLocaleString('ru-RU')} ${ic('download', 12)}</span>
            <span class="badge">${esc((h.latestFilesIndexes || []).slice(-3).map((f) => f.gameVersion).join(', '))}</span>
          </div>
          <div class="card-actions">
            <button class="btn sm primary" data-install>Установить</button>
            <a class="btn sm ghost" href="${esc(h.links?.websiteUrl || '#')}" target="_blank" rel="noopener">Открыть ↗</a>
          </div>
        </div>`).join('') || `<div class="empty" style="grid-column:1/-1"><b>Ничего не найдено</b></div>`;
      resEl.querySelectorAll('.card').forEach((card, i) => {
        card.querySelector('[data-install]').onclick = () => installCurseForge(list[i], body);
      });
    }
  } catch (e) {
    resEl.innerHTML = `<div class="banner err" style="grid-column:1/-1">${esc(e.message)}</div>`;
  }
}

function targetVpath(folder, filename) {
  if (target.startsWith('instances:')) return `${target}/game/${folder}/${filename}`;
  return `game/${folder}/${filename}`;
}

/** Для датапаков: выбор мира, в который они попадут. */
async function chooseWorldFolder() {
  const q = await api('/api/quickplay');
  const worlds = q.worlds || [];
  if (!worlds.length) {
    toast('Миров нет', 'Сначала создайте мир в игре или установите архив мира (ZIP)', 'warn');
    return null;
  }
  return new Promise((resolve) => {
    const m = openModal({
      title: 'В какой мир поставить датапак?',
      body: `<div class="list">${worlds.map((w) => `
        <div class="list-item" style="cursor:pointer" data-w="${esc(w.folder)}">
          <div class="ico">${ic('globe')}</div>
          <div class="grow"><div class="title">${esc(w.name)}</div>
            <div class="meta">${esc(w.folder)} · ${esc(w.root)}</div></div>
        </div>`).join('')}</div>`,
      actions: [{ label: 'Отмена', ghost: true, onClick: (c) => { c(); resolve(null); } }],
      onClose: () => resolve(null),
    });
    m.body.querySelectorAll('[data-w]').forEach((el) => el.onclick = () => {
      const folder = el.dataset.w;
      m.close();
      const base = target.startsWith('instances:') ? `${target}/game` : 'game';
      resolve(`${base}/saves/${folder}/datapacks`);
    });
  });
}

/** Выбор версии проекта с фильтром по версии игры/загрузчику. */
async function pickModrinthVersion(project, gameVersion) {
  const params = new URLSearchParams();
  const ver = gameVersion || S.selectedVersion;
  if (ver) params.set('game_versions', JSON.stringify([ver]));
  const r = await nf(`https://api.modrinth.com/v2/project/${project.project_id || project.slug}/version?${params}`);
  if (!r.ok) throw new Error('Modrinth versions: HTTP ' + r.status);
  let versions = r.json();
  if (!versions.length && ver) {
    const r2 = await nf(`https://api.modrinth.com/v2/project/${project.project_id || project.slug}/version`);
    if (!r2.ok) throw new Error('Modrinth versions: HTTP ' + r2.status);
    versions = r2.json();
    if (versions.length) toast('Версия не найдена', `Для ${ver} точной версии нет — взята последняя совместимая`, 'warn');
  }
  if (!versions.length) throw new Error('У проекта нет скачиваемых версий');
  // предпочитаем релизные
  versions.sort((a, b) => (a.version_type === 'release' ? 0 : 1) - (b.version_type === 'release' ? 0 : 1));
  return versions[0];
}

async function installModrinth(project, body) {
  const t = PROJECT_TYPES.find((x) => x.id === ptype);
  const gameVersion = body.querySelector('#s-ver').value || S.selectedVersion || '';
  try {
    let folder = t.folder;
    if (ptype === 'datapack') {
      const w = await chooseWorldFolder();
      if (!w) return;
      const version = await pickModrinthVersion(project, gameVersion);
      const file = version.files?.find((f) => f.primary) || version.files?.[0];
      if (!file) throw new Error('Нет файла для скачивания');
      const vpath = `${w}/${file.filename || project.slug + '.zip'}`;
      const r = await nf(file.url, {});
      if (!r.ok) throw new Error('Скачивание: HTTP ' + r.status);
      const { writeToFile } = await import('../net.js');
      await writeToFile(vpath, r.bytes, { sha1: file.hashes?.sha1 || '', size: r.bytes.length });
      toast('Датапак установлен', `${project.title} → ${vpath}`);
      return;
    }
    const version = await pickModrinthVersion(project, gameVersion);
    const file = version.files?.find((f) => f.primary) || version.files?.[0];
    if (!file) throw new Error('Нет файла для скачивания');
    const filename = file.filename || (project.slug + '.' + t.ext);
    const vpath = targetVpath(folder, filename);
    const r = await nf(file.url, {});
    if (!r.ok) throw new Error('Скачивание: HTTP ' + r.status);
    const { writeToFile } = await import('../net.js');
    await writeToFile(vpath, r.bytes, { sha1: file.hashes?.sha1 || '', size: r.bytes.length });
    toast('Установлено', `${project.title} → ${vpath}`);
    if (tab === 'installed') draw(document.getElementById('view'));
  } catch (e) {
    toast('Ошибка установки', e.message, 'err', 8000);
  }
}

async function installCurseForge(mod, body) {
  const t = PROJECT_TYPES.find((x) => x.id === ptype);
  const gameVersion = body.querySelector('#s-ver').value || S.selectedVersion || '';
  try {
    let customFolder = null;
    if (ptype === 'datapack') {
      customFolder = await chooseWorldFolder();
      if (!customFolder) return;
    }
    const headers = {};
    if (S.settings.cfApiKey) headers['x-api-key'] = S.settings.cfApiKey;
    // список файлов
    const fr = await nf(`https://api.curseforge.com/v1/mods/${mod.id}/files?pageSize=50&gameVersion=${encodeURIComponent(gameVersion)}`, { headers });
    if (!fr.ok) throw new Error('CurseForge files: HTTP ' + fr.status);
    let files = (fr.json().data || []).filter((f) => !f.isUrlOnly && f.downloadUrl);
    if (!files.length) {
      const fr2 = await nf(`https://api.curseforge.com/v1/mods/${mod.id}/files?pageSize=50`, { headers });
      if (fr2.ok) files = (fr2.json().data || []).filter((f) => !f.isUrlOnly && f.downloadUrl);
    }
    if (!files.length) throw new Error('Нет файлов для скачивания');
    const file = files[0];
    const vpath = customFolder ? `${customFolder}/${file.fileName}` : targetVpath(t.folder, file.fileName);
    const r = await nf(file.downloadUrl, {});
    if (!r.ok) throw new Error('Скачивание: HTTP ' + r.status);
    const { writeToFile } = await import('../net.js');
    await writeToFile(vpath, r.bytes, { size: r.bytes.length });
    toast('Установлено', `${mod.name} → ${vpath}`);
  } catch (e) {
    toast('Ошибка установки', e.message, 'err', 8000);
  }
}

// ---------- Установлено ----------

async function drawInstalled(root, body) {
  body.innerHTML = `
    <div class="toolbar">
      ${targetSelectHtml()}
      <select class="input" id="i-folder" style="width:auto">
        <option value="mods"> mods</option>
        <option value="resourcepacks"> resourcepacks</option>
        <option value="shaderpacks"> shaderpacks</option>
        <option value="datapacks"> datapacks (уровень)</option>
      </select>
      <span class="spacer"></span>
      <span class="muted small" id="i-count"></span>
    </div>
    <div class="list" id="i-list"><div class="muted">Загрузка…</div></div>`;

  body.querySelector('#w-target').onchange = (e) => { target = e.target.value; drawInstalled(root, body); };
  body.querySelector('#i-folder').onchange = () => loadList();

  async function loadList() {
    const folder = body.querySelector('#i-folder').value;
    const vpath = target.startsWith('instances:') ? `${target}/game/${folder}` : `game/${folder}`;
    const listEl = body.querySelector('#i-list');
    try {
      let r = await api(`/api/fs/list?vpath=${encodeURIComponent(vpath)}&deep=1`);
      let entries = r.entries.filter((e) => e.type === 'file');
      if (folder === 'datapacks') {
        // датапаки лежат в мирах
        const worlds = await api(`/api/fs/list?vpath=${encodeURIComponent((target.startsWith('instances:') ? target + '/game' : 'game') + '/saves')}`);
        listEl.innerHTML = `<div class="muted">Датапаки устанавливаются в мир. Выберите мир:</div>
          <div class="list mt">${worlds.entries.filter((w) => w.type === 'dir').map((w) => `
            <div class="list-item"><div class="ico">${ic('globe')}</div>
              <div class="grow"><div class="title">${esc(w.name)}</div></div>
              <button class="btn sm" data-world="${esc(w.name)}">Открыть</button></div>`).join('') || '<div class="muted">Миров нет</div>'}</div>`;
        listEl.querySelectorAll('[data-world]').forEach((b) => b.onclick = async () => {
          const wp = `${(target.startsWith('instances:') ? target + '/game' : 'game')}/saves/${b.dataset.world}/datapacks`;
          const rr = await api(`/api/fs/list?vpath=${encodeURIComponent(wp)}`).catch(() => ({ entries: [] }));
          showFiles(rr.entries.filter((e) => e.type === 'file'), wp, listEl);
        });
        return;
      }
      showFiles(entries, vpath, listEl);
    } catch (e) {
      listEl.innerHTML = `<div class="banner err">${esc(e.message)}</div>`;
    }
  }

  function showFiles(entries, vpath, listEl) {
    body.querySelector('#i-count').textContent = `${entries.length} файлов`;
    if (!entries.length) {
      listEl.innerHTML = `<div class="empty"><div class="e-ico">${ic('folder', 36)}</div><b>Пусто</b>Установите что-нибудь из Modrinth или CurseForge.</div>`;
      return;
    }
    listEl.innerHTML = entries.map((e) => {
      const enabled = !e.name.endsWith('.disabled');
      const shown = e.name.replace(/\.disabled$/, '');
      return `
      <div class="list-item" data-name="${esc(e.name)}">
        <div class="ico">${shown.endsWith('.jar') ? ic('puzzle') : ic('package')}</div>
        <div class="grow">
          <div class="title">${esc(shown)} ${enabled ? '' : '<span class="badge danger">выкл</span>'}</div>
          <div class="meta">${e.sizeText || ''}</div>
        </div>
        <button class="btn sm" data-act="toggle">${enabled ? 'Выкл' : 'Вкл'}</button>
        <button class="btn sm danger" data-act="del">${ic('trash')}</button>
      </div>`;
    }).join('');

    listEl.querySelectorAll('.list-item').forEach((el) => {
      const name = el.dataset.name;
      el.querySelector('[data-act="del"]').onclick = async () => {
        const ok = await confirmDialog('Удалить файл?', name, { danger: true, okLabel: 'Удалить' });
        if (!ok) return;
        await api('/api/fs/remove', { method: 'POST', body: { vpath: `${vpath}/${name}` } });
        toast('Удалено', name);
        loadList();
      };
      el.querySelector('[data-act="toggle"]').onclick = async () => {
        const to = name.endsWith('.disabled') ? name.replace(/\.disabled$/, '') : name + '.disabled';
        await api('/api/fs/rename', { method: 'POST', body: { vpath: `${vpath}/${name}`, newName: to } });
        loadList();
      };
    });
  }

  await loadList();
}

// ---------- ZIP ----------

async function drawZip(root, body) {
  body.innerHTML = `
    <div class="grid cols-2">
      <div class="panel">
        <h3>${ic('package')} Установка сборки из ZIP</h3>
        <p class="muted small">Лаунчер прочитает архив и определит формат:
          <b>Modrinth (.mrpack)</b>, <b>CurseForge</b>, <b>MultiMC/Prism</b>, <b>мир</b> или обычный набор файлов
          (mods/, resourcepacks/, config/…).</p>
        <div class="field">
          <label>Файл ZIP</label>
          <input type="file" id="zip-file" accept=".zip,.mrpack" class="input" style="padding:7px">
        </div>
        <div class="field">
          <label>Куда устанавливать</label>
          <select class="input" id="zip-target">
            <option value="game">Основная папка</option>
            ${S.instances.map((i) => `<option value="instances:${esc(i.id)}">Сборка: ${esc(i.name)}</option>`).join('')}
          </select>
        </div>
        <label class="check"><input type="checkbox" id="zip-newinst" checked> Создать новую сборку под эту сборку</label>
        <div class="row mt">
          <button class="btn primary" id="zip-analyze">Прочитать архив</button>
        </div>
        <div id="zip-result" class="mt"></div>
      </div>
      <div class="panel">
        <h3>${ic('info')} Что поддерживается</h3>
        <ul class="muted" style="line-height:2;padding-left:18px;margin:0">
          <li><b>.mrpack</b> — скачивание файлов по индексу Modrinth + overrides</li>
          <li><b>CurseForge-сборка</b> — manifest.json, файлы через CurseForge API</li>
          <li><b>MultiMC / Prism / PolyMC</b> — mmc-pack.json, компоненты и файлы</li>
          <li><b>Мир</b> — level.dat, устанавливается в saves/</li>
          <li><b>Свободный ZIP</b> — mods/, config/, resourcepacks/…</li>
        </ul>
        <div class="hint mt">Для CurseForge-сборок нужен API-ключ в настройках.</div>
      </div>
    </div>`;

  const fileInput = body.querySelector('#zip-file');
  const result = body.querySelector('#zip-result');
  body.querySelector('#zip-target').onchange = (e) => { target = e.target.value; };

  body.querySelector('#zip-analyze').onclick = async () => {
    const file = fileInput.files[0];
    if (!file) { toast('Выберите ZIP-файл', '', 'warn'); return; }
    const btn = body.querySelector('#zip-analyze');
    btn.disabled = true; btn.textContent = 'Чтение архива…';
    try {
      // загрузка на сервер
      const up = await fetch('/api/packs/upload', { method: 'POST', body: file });
      const upJson = await up.json();
      if (!up.ok) throw new Error(upJson.error || 'Ошибка загрузки');
      const an = await api('/api/packs/analyze', { method: 'POST', body: { id: upJson.id } });
      const pack = an.pack;
      result.dataset.uploadId = upJson.id;
      result.innerHTML = `
        <div class="invite-card">
          <div class="row"><b>${esc(pack.name)}</b><span class="badge installed">${esc(pack.type)}</span></div>
          <div class="small muted mt">${esc(pack.summary || '')}</div>
          ${pack.gameVersion ? `<div class="small mt">Версия игры: <b>${esc(pack.gameVersion)}</b></div>` : ''}
          ${pack.loader ? `<div class="small">Загрузчик: <b>${esc(pack.loader)}</b></div>` : ''}
          <div class="row mt">
            <button class="btn primary" id="zip-apply">Установить</button>
            <span class="small muted" id="zip-progress"></span>
          </div>
        </div>`;
      body.querySelector('#zip-apply').onclick = () => applyPack(upJson.id, pack, result, body);
    } catch (e) {
      toast('Ошибка чтения ZIP', e.message, 'err', 8000);
      result.innerHTML = `<div class="banner err">${esc(e.message)}</div>`;
    } finally {
      btn.disabled = false; btn.textContent = 'Прочитать архив';
    }
  };
}

async function applyPack(uploadId, pack, resultEl, body) {
  const target = body.querySelector('#zip-target').value;
  const createInst = body.querySelector('#zip-newinst').checked;
  const prog = resultEl.querySelector('#zip-progress');
  try {
    let instanceId = target.startsWith('instances:') ? target.split(':')[1] : '';

    // 1) скачивание файлов с внешних URL (mrpack / curseforge)
    if (pack.files?.length && (pack.type === 'mrpack' || pack.type === 'curseforge')) {
      const plan = pack.files.map((f) => {
        if (f.urls?.length) return { url: f.urls[0], path: f.path, sha1: f.sha1 || '', size: f.size || 0 };
        return f.fileId ? { cfFileId: f.fileId, projectId: f.projectId, path: f.path, size: 0 } : null;
      }).filter(Boolean);

      // curseforge: резолвим downloadUrl
      const headers = {};
      if (S.settings.cfApiKey) headers['x-api-key'] = S.settings.cfApiKey;
      const resolved = [];
      for (const p of plan) {
        if (p.cfFileId !== undefined) {
          prog.textContent = `CurseForge: резолв файла ${p.cfFileId}…`;
          const r = await nf(`https://api.curseforge.com/v1/mods/${p.projectId}/files/${p.cfFileId}`, { headers });
          if (!r.ok) throw new Error(`CurseForge файл ${p.cfFileId}: HTTP ${r.status} (нужен API-ключ?)`);
          const file = r.json().data;
          if (!file?.downloadUrl) throw new Error('CurseForge не отдал ссылку на скачивание');
          resolved.push({ url: file.downloadUrl, path: p.path, sha1: '', size: file.fileLength || 0 });
        } else resolved.push(p);
      }
      const progress = (await import('../ui.js')).progressOverlay('Установка файлов сборки');
      try {
        await downloadPlan(resolved, {
          signal: progress.signal,
          onProgress: (p) => progress.update({ ...p, sub: 'Файлы сборки…' }),
        });
      } finally { progress.close(); }
    }

    // 2) распаковка overrides / loose
    prog.textContent = 'Распаковка архива…';
    const ap = await api('/api/packs/apply', {
      method: 'POST',
      body: { id: uploadId, target: createInst && pack.type !== 'world' && pack.type !== 'loose' ? target : target, createInstance: createInst && ['mrpack', 'curseforge', 'multimc'].includes(pack.type), instanceName: pack.name, instanceVersion: pack.gameVersion },
    });

    if (ap.instance) {
      await refreshInstances();
      toast('Сборка создана', `${ap.instance.name} (${ap.instance.version || '?'})`);
    }
    toast('Установлено', `Файлов распаковано: ${ap.extracted}`);
    prog.innerHTML = '<b class="accent">Готово ✓</b>';
    resultEl.innerHTML += `<div class="small muted mt">Распаковано: ${ap.extracted} файлов.</div>`;
  } catch (e) {
    toast('Ошибка установки', e.message, 'err', 9000);
    prog.innerHTML = `<b class="danger-txt">${esc(e.message)}</b>`;
  }
}
