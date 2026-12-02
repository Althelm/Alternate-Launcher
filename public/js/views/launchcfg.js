// Кастомизация входа в игру: пресеты запуска, JVM/game-аргументы, обёртки, превью команды.
import { api } from '../net.js';
import { S, refreshSettings, setSelectedVersion } from '../state.js';
import { esc, toast, openModal, confirmDialog } from '../ui.js';
import { ic } from '../icons.js';

let activeTab = 'presets';

export async function render(root) {
  await refreshSettings();
  const st = S.settings;
  const current = st.memory?.max || 4096;
  const options = [...new Set([2048, 4096, 6144, 8192, current])].sort((a, b) => a - b);
  root.innerHTML = `
    <div class="view-head"><div><h1>Запуск игры</h1><p>Всё необходимое для комфортной игры — в нескольких простых настройках.</p></div></div>
    <div class="launch-simple">
      <section class="panel launch-intro"><div class="launch-intro-icon">${ic('play', 24)}</div><div><h3>Подготовка к игре</h3><p>При запуске лаунчер проверит файлы игры и попробует установить подходящую Java автоматически.</p></div></section>
      <section class="panel launch-options">
        <h3>Настройки игры</h3>
        <div class="field"><label for="simple-memory">Память для игры</label>
          <select class="input" id="simple-memory">${options.map(n => `<option value="${n}" ${n === current ? 'selected' : ''}>${(n / 1024).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ГБ${n === 4096 ? ' — рекомендуется для большинства сборок' : ''}</option>`).join('')}</select>
          <p class="hint">Для обычной игры обычно хватает 2–4 ГБ. Для крупных сборок может понадобиться больше. Не выделяйте всю память компьютера.</p></div>
        <label class="setting-toggle"><span><b>На весь экран</b><small>Игра откроется в полноэкранном режиме</small></span><input type="checkbox" id="simple-fullscreen" ${st.resolution?.fullscreen ? 'checked' : ''}></label>
        <div class="row mt"><button class="btn primary" id="simple-save">Сохранить</button><span class="hint" id="simple-status" role="status"></span></div>
      </section>
      <details class="advanced-settings"><summary>Дополнительные настройки <span>Для опытных пользователей</span></summary><div id="advanced-body"></div></details>
    </div>`;
  root.querySelector('#simple-save').onclick = async (e) => {
    const button = e.currentTarget; button.disabled = true;
    try {
      const max = Number(root.querySelector('#simple-memory').value);
      const response = await api('/api/settings', { method: 'POST', body: {
        memory: { ...st.memory, min: Math.min(st.memory?.min || 1024, max), max },
        resolution: { ...st.resolution, fullscreen: root.querySelector('#simple-fullscreen').checked },
      } });
      S.settings = response.settings;
      root.querySelector('#simple-status').textContent = 'Сохранено';
      toast('Настройки сохранены');
    } catch (err) { toast('Не удалось сохранить', err.message, 'err'); }
    finally { button.disabled = false; }
  };
  const details = root.querySelector('.advanced-settings');
  details.addEventListener('toggle', () => {
    if (details.open && !details.dataset.loaded) {
      details.dataset.loaded = '1';
      renderAdvanced(root.querySelector('#advanced-body')).catch(err => toast('Ошибка', err.message, 'err'));
    }
  });
}

async function renderAdvanced(root) {
  await refreshSettings();
  const presets = S.settings.launchPresets || [];
  const activeId = S.settings.activePresetId || '';

  root.innerHTML = `
    <div class="view-head">
      <div><h1>Запуск</h1><p>Кастомизация входа в игру: свои аргументы JVM, обёртки (gamemoderun, prime-run…), пресеты и точная команда запуска.</p></div>
    </div>
    <div class="tabs" id="l-tabs">
      <button class="tab" data-t="presets">${ic('grid')} Пресеты</button>
      <button class="tab" data-t="args">${ic('terminal')} Аргументы</button>
      <button class="tab" data-t="cmd">${ic('monitor')} Команда запуска</button>
    </div>
    <div id="l-body"></div>`;

  root.querySelectorAll('#l-tabs .tab').forEach((b) => b.onclick = () => { activeTab = b.dataset.t; draw(root); });
  draw(root);
}

function draw(root) {
  root.querySelectorAll('#l-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.t === activeTab));
  const body = root.querySelector('#l-body');
  if (activeTab === 'presets') drawPresets(body);
  else if (activeTab === 'args') drawArgs(body);
  else drawCmd(body);
}

// ---------- Пресеты ----------

async function drawPresets(body) {
  const r = await api('/api/presets');
  const presets = r.presets;
  const activeId = r.activeId;

  body.innerHTML = `
    <div class="grid cols-2">
      <div class="panel">
        <div class="row"><h3 style="margin:0">Пресеты запуска</h3><span class="spacer"></span>
          <button class="btn sm primary" id="p-new">+ Новый</button></div>
        <div class="list mt" id="p-list">
          ${presets.length ? presets.map((p) => `
            <div class="list-item" data-id="${esc(p.id)}">
              <div class="ico">${p.id === activeId ? ic('zap') : ic('grid')}</div>
              <div class="grow">
                <div class="title">${esc(p.name || 'Без имени')} ${p.id === activeId ? '<span class="badge installed">активен</span>' : ''}</div>
                <div class="meta">${p.wrapper ? 'обёртка: ' + esc(p.wrapper) : ''} ${p.jvmArgs ? '· jvm: ' + esc(p.jvmArgs.slice(0, 40)) : ''}</div>
              </div>
              ${p.id !== activeId ? '<button class="btn sm" data-act="use">Включить</button>' : '<button class="btn sm ghost" data-act="off">Выключить</button>'}
              <button class="btn sm" data-act="edit">${ic('settings')}</button>
              <button class="btn sm danger" data-act="del">${ic('trash')}</button>
            </div>`).join('') : '<div class="muted small">Пресетов нет. Создайте, чтобы раздельно настраивать запуск (например, «PVP», «Скринкаст», «Модпак»).</div>'}
        </div>
      </div>
      <div class="panel">
        <h3>Как это работает</h3>
        <ul class="muted" style="line-height:1.9;padding-left:18px;margin:0">
          <li><b>Обёртка</b> — команда перед java: <span class="mono">gamemoderun</span>, <span class="mono">prime-run</span>, <span class="mono">mangohud</span>…</li>
          <li><b>JVM-аргументы</b> — добавляются после аргументов версии</li>
          <li><b>Аргументы игры</b> — в конец команды (например <span class="mono">--skip-intro</span>)</li>
          <li><b>Переменные окружения</b> — например <span class="mono">MANGOHUD=1</span></li>
          <li>Один активный пресет действует на все запуски; можно отключить в любой момент</li>
        </ul>
        <div class="hint mt">Глобальные «лишние» аргументы — в <a href="#/settings">настройках</a>.</div>
      </div>
    </div>`;

  body.querySelector('#p-new').onclick = () => openPresetEditor(null, () => drawPresets(body));
  body.querySelectorAll('.list-item').forEach((el) => {
    const id = el.dataset.id;
    const p = presets.find((x) => x.id === id);
    el.querySelector('[data-act="use"]')?.addEventListener('click', async () => {
      await api('/api/presets/active', { method: 'POST', body: { id } });
      toast('Пресет включён', p.name);
      drawPresets(body);
    });
    el.querySelector('[data-act="off"]')?.addEventListener('click', async () => {
      await api('/api/presets/active', { method: 'POST', body: { id: '' } });
      drawPresets(body);
    });
    el.querySelector('[data-act="edit"]')?.addEventListener('click', () => openPresetEditor(p, () => drawPresets(body)));
    el.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
      const ok = await confirmDialog('Удалить пресет?', p.name || '', { danger: true });
      if (!ok) return;
      await api('/api/presets/delete', { method: 'POST', body: { id } });
      drawPresets(body);
    });
  });
}

