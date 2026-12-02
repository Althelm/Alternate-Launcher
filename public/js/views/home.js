// Главная: запуск ванильной игры или выбранной сборки.
import { api } from '../net.js';
import { S, setSelectedVersion, setSelectedInstance, activeAccount, instanceById } from '../state.js';
import { esc, toast, fmtAgo } from '../ui.js';
import { launchGame } from '../play.js';
import { ic } from '../icons.js';

export async function render(root) {
  const acc = activeAccount();
  const vanilla = S.installed.filter(v => !v.inheritsFrom);
  const selected = S.selectedInstance ? `instance:${S.selectedInstance}` : S.selectedVersion ? `version:${S.selectedVersion}` : '';
  const recent = (await api('/api/quickplay').catch(() => ({ history: [] }))).history || [];
  root.innerHTML = `
    <div class="dashboard">
      <div class="dashboard-heading"><div><div class="dashboard-overline">ВАША ИГРА</div><h1>Главная</h1></div><span class="edition-label"><span></span> JAVA EDITION</span></div>
      <section class="game-stage" aria-labelledby="game-title">
        <div class="game-art" aria-hidden="true"></div>
        <div class="game-content"><div class="game-edition">MINECRAFT <span>/</span> JAVA EDITION</div><h2 id="game-title">Minecraft</h2><p>Играйте в обычную версию или запускайте свои сборки.</p><a class="game-details" href="#/versions">Все версии ${ic('arrowR', 15)}</a></div>
        <div class="stage-bottom"><span>${ic('gamepad', 15)} МИРЫ · МОДЫ · СБОРКИ</span><span>ALTERNATE LAUNCHER</span></div>
      </section>
      <section class="launch-strip" aria-label="Запуск игры">
        <div class="launch-choice"><label for="play-choice">Версия или сборка</label>
          <select class="select-pill" id="play-choice">
            ${!vanilla.length && !S.instances.length ? '<option value="">Сначала выберите версию</option>' : ''}
            ${vanilla.length ? `<optgroup label="Обычный Minecraft">${vanilla.map(v => `<option value="version:${esc(v.id)}" ${selected === `version:${v.id}` ? 'selected' : ''}>Minecraft ${esc(v.id)}</option>`).join('')}</optgroup>` : ''}
            ${S.instances.length ? `<optgroup label="Мои сборки">${S.instances.map(i => `<option value="instance:${esc(i.id)}" ${selected === `instance:${i.id}` ? 'selected' : ''}>${esc(i.name)} · ${esc(i.version || 'версия не задана')}</option>`).join('')}</optgroup>` : ''}
          </select>
        </div>
        <div class="launch-profile"><span>Аккаунт</span><a href="#/accounts">${acc ? esc(acc.label || acc.name) : 'Добавить аккаунт'} ${ic('arrowR', 13)}</a></div>
        <button class="btn-play" id="play-btn">${ic('play', 18)} Играть</button>
      </section>
      <section class="dashboard-library" aria-labelledby="library-heading">
        <div class="section-title"><div><h2 id="library-heading">Библиотека</h2><p>Всё, что нужно для игры</p></div><a href="#/instances">Все сборки ${ic('arrowR', 15)}</a></div>
        <div class="library-grid">
          <a class="library-entry" href="#/versions"><span class="library-icon library-vanilla">${ic('box', 23)}</span><span class="library-copy"><strong>Версии игры</strong><small>Выбрать Minecraft</small></span>${ic('arrowR', 17)}</a>
          <a class="library-entry" href="#/instances"><span class="library-icon library-packs">${ic('package', 23)}</span><span class="library-copy"><strong>Мои сборки</strong><small>${S.instances.length ? `Создано: ${S.instances.length}` : 'Создать свою сборку'}</small></span>${ic('arrowR', 17)}</a>
          <a class="library-entry" href="#/workshop"><span class="library-icon library-mods">${ic('puzzle', 23)}</span><span class="library-copy"><strong>Мастерская</strong><small>Моды и готовые сборки</small></span>${ic('arrowR', 17)}</a>
        </div>
      </section>
      <section class="dashboard-recent" aria-labelledby="recent-heading">
        <div class="section-title"><div><h2 id="recent-heading">Недавние запуски</h2><p>Быстрый доступ к последним играм</p></div><a href="#/quickplay">Вся история ${ic('arrowR', 15)}</a></div>
        ${recent.length ? `<div class="recent-list">${recent.slice(0, 3).map(h => `<div class="recent-row"><span class="recent-icon">${ic(h.type === 'world' ? 'globe' : h.type === 'server' ? 'server' : 'package', 18)}</span><div class="recent-info"><strong>${esc(h.label)}</strong><small>${esc(h.detail || '')}</small></div><span class="recent-time">${fmtAgo(h.at)}</span><button class="recent-play" aria-label="Запустить ${esc(h.label)}" data-replay='${esc(JSON.stringify(h.launch || {}))}'>${ic('play', 16)}</button></div>`).join('')}</div>` : `<div class="recent-empty">${ic('clock', 20)}<span>Здесь появятся последние запуски.</span><a href="#/quickplay">Быстрая игра ${ic('arrowR', 14)}</a></div>`}
      </section>
    </div>`;
  root.querySelectorAll('[data-replay]').forEach(el => el.onclick = async () => {
    try { await launchGame({ ...JSON.parse(el.dataset.replay), label: 'Повторный запуск' }); }
    catch (e) { if (e.message !== 'Отменено') toast('Ошибка запуска', e.message, 'err', 9000); }
  });
  const choice = root.querySelector('#play-choice');
  const sync = () => {
    const [kind, id] = choice.value.split(':');
    if (kind === 'instance') { setSelectedInstance(id); const inst = instanceById(id); if (inst?.version) setSelectedVersion(inst.version); }
    else if (kind === 'version') { setSelectedInstance(''); setSelectedVersion(id); }
  };
  choice.onchange = sync;
  root.querySelector('#play-btn').onclick = async e => {
    if (!activeAccount()) { toast('Добавьте аккаунт', 'Оффлайн или Microsoft — выбирайте сами.', 'warn'); location.hash = '#/accounts'; return; }
    if (!choice.value) { location.hash = '#/versions'; return; }
    sync();
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Подготовка…';
    try { await launchGame({ versionId: S.selectedVersion, instanceId: S.selectedInstance, label: S.selectedInstance ? instanceById(S.selectedInstance)?.name : S.selectedVersion }); }
    catch (err) { if (err.message !== 'Отменено') toast('Ошибка запуска', err.message, 'err', 10000); }
    finally { btn.disabled = false; btn.innerHTML = `${ic('play', 18)} Играть`; }
  };
}
