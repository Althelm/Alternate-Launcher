// Сборки: свои инстансы с изолированной папкой, импорт из ZIP, управление файлами.
import { api, nf, downloadPlan } from '../net.js';
import { S, refreshInstances, setSelectedInstance, setSelectedVersion, instanceById, loadManifest } from '../state.js';
import { esc, toast, fmtAgo, confirmDialog, openModal, progressOverlay } from '../ui.js';
import { launchGame, ensureVersionInstalled, ensureVersionFiles } from '../play.js';
import { ic } from '../icons.js';
import { px } from '../pixel-icons.js';
import { installLoaderProfile } from '../loaders.js';

export async function render(root) {
  await refreshInstances();
  root.innerHTML = `
    <div class="view-head">
      <div><h1>Сборки</h1><p>Изолированные папки со своими модами, мирами и настройками. Импорт из ZIP любого формата.</p></div>
      <div class="actions">
        <button class="btn" id="i-import">${ic('package')} Из ZIP</button>
        <button class="btn primary" id="i-create">+ Новая сборка</button>
      </div>
    </div>
    <div class="grid cols-3" id="i-grid"></div>`;

  const grid = root.querySelector('#i-grid');
  drawGrid();

  function drawGrid() {
    if (!S.instances.length) {
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1">
        <div class="e-ico">${px('pack', 40)}</div><b>Сборок пока нет</b>
        Создайте пустую сборку или импортируйте ZIP (mrpack, CurseForge, MultiMC, мир, mods…).</div>`;
      return;
    }
    grid.innerHTML = S.instances.map((i) => `
      <div class="card" data-id="${esc(i.id)}">
        <div class="row" style="gap:10px">
          <div class="ico" style="width:46px;height:46px;border-radius:0;background:var(--panel3);border:2px solid #000;display:flex;align-items:center;justify-content:center;font-size:20px;overflow:hidden">
            ${i.icon ? `<img src="/api/instances/${esc(i.id)}/icon?t=${Date.now()}" onerror="this.remove()">` : ic('package')}
          </div>
          <div style="min-width:0;flex:1">
            <h4 style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.name)}</h4>
            <div class="sub">${esc(i.version || 'версия не задана')}${i.loader ? ' · ' + esc(i.loader) : ''}</div>
          </div>
          ${i.versionInstalled ? '<span class="badge installed">ok</span>' : '<span class="badge danger">нет версии</span>'}
        </div>
        <div class="row mt" style="gap:6px">
          <span class="badge">${ic('puzzle', 13)} ${i.mods}</span>
          <span class="badge">${ic('globe', 13)} ${i.worlds}</span>
          <span class="badge">${fmtAgo(i.lastPlayed)}</span>
        </div>
        ${i.description ? `<div class="sub mt">${esc(i.description)}</div>` : ''}
        <div class="card-actions">
          <button class="btn sm primary" data-act="play">${ic('play')} Играть</button>
          <button class="btn sm" data-act="files">Файлы</button>
          <button class="btn sm" data-act="export" title="Экспорт сборки в ZIP">${ic('download')} Экспорт</button>
          <button class="btn sm" data-act="edit">${ic('settings')}</button>
          <button class="btn sm danger" data-act="del">${ic('trash')}</button>
        </div>
      </div>`).join('');

    grid.querySelectorAll('.card').forEach((card) => {
      const id = card.dataset.id;
      const inst = instanceById(id);
      card.querySelector('[data-act="play"]').onclick = async (e) => {
        e.stopPropagation();
        try {
          await launchGame({ versionId: inst.version, instanceId: inst.id, label: inst.name });
        } catch (err) { if (err.message !== 'Отменено') toast('Ошибка', err.message, 'err', 8000); }
      };
      card.querySelector('[data-act="files"]').onclick = () => openFiles(inst);
      card.querySelector('[data-act="export"]').onclick = () => {
        window.open('/api/instances/' + encodeURIComponent(id) + '/export', '_blank');
      };
      card.querySelector('[data-act="edit"]').onclick = () => openEdit(inst);
      card.querySelector('[data-act="del"]').onclick = async (e) => {
        e.stopPropagation();
        const withFiles = await confirmDialog('Удалить сборку?', `«${inst.name}»: удалить вместе с папкой (миры, моды)?`, { danger: true, okLabel: 'С папкой' });
        if (withFiles) {
          await api('/api/instances/delete', { method: 'POST', body: { id, deleteFiles: true } });
        } else {
          const ok = await confirmDialog('Только из списка?', 'Папка останется на диске.', { okLabel: 'Из списка' });
          if (!ok) return;
          await api('/api/instances/delete', { method: 'POST', body: { id, deleteFiles: false } });
        }
        await refreshInstances();
        drawGrid();
        toast('Удалено', inst.name);
      };
    });
  }

  root.querySelector('#i-create').onclick = () => openCreate();
  root.querySelector('#i-import').onclick = () => { location.hash = '#/workshop'; setTimeout(() => {
    const tabBtn = document.querySelector('[data-tab="zip"]');
    tabBtn && tabBtn.click();
  }, 60); };
}

async function openCreate() {
  const m = openModal({
    title: 'Создать сборку',
    sub: 'Своя папка для модов, миров и настроек. Начните с версии Minecraft и загрузчика.',
    body: `<div class="field"><label>Название сборки</label><input class="input" id="c-name" placeholder="Например, Мой уютный мир" maxlength="64"></div>
      <div class="field"><label>Версия Minecraft</label><select class="input" id="c-ver"><option value="">Загружаем версии…</option></select></div>
      <div class="field"><label>Загрузчик модов</label><select class="input" id="c-loader"><option value="vanilla">Без модов — обычный Minecraft</option><option value="fabric">Fabric</option><option value="quilt">Quilt</option><option value="forge">Forge</option><option value="neoforge">NeoForge</option></select><div class="hint">Для модов выберите загрузчик, который указан на странице мода.</div></div>
      <div class="field"><label>Описание <span class="muted">необязательно</span></label><input class="input" id="c-desc" placeholder="Для чего эта сборка?"></div><div id="c-status" class="hint" role="status"></div>`,
    actions: [{ label: 'Отмена', ghost: true }, { label: 'Создать сборку', primary: true, onClick: async close => {
      const name = m.body.querySelector('#c-name').value.trim();
      const game = m.body.querySelector('#c-ver').value;
      const loader = m.body.querySelector('#c-loader').value;
      if (!name) throw new Error('Введите название сборки');
      if (!game) throw new Error('Выберите версию Minecraft');
      m.body.querySelector('#c-status').textContent = 'Подготавливаем версию и загрузчик…';
      const version = await installLoaderProfile(loader, game);
      const result = await api('/api/instances', { method:'POST', body: { name, version, description:m.body.querySelector('#c-desc').value.trim() } });
      if (loader !== 'vanilla') await api('/api/instances/update', { method:'POST', body: { id:result.instance.id, patch: { loader } } });
      await refreshInstances(); setSelectedInstance(result.instance.id); setSelectedVersion(version);
      close(); toast('Сборка готова', name); const { rerender } = await import('../app.js'); rerender();
    } }],
  });
  const sel = m.body.querySelector('#c-ver');
  try {
    const manifest = await loadManifest();
    const versions = manifest.versions.filter(v => v.type === 'release' || v.type === 'snapshot').slice(0, 120);
    sel.innerHTML = versions.map(v => `<option value="${esc(v.id)}" ${v.id === manifest.latest.release ? 'selected' : ''}>${esc(v.id)}${v.id === manifest.latest.release ? ' · последняя стабильная' : v.type === 'snapshot' ? ' · снимок' : ''}</option>`).join('');
  } catch {
    const installed = S.installed.filter(v => !v.inheritsFrom);
    sel.innerHTML = installed.length ? installed.map(v => `<option value="${esc(v.id)}">${esc(v.id)} · установлена</option>`).join('') : '<option value="">Нет списка версий — проверьте интернет</option>';
  }
}

function openEdit(inst) {
  const m = openModal({
    title: `Настройки сборки: ${inst.name}`,
    body: `
      <div class="field"><label>Название</label><input class="input" id="e-name" value="${esc(inst.name)}"></div>
      <div class="field"><label>Версия</label>
        <select class="input" id="e-ver">
          ${S.installed.map((v) => `<option value="${esc(v.id)}" ${v.id === inst.version ? 'selected' : ''}>${esc(v.id)}</option>`).join('')}
        </select></div>
      <div class="field"><label>Описание</label><input class="input" id="e-desc" value="${esc(inst.description || '')}"></div>
      <div class="field"><label>Память для этой сборки, МБ</label><input class="input" type="number" id="e-memory" min="512" max="65536" value="${esc(inst.overrides?.memory?.max || '')}" placeholder="По общим настройкам"><div class="hint">Пустое поле — использовать общую настройку.</div></div>
      <div class="field"><label>Своя Java для этой сборки</label><input class="input" id="e-java" value="${esc(inst.overrides?.javaPath || '')}" placeholder="Автоматически"><div class="hint">Укажите путь к java.exe только при необходимости.</div></div>
      <div class="field"><label>Иконка (PNG, до 100 КБ)</label><input type="file" id="e-icon" accept="image/png" class="input" style="padding:6px"></div>`,
    actions: [
      { label: 'Отмена', ghost: true },
      { label: 'Сохранить', primary: true, onClick: async (close) => {
        const name = m.body.querySelector('#e-name').value.trim();
        const version = m.body.querySelector('#e-ver').value;
        const description = m.body.querySelector('#e-desc').value.trim();
        const iconFile = m.body.querySelector('#e-icon').files[0];
        const value = m.body.querySelector('#e-memory').value.trim();
        const overrides = { ...(inst.overrides || {}) };
        if (value) { const max = Number(value); if (!Number.isInteger(max) || max < 512 || max > 65536) throw new Error('Память должна быть от 512 до 65536 МБ'); overrides.memory = { min: Math.min(1024, max), max }; } else delete overrides.memory;
        const javaPath = m.body.querySelector('#e-java').value.trim();
        if (javaPath) overrides.javaPath = javaPath; else delete overrides.javaPath;
        await api('/api/instances/update', { method: 'POST', body: { id: inst.id, patch: { name, version, description, overrides } } });
        if (iconFile) {
          if (iconFile.size > 100 * 1024) throw new Error('Иконка больше 100 КБ');
          await fetch(`/api/instances/${inst.id}/icon`, { method: 'POST', body: iconFile });
        }
        await refreshInstances();
        close();
        toast('Сохранено', name);
        const { rerender } = await import('../app.js');
        rerender();
      } },
    ],
  });
}

async function openFiles(inst) {
  const m = openModal({
    title: `Файлы: ${inst.name}`,
    sub: `Папка сборки: instances/${inst.id}/game`,
    wide: true,
    body: `
      <div class="toolbar">
        <select class="input" id="fl-sub" style="width:auto">
          <option value="mods">mods</option>
          <option value="resourcepacks">resourcepacks</option>
          <option value="shaderpacks">shaderpacks</option>
          <option value="config">config</option>
          <option value="saves">saves</option>
        </select>
        <span class="spacer"></span>
        <span class="muted small" id="fl-count"></span>
      </div>
      <div class="list" id="fl-list" style="max-height:400px;overflow-y:auto"></div>`,
    actions: [{ label: 'Закрыть', ghost: true }],
  });

  const load = async () => {
    const sub = m.body.querySelector('#fl-sub').value;
    const listEl = m.body.querySelector('#fl-list');
    try {
      const r = await api(`/api/instances/${inst.id}/files?sub=${sub}`);
      const entries = r.entries.filter((e) => e.type === 'file' || sub === 'saves');
      m.body.querySelector('#fl-count').textContent = `${entries.length} записей`;
      listEl.innerHTML = entries.length ? entries.map((e) => `
        <div class="list-item">
          <div class="ico">${e.type === 'dir' ? ic('folder') : e.name.endsWith('.jar') ? ic('puzzle') : ic('file')}</div>
          <div class="grow"><div class="title">${esc(e.name)}</div>
            <div class="meta">${e.sizeText || ''}</div></div>
          ${e.type === 'file' ? `<button class="btn sm danger" data-del="${esc(e.path)}">${ic('trash')}</button>` : ''}
        </div>`).join('') : '<div class="muted small">Пусто.</div>';
      listEl.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
        const ok = await confirmDialog('Удалить?', b.dataset.del, { danger: true, okLabel: 'Удалить' });
        if (!ok) return;
        await api('/api/fs/remove', { method: 'POST', body: { vpath: `instances:${inst.id}/game/${sub}/${b.dataset.del}` } });
        load();
      });
    } catch (e) {
      listEl.innerHTML = `<div class="banner err">${esc(e.message)}</div>`;
    }
  };
  m.body.querySelector('#fl-sub').onchange = load;
  await load();
}