function openPresetEditor(p, after) {
  const isNew = !p;
  const m = openModal({
    title: isNew ? 'Новый пресет' : `Пресет: ${p.name}`,
    wide: true,
    body: `
      <div class="grid cols-2">
        <div>
          <div class="field"><label>Название</label><input class="input" id="pr-name" value="${esc(p?.name || '')}" placeholder="PVP-профиль"></div>
          <div class="field"><label>Обёртка (перед java)</label>
            <input class="input" id="pr-wrap" value="${esc(p?.wrapper || '')}" placeholder="gamemoderun / prime-run / env VAR=1 ..."></div>
          <div class="field"><label>Путь к java (пусто = общий)</label>
            <input class="input" id="pr-java" value="${esc(p?.javaPath || '')}"></div>
          <div class="field"><label>Переменные окружения (KEY=VALUE через ;)</label>
            <input class="input" id="pr-env" value="${esc(Object.entries(p?.env || {}).map(([k, v]) => k + '=' + v).join('; '))}" placeholder="MANGOHUD=1; OBS_ENABLED=0"></div>
        </div>
        <div>
          <div class="field"><label>JVM-аргументы</label>
            <textarea class="input" id="pr-jvm" rows="5" placeholder="-XX:+UseStringDeduplication&#10;-Dfoo=bar">${esc(p?.jvmArgs || '')}</textarea></div>
          <div class="field"><label>Аргументы игры</label>
            <textarea class="input" id="pr-game" rows="4" placeholder="--skip-intro --quickPlayMultiplayer 1.2.3.4">${esc(p?.gameArgs || '')}</textarea></div>
        </div>
      </div>`,
    actions: [
      { label: 'Отмена', ghost: true },
      { label: 'Сохранить', primary: true, onClick: async (close) => {
        const env = {};
        m.body.querySelector('#pr-env').value.split(';').forEach((pair) => {
          const [k, ...v] = pair.split('=');
          if (k && k.trim() && v.length) env[k.trim()] = v.join('=').trim();
        });
        const body = {
          id: p?.id,
          name: m.body.querySelector('#pr-name').value.trim() || 'Пресет',
          wrapper: m.body.querySelector('#pr-wrap').value.trim(),
          javaPath: m.body.querySelector('#pr-java').value.trim(),
          env,
          jvmArgs: m.body.querySelector('#pr-jvm').value.trim(),
          gameArgs: m.body.querySelector('#pr-game').value.trim(),
        };
        await api('/api/presets', { method: 'POST', body });
        close();
        toast('Сохранено', body.name);
        after();
      } },
    ],
  });
}

