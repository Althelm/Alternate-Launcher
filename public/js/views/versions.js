// Версии: весь манифест Mojang (от альф до свежайших снапшотов), установка, Fabric/Quilt.
import { api, nf } from '../net.js';
import { S, loadManifest, fetchVersionJson, refreshInstalled, setSelectedVersion } from '../state.js';
import { esc, toast, fmtBytes, openModal, confirmDialog, debounce } from '../ui.js';
import { ensureVersionInstalled, ensureVersionFiles } from '../play.js';
import { ic } from '../icons.js';
import { px } from '../pixel-icons.js';

let filter = 'all';
let query = '';

export async function render(root) {
  root.innerHTML = `
    <div class="view-head">
      <div><h1>Версии</h1><p>Все официальные версии: релизы, снапшоты, беты и альфы — от самых первых до последних.</p></div>
      <div class="actions">
        <button class="btn" id="v-refresh">${ic('refresh')} Обновить список</button>
      </div>
    </div>
    <div class="banner info" id="v-loading">Загрузка манифеста версий Mojang…</div>
    <div class="toolbar">
      <input class="input" id="v-search" placeholder="Поиск версии (например: 1.8.9, 24w14a, rd-132211)…">
      <select class="input" id="v-filter">
        <option value="all">Все типы</option>
        <option value="release">Только релизы</option>
        <option value="snapshot">Снапшоты</option>
        <option value="old">Старые (b/a/rc)</option>
        <option value="installed">Установленные</option>
      </select>
      <span class="muted small" id="v-count"></span>
    </div>
    <div class="vgrid" id="v-list"></div>`;

  const listEl = root.querySelector('#v-list');
  const loading = root.querySelector('#v-loading');

  let manifest;
  try {
    manifest = await loadManifest();
    loading.classList.add('hidden');
  } catch (e) {
    loading.className = 'banner err';
    loading.innerHTML = `Не удалось получить список версий: ${esc(e.message)}. <button class="btn xs" id="v-retry" style="margin-left:8px">Повторить</button>`;
    root.querySelector('#v-retry').onclick = () => render(root);
    return;
  }

  const installedMap = new Map(S.installed.map((v) => [v.id, v]));

  function typeOf(v) {
    if (v.type === 'release') return 'release';
    if (v.type === 'snapshot') return 'snapshot';
    return 'old';
  }

  function matches(v) {
    if (filter === 'installed' && !installedMap.has(v.id)) return false;
    if (filter === 'release' && v.type !== 'release') return false;
    if (filter === 'snapshot' && v.type !== 'snapshot') return false;
    if (filter === 'old' && v.type === 'release') return false;
    if (filter === 'old' && v.type === 'snapshot') return false;
    if (query && !v.id.toLowerCase().includes(query)) return false;
    return true;
  }

  function draw() {
    const rows = manifest.versions.filter(matches);
    root.querySelector('#v-count').textContent = `${rows.length} версий`;
    listEl.innerHTML = rows.slice(0, 400).map((v) => {
      const inst = installedMap.get(v.id);
      const t = typeOf(v);
      const typeLabel = t === 'release' ? 'релиз' : t === 'snapshot' ? 'снапшот' : 'старая';
      const ico = px(t === 'release' ? 'grass' : t === 'snapshot' ? 'craft' : 'stone', 40);
      return `
      <div class="vtile" data-id="${esc(v.id)}">
        <div class="v-head">
          <div class="v-ico">${ico}</div>
          <div class="grow" style="min-width:0">
            <div class="title mono v-id">${esc(v.id)}</div>
            <div class="row" style="gap:4px;flex-wrap:wrap;margin-top:5px">
              ${inst ? '<span class="badge installed">установлена</span>' : ''}
              <span class="badge ${t}">${typeLabel}</span>
              ${v.id === manifest.latest.release ? '<span class="badge release">latest</span>' : ''}
              ${v.id === manifest.latest.snapshot ? '<span class="badge snapshot">snapshot</span>' : ''}
            </div>
          </div>
        </div>
        <div class="meta">sha1: ${esc((v.sha1 || '').slice(0, 10))}… · ${new Date(v.time).toLocaleDateString('ru-RU')}</div>
        <div class="v-act">
          ${inst ? `<button class="btn sm primary" data-act="play">${ic('play')} Играть</button>` : `<button class="btn sm primary" data-act="install">${ic('download')} Установить</button>`}
          ${inst ? `<button class="btn sm" data-act="loader" title="Fabric/Quilt">${ic('puzzle')}</button>` : ''}
          ${inst ? `<button class="btn sm danger" data-act="del" title="Удалить">${ic('trash')}</button>` : ''}
        </div>
      </div>`;
    }).join('') + (rows.length > 400 ? `<div class="muted small" style="padding:10px">Показаны первые 400 из ${rows.length}. Уточните поиск.</div>` : '');

    listEl.querySelectorAll('.vtile').forEach((el) => {
      const id = el.dataset.id;
      el.querySelector('[data-act="install"]')?.addEventListener('click', () => install(id, el));
      el.querySelector('[data-act="play"]')?.addEventListener('click', async () => {
        setSelectedVersion(id);
        try {
          const { launchGame } = await import('../play.js');
          await launchGame({ versionId: id, label: id });
        } catch (e) { if (e.message !== 'Отменено') toast('Ошибка', e.message, 'err', 8000); }
      });
      el.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
        const ok = await confirmDialog('Удалить версию?', `Файлы версии ${id} будут удалены. Ассеты и библиотеки общие — останутся.`, { danger: true, okLabel: 'Удалить' });
        if (!ok) return;
        await api('/api/versions/delete', { method: 'POST', body: { id } });
        await refreshInstalled();
        toast('Удалено', id);
        draw();
      });
      el.querySelector('[data-act="loader"]')?.addEventListener('click', () => openLoaderModal(id));
    });
  }

  async function install(id, el) {
    try {
      await ensureVersionInstalled(id);
      await ensureVersionFiles(id, {});
      toast('Установлено', id);
      setSelectedVersion(id);
      draw();
    } catch (e) {
      if (e.message !== 'Отменено') toast('Ошибка установки', e.message, 'err', 9000);
    }
  }

  root.querySelector('#v-refresh').onclick = async () => {
    loading.className = 'banner info';
    loading.textContent = 'Обновление манифеста…';
    loading.classList.remove('hidden');
    try {
      await loadManifest({ force: true });
      await refreshInstalled();
      loading.classList.add('hidden');
      draw();
      toast('Список обновлён');
    } catch (e) {
      loading.className = 'banner err';
      loading.textContent = 'Ошибка: ' + e.message;
    }
  };
  root.querySelector('#v-search').oninput = debounce((e) => { query = e.target.value.trim().toLowerCase(); draw(); }, 200);
  root.querySelector('#v-search').value = query;
  root.querySelector('#v-filter').onchange = (e) => { filter = e.target.value; draw(); };
  root.querySelector('#v-filter').value = filter;

  draw();
}

