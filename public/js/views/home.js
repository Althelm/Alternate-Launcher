// Главная: большой кнопка запуска, выбор версии/аккаунта, статистика, последние запуски.
import { api, nf } from '../net.js';
import { S, setSelectedVersion, setSelectedInstance, activeAccount, instanceById } from '../state.js';
import { esc, toast, fmtAgo, fmtBytes } from '../ui.js';
import { launchGame } from '../play.js';
import { ic } from '../icons.js';
import { px } from '../pixel-icons.js';

export async function render(root) {
  const acc = activeAccount();
  const versions = S.installed;
  const javaOk = !!S.info?.java;

  const recent = (await api('/api/quickplay').catch(() => ({ history: [] }))).history || [];

  root.innerHTML = `
    <div class="hero" style="background-image:url('/assets/hero.jpg')">
      <h1 class="sr-only">Alternate Launcher</h1>
      <img class="hero-logo" src="/assets/logo.svg" alt="Alternate Launcher" width="430">
      <p class="sub">${esc(S.settings.launcherSubtitle || 'Твой вход в мир Minecraft: версии, моды, сборки, друзья — всё в одном месте.')}</p>
      <div class="play-row">
        <button class="btn-play" id="play-btn">${ic('play', 20)} Играть</button>
        <select class="select-pill" id="play-version" title="Версия">
          ${versions.length ? versions.map((v) =>
            `<option value="${esc(v.id)}" ${v.id === S.selectedVersion ? 'selected' : ''}>${esc(v.id)}${v.inheritsFrom ? ' · ' + esc(v.inheritsFrom) : ''}</option>`).join('')
          : '<option value="">— версии не установлены —</option>'}
        </select>
        <select class="select-pill" id="play-instance" title="Сборка / папка">
          <option value="" ${!S.selectedInstance ? 'selected' : ''}>Основная папка</option>
          ${S.instances.map((i) => `<option value="${esc(i.id)}" ${i.id === S.selectedInstance ? 'selected' : ''}>${esc(i.name)} · ${esc(i.version)}</option>`).join('')}
        </select>
        <div class="chip" style="cursor:default" title="Аккаунт">
          <span class="avatar"></span> ${esc(acc ? (acc.label || acc.name) : 'нет аккаунта')}
        </div>
      </div>
    </div>

    ${!javaOk ? `<div class="banner info">${ic('info')} <div><b>Всё готово к настройке.</b> При запуске лаунчер попробует установить подходящую Java автоматически.</div></div>` : ''}
    ${!versions.length ? `<div class="banner info">${ic('package')} <div><b>Версии не установлены.</b> <a href="#/versions">Выбрать и установить версию →</a></div></div>` : ''}
    ${!acc ? `<div class="banner info">${ic('user')} <div><b>Нет аккаунта.</b> <a href="#/accounts">Добавить оффлайн или официальный аккаунт →</a></div></div>` : ''}

    <div class="quick-stats">
      <div class="stat click" data-go="#/versions"><div class="k">Версии</div><div class="v">${versions.length}</div></div>
      <div class="stat click" data-go="#/instances"><div class="k">Сборки</div><div class="v">${S.instances.length}</div></div>
      <div class="stat click" data-go="#/friends"><div class="k">Друзья онлайн</div><div class="v">${S.peers.length}</div></div>
      <div class="stat"><div class="k">Память</div><div class="v">${S.settings.memory.max} МБ</div></div>
    </div>

    <div class="grid cols-2 mt">
      <div class="panel">
        <h3>${ic('zap')} Быстрая игра</h3>
        ${recent.length ? `<div class="list">${recent.slice(0, 5).map((h) => `
          <div class="list-item">
            <div class="ico">${h.type === 'world' ? ic('globe') : h.type === 'server' ? ic('server') : ic('package')}</div>
            <div class="grow">
              <div class="title">${esc(h.label)}</div>
              <div class="meta">${esc(h.detail || '')} · ${fmtAgo(h.at)}</div>
            </div>
            <button class="btn sm" data-replay='${esc(JSON.stringify(h.launch || {}))}'>${ic('play')}</button>
          </div>`).join('')}</div>`
        : `<div class="empty"><div class="e-ico">${ic('zap', 36)}</div><b>Пока пусто</b>Запустите мир или сервер — он появится здесь.</div>`}
        <div class="mt"><a href="#/quickplay" class="small">Все миры и серверы →</a></div>
      </div>

      <div class="panel">
        <h3>${ic('grid')} Быстрый доступ</h3>
        <div class="qtiles">
          <button class="qtile" data-go="#/workshop">${px('store', 34)}<span>Мастерская</span><span class="meta">Modrinth и CurseForge</span></button>
          <button class="qtile" data-go="#/instances">${px('chest', 34)}<span>Сборки</span><span class="meta">изолированные папки</span></button>
          <button class="qtile" data-go="#/launchcfg">${ic('settings', 30)}<span>Запуск</span><span class="meta">Память и параметры игры</span></button>
          <button class="qtile" data-go="#/accounts">${ic('user', 30)}<span>Аккаунты</span><span class="meta">${S.accounts.length} шт. · скины</span></button>
        </div>
      </div>
    </div>`;

  root.querySelectorAll('[data-go]').forEach((el) => el.onclick = () => { location.hash = el.dataset.go; });
  root.querySelectorAll('[data-replay]').forEach((el) => el.onclick = async (e) => {
    e.stopPropagation();
    try {
      const l = JSON.parse(el.dataset.replay);
      await launchGame({ ...l, label: 'Повторный запуск' });
    } catch (err) { toast('Ошибка запуска', err.message, 'err', 8000); }
  });

  const verSel = root.querySelector('#play-version');
  verSel.onchange = () => setSelectedVersion(verSel.value);
  const instSel = root.querySelector('#play-instance');
  instSel.onchange = () => setSelectedInstance(instSel.value);

  const playBtn = root.querySelector('#play-btn');
  playBtn.onclick = async () => {
    if (!activeAccount()) { toast('Нет аккаунта', 'Добавьте аккаунт во вкладке «Аккаунты»', 'warn'); location.hash = '#/accounts'; return; }
    if (!S.selectedVersion) { toast('Нет версии', 'Установите версию во вкладке «Версии»', 'warn'); location.hash = '#/versions'; return; }
    playBtn.disabled = true;
    const old = playBtn.textContent;
    playBtn.textContent = 'Запуск…';
    try {
      await launchGame({
        versionId: S.selectedVersion,
        instanceId: S.selectedInstance,
        label: (S.selectedInstance ? instanceById(S.selectedInstance)?.name + ' · ' : '') + S.selectedVersion,
      });
    } catch (e) {
      if (e.message !== 'Отменено') toast('Ошибка запуска', e.message, 'err', 9000);
    } finally {
      playBtn.disabled = false;
      playBtn.textContent = old;
    }
  };
}