// ---------- Аргументы ----------

function drawArgs(body) {
  const st = S.settings;
  body.innerHTML = `
    <div class="grid cols-2">
      <div class="panel">
        <h3>Глобальные аргументы</h3>
        <div class="field"><label>JVM (добавляются после аргументов версии)</label>
          <textarea class="input" id="a-jvm" rows="4">${esc(st.jvmArgs || '')}</textarea></div>
        <div class="field"><label>Игра (в конец команды)</label>
          <textarea class="input" id="a-game" rows="4">${esc(st.gameArgs || '')}</textarea></div>
        <div class="field"><label>Сборщик мусора</label>
          <select class="input" id="a-gc">
            <option value="default" ${st.gc === 'default' ? 'selected' : ''}>Стандартный G1</option>
            <option value="aikar" ${st.gc === 'aikar' ? 'selected' : ''}>Aikar's flags</option>
            <option value="custom" ${st.gc === 'custom' ? 'selected' : ''}>Без авто-флагов</option>
          </select></div>
        <button class="btn primary" id="a-save">Сохранить</button>
      </div>
      <div class="panel">
        <h3>Подстановки (доступны в аргументах игры)</h3>
        <div class="list small">
          ${['auth_player_name', 'version_name', 'game_directory', 'assets_root', 'assets_index_name',
             'auth_uuid', 'auth_access_token', 'user_type', 'version_type', 'natives_directory',
             'classpath', 'library_directory', 'resolution_width', 'resolution_height'].map((t) =>
            `<div class="list-item" style="padding:7px 11px"><span class="mono accent">\${${t}}</span></div>`).join('')}
        </div>
        <div class="hint mt">Аргументы из JSON версии обрабатываются в первую очередь, затем ваши — можно переопределять.</div>
      </div>
    </div>`;

  body.querySelector('#a-save').onclick = async () => {
    const r = await api('/api/settings', { method: 'POST', body: {
      jvmArgs: body.querySelector('#a-jvm').value.trim(),
      gameArgs: body.querySelector('#a-game').value.trim(),
      gc: body.querySelector('#a-gc').value,
    }});
    S.settings = r.settings;
    toast('Аргументы сохранены');
  };
}

// ---------- Превью команды ----------

function drawCmd(body) {
  body.innerHTML = `
    <div class="panel">
      <div class="row">
        <h3 style="margin:0">Полная команда запуска</h3><span class="spacer"></span>
        <select class="input" id="c-ver" style="width:auto">
          ${S.installed.map((v) => `<option value="${esc(v.id)}" ${v.id === S.selectedVersion ? 'selected' : ''}>${esc(v.id)}</option>`).join('')}
        </select>
        <select class="input" id="c-inst" style="width:auto">
          <option value="">Основная папка</option>
          ${S.instances.map((i) => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('')}
        </select>
        <button class="btn primary" id="c-gen">Показать</button>
      </div>
      <div class="field mt"><label>Команда (argv)</label>
        <textarea class="input" id="c-out" rows="7" readonly placeholder="Нажмите «Показать»…"></textarea></div>
      <div class="row">
        <button class="btn" id="c-copy">Копировать</button>
        <button class="btn" id="c-run">${ic('play')} Запустить с этими параметрами</button>
        <span class="muted small" id="c-meta"></span>
      </div>
      <div class="hint mt">Команда учитывает активный пресет, настройки памяти, GC и аргументы версии. Реальные токены доступа заменены на <span class="mono">***</span> в логах, здесь показаны как есть — не публикуйте вывод.</div>
    </div>`;

  const gen = async () => {
    const versionId = body.querySelector('#c-ver').value;
    const instanceId = body.querySelector('#c-inst').value;
    setSelectedVersion(versionId);
    const r = await api('/api/launch/preview', { method: 'POST', body: { versionId, instanceId } });
    body.querySelector('#c-out').value = r.command.displayCommand;
    body.querySelector('#c-meta').textContent =
      `mainClass: ${r.command.mainClass} · Java ${r.command.javaRequired}+ · библиотек в classpath: ${r.command.classpathCount}`;
    return r.command;
  };
  body.querySelector('#c-gen').onclick = async () => {
    try { await gen(); } catch (e) { toast('Ошибка', e.message, 'err'); }
  };
  body.querySelector('#c-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(body.querySelector('#c-out').value); toast('Скопировано'); } catch {}
  };
  body.querySelector('#c-run').onclick = async () => {
    try {
      const { launchGame } = await import('../play.js');
      await launchGame({ versionId: body.querySelector('#c-ver').value, instanceId: body.querySelector('#c-inst').value });
    } catch (e) { if (e.message !== 'Отменено') toast('Ошибка', e.message, 'err', 8000); }
  };

  gen().catch(() => {});
}