// ---------- Fabric / Quilt ----------
async function openLoaderModal(vanillaId) {
  const m = openModal({
    title: `Загрузчик для ${vanillaId}`,
    sub: 'Fabric и Quilt ставятся поверх ванильной версии и позволяют запускать моды.',
    body: `<div class="muted">Загрузка списка загрузчиков…</div>`,
    actions: [{ label: 'Закрыть', ghost: true }],
  });

  try {
    const fabricR = await nf('https://meta.fabricmc.net/v2/versions/loader');
    const quiltR = await nf('https://meta.quiltmc.org/v3/versions/loader').catch(() => null);
    const fabric = fabricR.ok ? fabricR.json() : [];
    const quilt = quiltR && quiltR.ok ? quiltR.json() : [];

    const latestFabric = fabric[0];
    const latestQuilt = Array.isArray(quilt) ? quilt[0] : null;

    m.body.innerHTML = `
      <div class="grid cols-2">
        <div class="panel">
          <h3>${ic('layers')} Fabric</h3>
          <div class="field"><label>Версия Fabric</label>
            <select class="input" id="fab-ver">
              ${fabric.slice(0, 40).map((f, i) => `<option value="${esc(f.version)}" ${f.stable && i === 0 ? 'selected' : ''}>${esc(f.version)}${f.stable ? ' (stable)' : ''}</option>`).join('')}
            </select></div>
          <button class="btn primary" id="fab-go" ${latestFabric ? '' : 'disabled'}>Установить Fabric</button>
        </div>
        <div class="panel">
          <h3>${ic('grid')} Quilt</h3>
          <div class="field"><label>Версия Quilt</label>
            <select class="input" id="q-ver">
              ${quilt.length ? quilt.slice(0, 30).map((q) => `<option value="${esc(q.version)}">${esc(q.version)}</option>`).join('') : '<option value="">недоступно</option>'}
            </select></div>
          <button class="btn primary" id="q-go" ${latestQuilt ? '' : 'disabled'}>Установить Quilt</button>
        </div>
      </div>
      <div class="hint mt">Fabric: <a href="https://fabricmc.net" target="_blank" rel="noopener">fabricmc.net</a> ·
      список берётся с meta.fabricmc.net / meta.quiltmc.org</div>`;

    m.body.querySelector('#fab-go').onclick = async () => {
      const loader = m.body.querySelector('#fab-ver').value;
      await installLoader('fabric', vanillaId, loader, m);
    };
    m.body.querySelector('#q-go').onclick = async () => {
      const loader = m.body.querySelector('#q-ver').value;
      await installLoader('quilt', vanillaId, loader, m);
    };
  } catch (e) {
    m.body.innerHTML = `<div class="banner err">Не удалось получить загрузчики: ${esc(e.message)}</div>`;
  }
}

async function installLoader(kind, gameVersion, loaderVersion, m) {
  try {
    m.body.querySelector('#fab-go') && (m.body.querySelector('#fab-go').disabled = true);
    let url, id;
    if (kind === 'fabric') {
      url = `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`;
      const r = await nf(url);
      if (!r.ok) throw new Error(`meta.fabricmc.net: HTTP ${r.status}`);
      const json = r.json();
      id = json.id;
      await api('/api/versions/save', { method: 'POST', body: { json } });
    } else {
      url = `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`;
      const r = await nf(url);
      if (!r.ok) throw new Error(`meta.quiltmc.org: HTTP ${r.status} — попробуйте Fabric`);
      const json = r.json();
      id = json.id;
      await api('/api/versions/save', { method: 'POST', body: { json } });
    }
    await refreshInstalled();
    await ensureVersionFiles(id, {});
    toast('Установлено', `${kind} ${loaderVersion} → ${id}`);
    setSelectedVersion(id);
    m.close();
    location.hash = '#/versions';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } catch (e) {
    toast('Ошибка установки загрузчика', e.message, 'err', 9000);
  }
}
