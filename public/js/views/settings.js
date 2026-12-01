// Настройки: память, Java, папка игры, окно, GC, ключи API, внешний вид.
import { api } from '../net.js';
import { S, refreshSettings } from '../state.js';
import { esc, toast, confirmDialog, fmtBytes } from '../ui.js';
import { ic } from '../icons.js';
import { ensureJava } from '../play.js';

export async function render(root) {
  const st = S.settings;
  const info = S.info || await api('/api/launcher-info');
  const java = info.java;
  const totalGb = (info.totalMemBytes / 1024 ** 3);
  const maxAllowed = Math.max(1024, Math.floor(totalGb * 1024 * 0.85));
  const sliderMax = Math.max(maxAllowed, st.memory.max); // не зажимаем уже сохранённое значение

  root.innerHTML = `
    <div class="view-head">
      <div><h1>Настройки</h1><p>Память, Java, папка игры, окно, поведение лаунчера и внешний вид.</p></div>
      <div class="actions">
        <button class="btn ghost danger" id="s-reset">Сбросить всё</button>
      </div>
    </div>

    <div class="grid cols-2">
      <div class="panel">
        <h3>${ic('terminal')} Java</h3>
        <div class="field">
          <label>Путь к java (пусто = автопоиск)</label>
          <div class="row">
            <input class="input" id="s-java" value="${esc(st.javaPath || '')}" placeholder="/usr/bin/java или C:\\...\\java.exe" style="flex:1">
            <button class="btn" id="s-javadetect">Найти</button>
          </div>
          <div class="hint">${java ? `Найдена: <b class="mono">${esc(java.path)}</b> · major ${java.major}` : '<b class="danger-txt">Java не найдена в системе</b> — игра не запустится.'}</div>
        </div>
        <div class="hint">Нужная версия <b>скачивается автоматически</b> при запуске игры (Eclipse Adoptium Temurin). Для версий 1.20.5+ — Java 21, 1.18–1.20.4 — 17, 1.17 — 16, 1.16 и старше — 8.</div>
        <div class="field mt">
          <label>Скачать встроенной Java</label>
          <div class="row">
            <button class="btn sm" data-javadl="21">${ic('download')} Java 21</button>
            <button class="btn sm" data-javadl="17">${ic('download')} Java 17</button>
            <button class="btn sm" data-javadl="16">${ic('download')} Java 16</button>
            <button class="btn sm" data-javadl="8">${ic('download')} Java 8</button>
          </div>
          <div class="hint" id="s-javalist">Установленные: загрузка…</div>
        </div>

        <h3 class="mt">${ic('drive')} Память (JVM)</h3>
        <div class="field">
          <label>Минимум: <b id="s-minv">${st.memory.min}</b> МБ</label>
          <input type="range" id="s-min" min="256" max="${Math.min(maxAllowed, 16384)}" step="128" value="${st.memory.min}">
        </div>
        <div class="field">
          <label>Максимум: <b id="s-maxv">${st.memory.max}</b> МБ ${totalGb ? `<span class="muted">(система: ${totalGb.toFixed(1)} ГБ, разумно до ${maxAllowed} МБ)</span>` : ''}</label>
          <input type="range" id="s-max" min="512" max="${sliderMax}" step="128" value="${st.memory.max}">
        </div>
        <div class="row">
          <button class="btn sm" data-mem="2048">2 ГБ</button>
          <button class="btn sm" data-mem="4096">4 ГБ</button>
          <button class="btn sm" data-mem="6144">6 ГБ</button>
          <button class="btn sm" data-mem="8192">8 ГБ</button>
        </div>
      </div>

      <div class="panel">
        <h3>${ic('gamepad')} Игра</h3>
        <div class="field">
          <label>Папка игры (пусто = .launcher/game)</label>
          <input class="input" id="s-gamedir" value="${esc(st.gameDir || '')}" placeholder="${esc(info.gameDir)}">
          <div class="hint">Текущая: <span class="mono">${esc(info.gameDir)}</span></div>
        </div>
        <div class="row">
          <div class="field" style="flex:1"><label>Ширина окна</label>
            <input class="input" type="number" id="s-w" value="${st.resolution.width}" min="320" max="7680"></div>
          <div class="field" style="flex:1"><label>Высота окна</label>
            <input class="input" type="number" id="s-h" value="${st.resolution.height}" min="240" max="4320"></div>
        </div>
        <label class="check mb"><input type="checkbox" id="s-fs" ${st.resolution.fullscreen ? 'checked' : ''}> Полноэкранный режим по умолчанию</label>
        <label class="check mb"><input type="checkbox" id="s-demo" ${st.demo ? 'checked' : ''}> Режим демо</label>
        <label class="check mb"><input type="checkbox" id="s-close" ${st.closeAfterLaunch ? 'checked' : ''}> Закрывать лаунчер после запуска игры</label>
        <label class="check mb"><input type="checkbox" id="s-snaps" ${st.showSnapshots ? 'checked' : ''}> Показывать снапшоты в списке версий</label>

        <h3 class="mt">${ic('refresh')} Сборщик мусора</h3>
        <select class="input" id="s-gc">
          <option value="default" ${st.gc === 'default' ? 'selected' : ''}>Стандартный (G1, безопасный)</option>
          <option value="aikar" ${st.gc === 'aikar' ? 'selected' : ''}>Aikar's (максимум FPS, 1.17+ / Java 17+)</option>
          <option value="custom" ${st.gc === 'custom' ? 'selected' : ''}>Без флагов (только свои JVM-аргументы)</option>
        </select>
      </div>

      <div class="panel">
        <h3>${ic('key')} API и доступ</h3>
        <div class="field">
          <label>CurseForge API-ключ</label>
          <input class="input" id="s-cf" value="${esc(st.cfApiKey || '')}" placeholder="бесплатный ключ с console.curseforge.com" type="password">
          <div class="hint">Нужен для каталога и установки сборок CurseForge. Modrinth работает без ключа.</div>
        </div>
        <div class="field">
          <label>Microsoft Client ID</label>
          <input class="input" id="s-msid" value="${esc(st.msClientId || '')}">
          <div class="hint">По умолчанию публичный client id Prism Launcher. Свой — из Azure App Registration.</div>
        </div>
      </div>

      <div class="panel">
        <h3>${ic('palette')} Внешний вид</h3>
        <div class="field">
          <label>Акцентный цвет</label>
          <div class="row">
            <input type="color" id="s-accent" value="${esc(st.accent || '#4ade80')}">
            <span class="mono small" id="s-accentv">${esc(st.accent || '#4ade80')}</span>
            <button class="btn sm" data-accent="#4ade80">Зелёный</button>
            <button class="btn sm" data-accent="#60a5fa">Синий</button>
            <button class="btn sm" data-accent="#f472b6">Розовый</button>
            <button class="btn sm" data-accent="#fbbf24">Жёлтый</button>
          </div>
        </div>
        <div class="field">
          <label>Подзаголовок главной</label>
          <input class="input" id="s-sub" value="${esc(st.launcherSubtitle || '')}">
        </div>
        <div class="field">
          <label>Дополнительные JVM-аргументы (глобально)</label>
          <textarea class="input" id="s-jvm" rows="2" placeholder="-XX:+UseStringDeduplication">${esc(st.jvmArgs || '')}</textarea>
        </div>
        <div class="field">
          <label>Дополнительные аргументы игры (глобально)</label>
          <textarea class="input" id="s-gameargs" rows="2" placeholder="--skip-intro">${esc(st.gameArgs || '')}</textarea>
        </div>
      </div>
    </div>

    <div class="panel mt">
      <h3>${ic('drive')} Хранилище</h3>
      <div class="row">
        <div><div class="muted small">Папка данных</div><div class="mono">${esc(info.dataDir)}</div></div>
        <div><div class="muted small">Папка игры</div><div class="mono">${esc(info.gameDir)}</div></div>
        <div><div class="muted small">Система</div><div class="mono">${esc(info.platform)}/${esc(info.arch)} · ${esc(info.totalMemText)} RAM · Node ${esc(info.node)}</div></div>
      </div>
      <div class="row mt">
        <button class="btn primary" id="s-save">Сохранить настройки</button>
        <span class="muted small" id="s-saved"></span>
      </div>
    </div>`;

  const $ = (sel) => root.querySelector(sel);

  // живые ползунки памяти
  $('#s-min').oninput = (e) => {
    $('#s-minv').textContent = e.target.value;
    if (+e.target.value > +$('#s-max').value) { $('#s-max').value = e.target.value; $('#s-maxv').textContent = e.target.value; }
  };
  $('#s-max').oninput = (e) => {
    $('#s-maxv').textContent = e.target.value;
    if (+e.target.value < +$('#s-min').value) { $('#s-min').value = e.target.value; $('#s-minv').textContent = e.target.value; }
  };
  root.querySelectorAll('[data-mem]').forEach((b) => b.onclick = () => {
    const v = Math.min(+b.dataset.mem, sliderMax);
    $('#s-max').value = v; $('#s-maxv').textContent = v;
    if (+$('#s-min').value > v) { $('#s-min').value = Math.min(1024, v); $('#s-minv').textContent = $('#s-min').value; }
  });

  $('#s-accent').oninput = (e) => {
    $('#s-accentv').textContent = e.target.value;
    document.documentElement.style.setProperty('--accent', e.target.value);
  };
  root.querySelectorAll('[data-accent]').forEach((b) => b.onclick = () => {
    $('#s-accent').value = b.dataset.accent;
    $('#s-accentv').textContent = b.dataset.accent;
    document.documentElement.style.setProperty('--accent', b.dataset.accent);
  });

  $('#s-javadetect').onclick = async () => {
    const j = await api('/api/java');
    if (j.java) { $('#s-java').value = j.java.path; toast('Java найдена', `${j.java.path} (major ${j.java.major})`); }
    else toast('Java не найдена', 'Установите JDK/JRE 17 или 21 — или скачайте кнопками выше', 'warn');
  };

  async function refreshJavaList() {
    try {
      const j = await api('/api/java');
      const list = (j.installed || []).map((x) => `Java ${x.major}`);
      $('#s-javalist').innerHTML = list.length
        ? `Установленные: <b>${list.join(' · ')}</b> <span class="muted">(${esc(j.dir)})</span>`
        : 'Установленных сборок лаунчера пока нет — нажмите кнопку выше или запустите игру (Java скачается сам).';
    } catch { /* ignore */ }
  }
  refreshJavaList();
  root.querySelectorAll('[data-javadl]').forEach((b) => {
    b.onclick = async () => {
      const mj = Number(b.dataset.javadl);
      b.disabled = true;
      try { await ensureJava(mj); await refreshJavaList(); }
      catch (e) { if (e.message !== 'Отменено') toast('Java', e.message, 'err', 8000); }
      b.disabled = false;
    };
  });

  $('#s-save').onclick = async () => {
    const body = {
      javaPath: $('#s-java').value.trim(),
      gameDir: $('#s-gamedir').value.trim(),
      memory: { min: +$('#s-min').value, max: +$('#s-max').value },
      resolution: { width: +$('#s-w').value, height: +$('#s-h').value, fullscreen: $('#s-fs').checked },
      demo: $('#s-demo').checked,
      closeAfterLaunch: $('#s-close').checked,
      showSnapshots: $('#s-snaps').checked,
      gc: $('#s-gc').value,
      cfApiKey: $('#s-cf').value.trim(),
      msClientId: $('#s-msid').value.trim() || undefined,
      accent: $('#s-accent').value,
      launcherSubtitle: $('#s-sub').value.trim(),
      jvmArgs: $('#s-jvm').value.trim(),
      gameArgs: $('#s-gameargs').value.trim(),
    };
    const r = await api('/api/settings', { method: 'POST', body });
    S.settings = r.settings;
    document.documentElement.style.setProperty('--accent', r.settings.accent);
    $('#s-saved').textContent = '✓ Сохранено ' + new Date().toLocaleTimeString('ru-RU');
    toast('Настройки сохранены');
    const info2 = await api('/api/launcher-info');
    S.info = info2;
  };

  $('#s-reset').onclick = async () => {
    const ok = await confirmDialog('Сбросить настройки?', 'Все параметры вернутся к значениям по умолчанию. Аккаунты и сборки не пострадают.', { danger: true, okLabel: 'Сбросить' });
    if (!ok) return;
    await fetch('/api/settings/reset', { method: 'POST' });
    await refreshSettings();
    render(root);
    toast('Настройки сброшены');
  };
}
