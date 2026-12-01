// Быстрая игра: миры, серверы (из servers.dat + свои), история запусков.
import { api } from '../net.js';
import { S, setSelectedVersion, setSelectedInstance } from '../state.js';
import { esc, toast, fmtAgo, confirmDialog, openModal } from '../ui.js';
import { launchGame } from '../play.js';
import { ic } from '../icons.js';
import { px } from '../pixel-icons.js';

export async function render(root) {
  root.innerHTML = `
    <div class="view-head">
      <div><h1>Быстрая игра</h1><p>Миры и серверы, которые вы запускали раньше — всё в один клик.</p></div>
      <div class="actions">
        <button class="btn" id="q-add-server">+ Сервер</button>
        <button class="btn ghost" id="q-clear">Очистить историю</button>
      </div>
    </div>
    <div id="q-body"><div class="muted">Загрузка…</div></div>`;

  const data = await api('/api/quickplay');
  const body = root.querySelector('#q-body');

  root.querySelector('#q-add-server').onclick = () => openAddServer(() => render(root));
  root.querySelector('#q-clear').onclick = async () => {
    const ok = await confirmDialog('Очистить историю?', 'Список недавних запусков будет очищен.', { danger: true });
    if (!ok) return;
    await api('/api/quickplay/history/clear', { method: 'POST', body: {} });
    render(root);
  };

  const manual = data.manualServers || [];
  const dat = data.datServers || [];
  const seen = new Set();
  const servers = [...manual, ...dat.filter((s) => {
    const k = s.address;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  })];
  const worlds = data.worlds || [];
  const history = data.history || [];

  body.innerHTML = `
    <div class="grid cols-2">
      <div class="panel">
        <h3>${px('globe', 18)} Миры (${worlds.length})</h3>
        <div class="list" id="q-worlds">
          ${worlds.length ? worlds.map((w) => `
            <div class="list-item">
              <div class="ico">${ic('globe')}</div>
              <div class="grow">
                <div class="title">${esc(w.name)}</div>
                <div class="meta">${esc(w.version || '')} · ${esc(w.folder)} · ${esc(w.mtimeText || '')}</div>
              </div>
              <button class="btn sm primary" data-world="${esc(w.key)}">Играть</button>
            </div>`).join('') : `
            <div class="empty"><div class="e-ico">${ic('globe', 36)}</div><b>Миров нет</b>Создайте мир в игре или установите архив мира из ZIP.</div>`}
        </div>
      </div>

      <div class="panel">
        <h3>${px('server', 18)} Серверы (${servers.length})</h3>
        <div class="list" id="q-servers">
          ${servers.length ? servers.map((s) => `
            <div class="list-item">
              <div class="ico">${s.source === 'servers.dat' ? ic('clipboard') : ic('star')}</div>
              <div class="grow">
                <div class="title">${esc(s.name || s.address)}</div>
                <div class="meta mono">${esc(s.address)}</div>
              </div>
              ${s.id ? `<button class="btn sm ghost" data-del="${esc(s.id)}">${ic('trash')}</button>` : ''}
              <button class="btn sm primary" data-srv="${esc(s.address)}">Играть</button>
            </div>`).join('') : `
            <div class="empty"><div class="e-ico">${ic('server', 36)}</div><b>Серверов нет</b>Добавьте свой или зайдите в игру на сервер — он появится здесь.</div>`}
        </div>
      </div>
    </div>

    <div class="panel mt">
      <h3>${ic('clock')} Недавние запуски (${history.length})</h3>
      <div class="list" id="q-hist">
        ${history.length ? history.map((h) => `
          <div class="list-item">
            <div class="ico">${h.type === 'world' ? ic('globe') : h.type === 'server' ? ic('server') : ic('package')}</div>
            <div class="grow">
              <div class="title">${esc(h.label)}</div>
              <div class="meta">${esc(h.detail || '')} · ${fmtAgo(h.at)}</div>
            </div>
            <button class="btn sm" data-again="${esc(JSON.stringify(h.launch || {}))}">${ic('play')} Ещё раз</button>
          </div>`).join('') : '<div class="muted small">Пока ни одного запуска.</div>'}
      </div>
    </div>`;

  body.querySelectorAll('[data-world]').forEach((b) => b.onclick = async () => {
    const w = worlds.find((x) => x.key === b.dataset.world);
    if (!w) return;
    try {
      // версия мира может отличаться — используем выбранную версию лаунчера
      await launchGame({
        worldName: w.folder,
        label: `Мир: ${w.name}`,
        instanceId: w.root.startsWith('inst:') ? w.root.slice(5) : '',
      });
    } catch (e) { if (e.message !== 'Отменено') toast('Ошибка', e.message, 'err', 8000); }
  });

  body.querySelectorAll('[data-srv]').forEach((b) => b.onclick = async () => {
    try {
      await launchGame({ serverAddress: b.dataset.srv, label: `Сервер: ${b.dataset.srv}` });
    } catch (e) { if (e.message !== 'Отменено') toast('Ошибка', e.message, 'err', 8000); }
  });

  body.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    await api('/api/quickplay/servers/delete', { method: 'POST', body: { id: b.dataset.del } });
    render(root);
  });

  body.querySelectorAll('[data-again]').forEach((b) => b.onclick = async () => {
    try {
      const l = JSON.parse(b.dataset.again);
      await launchGame({ ...l, label: 'Повторный запуск' });
    } catch (e) { if (e.message !== 'Отменено') toast('Ошибка', e.message, 'err', 8000); }
  });
}

function openAddServer(after) {
  const m = openModal({
    title: 'Добавить сервер',
    body: `
      <div class="field"><label>Название</label><input class="input" id="as-name" placeholder="Мой сервер"></div>
      <div class="field"><label>Адрес</label><input class="input" id="as-addr" placeholder="play.example.com:25565"></div>`,
    actions: [
      { label: 'Отмена', ghost: true },
      { label: 'Добавить', primary: true, onClick: async (close) => {
        const name = m.body.querySelector('#as-name').value.trim();
        const address = m.body.querySelector('#as-addr').value.trim();
        if (!address) throw new Error('Укажите адрес сервера');
        await api('/api/quickplay/servers', { method: 'POST', body: { name, address } });
        close();
        toast('Сервер добавлен', address);
        after && after();
      } },
    ],
  });
}
