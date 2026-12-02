// Движок запуска: установка файлов версии, запуск игры, окно логов.
import { api, nf, downloadPlan, onWs, wsSend } from './net.js';
import { S, loadManifest, fetchVersionJson, refreshInstalled, instanceById, setSelectedVersion } from './state.js';
import { progressOverlay, openModal, toast, esc, fmtBytes } from './ui.js';
import { ic } from './icons.js';

/** Установка/допроверка файлов версии (loop prepare → download). */
export async function ensureVersionFiles(versionId, opts = {}) {
  const progress = progressOverlay(`Подготовка ${versionId}`);
  progress.update({ sub: 'Анализ необходимых файлов…' });
  try {
    let complete = false;
    for (let round = 0; round < 8; round++) {
      if (progress.signal.aborted) throw new Error('Отменено');
      const plan = await api('/api/versions/prepare', {
        method: 'POST',
        body: {
          versionId,
          customResolution: opts.customResolution || null,
          demo: !!opts.demo,
          quickPlay: opts.quickPlay || null,
        },
      });
      if (plan.done) {
        progress.update({ sub: 'Все файлы на месте ✓', doneBytes: 1, totalBytes: 1 });
        complete = true;
        break;
      }
      progress.update({ sub: `Скачивание: ${plan.files.length} файлов, ${fmtBytes(plan.totalBytes)}` });
      await downloadPlan(plan.files, {
        signal: progress.signal,
        onProgress: (p) => progress.update({ ...p, sub: `Скачивание ${versionId}…` }),
      });
    }
    if (!complete) throw new Error('Не удалось подготовить все файлы версии; проверьте подключение и повторите попытку.');
    await refreshInstalled();
    return true;
  } catch (e) {
    if (e.message === 'Отменено') { progress.close(); throw e; }
    progress.fail(e.message);
    setTimeout(() => progress.close(), 6000);
    throw e;
  } finally {
    progress.close();
  }
}

/** Проверка: версия доступна? Если нет — ставим из manifest. */
export async function ensureVersionInstalled(versionId) {
  const have = S.installed.some((v) => v.id === versionId);
  if (have) return;
  const manifest = await loadManifest();
  const entry = manifest.versions.find((v) => v.id === versionId);
  if (!entry) throw new Error(`Версия ${versionId} не найдена в манифесте Mojang`);
  const json = await fetchVersionJson(entry.url);
  await api('/api/versions/save', { method: 'POST', body: { json } });
  await refreshInstalled();
}

/** Подбор и автоматическая установка Java через сервер лаунчера. */
export async function ensureJava(major, component = null, instanceId = '') {
  major = Number(major);
  if (!major) throw new Error('Не удалось определить необходимую версию Java');
  const info = await api(`/api/java?required=${major}${instanceId ? '&instanceId=' + encodeURIComponent(instanceId) : ''}`);
  if (info.java && info.java.major >= major) return info.java.major;
  const progress = progressOverlay(`Установка Java ${major}`);
  let closed = false;
  const timer = setInterval(async () => {
    try { const r = await api('/api/java/install/progress'); if (!closed && r.progress) progress.update(r.progress); } catch {}
  }, 500);
  try {
    progress.update({ sub: 'Скачиваем и проверяем подходящую Java. Это может занять несколько минут…' });
    const response = await fetch('/api/java/install', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ major, component }), signal: progress.signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok === false) throw new Error(result.error || `HTTP ${response.status}`);
    toast('Java установлена', `Java ${result.major} готова к запуску`);
    if (S.info) S.info.java = { path: result.path, major: result.major };
    return major;
  } catch (e) {
    if (e.name === 'AbortError' || e.message === 'Отменено') throw new Error('Отменено');
    throw new Error(`Не удалось установить Java ${major}: ${e.message}. Проверьте интернет или укажите путь к подходящей Java в настройках.`);
  } finally { closed = true; clearInterval(timer); progress.close(); }
}

/**
 * Полный запуск: установить версии → файлы → /api/launch → окно логов.
 * opts: { versionId, instanceId, worldName, serverAddress, label, demo, useResolution }
 */
export async function launchGame(opts) {
  let versionId = opts.versionId || S.selectedVersion;
  if (!versionId) throw new Error('Не выбрана версия игры');

  await ensureVersionInstalled(versionId);

  // если это инстанс — его версия может отличаться
  if (opts.instanceId) {
    const inst = instanceById(opts.instanceId);
    if (inst && inst.version && inst.version !== versionId && !opts.forceVersion) {
      versionId = inst.version;
      setSelectedVersion(versionId);
      await ensureVersionInstalled(versionId);
    }
  }

  await ensureVersionFiles(versionId, opts);

  // Автоустановка Java, соответствующей версии игры.
  if (!opts.skipJava) {
    const need = await api(`/api/java/required?versionId=${encodeURIComponent(versionId)}`);
    await ensureJava(need.major, need.component, opts.instanceId);
  }

  const res = await api('/api/launch', {
    method: 'POST',
    body: {
      versionId,
      instanceId: opts.instanceId || '',
      worldName: opts.worldName || '',
      serverAddress: opts.serverAddress || '',
      demo: !!opts.demo,
      label: opts.label || '',
      accountId: opts.accountId || undefined,
      useResolution: opts.useResolution ?? false,
      presetOverrides: opts.presetOverrides || {},
    },
  });

  if (res.warning) toast('Запуск', res.warning, 'warn', 7000);
  if (!res.javaFound) {
    toast('Java не найдена', 'Укажите путь к Java в настройках — игра не запустится без неё.', 'err', 9000);
  }
  openLogWindow(res);
  return res;
}

/** Окно логов активного запуска. */
export function openLogWindow(res) {
  let unsub = null;
  const m = openModal({
    title: 'Лог запуска',
    sub: `<span class="mono small">${esc(res.command || '')}</span>`,
    wide: true,
    body: (() => {
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="row mb">
          <span class="badge installed" data-status>${ic('play', 12)} Запущено</span>
          <span class="mono small muted" data-ver></span>
          <span class="spacer"></span>
          <button class="btn sm" data-copy>Копировать команду</button>
          <button class="btn sm danger" data-stop>Остановить</button>
        </div>
        <div class="log-box" data-log></div>
        <div class="field mt"><label>Команда запуска</label>
          <textarea class="input" rows="2" readonly data-cmd></textarea></div>`;
      return wrap;
    })(),
    actions: [{ label: 'Закрыть', ghost: true, onClick: (close) => { unsub && unsub(); close(); } }],
  });

  const logEl = m.body.querySelector('[data-log]');
  const statusEl = m.body.querySelector('[data-status]');
  const cmdEl = m.body.querySelector('[data-cmd]');
  cmdEl.value = res.command || '';
  m.body.querySelector('[data-copy]').onclick = async () => {
    try { await navigator.clipboard.writeText(cmdEl.value); toast('Скопировано'); } catch {}
  };
  const stopBtn = m.body.querySelector('[data-stop]');
  stopBtn.onclick = async () => {
    try { await api('/api/launch/stop', { method: 'POST', body: { runId: res.runId } }); statusEl.innerHTML = `${ic('clock')} Останавливается…`; }
    catch (e) { toast('Ошибка', e.message, 'err'); }
  };

  let exited = false;
  let fileLines = 0; // строк уже прочитано из файла (чтобы не дублировать WS)
  const append = (line) => {
    const div = document.createElement('div');
    const l = String(line);
    div.textContent = l;
    if (/error|exception|failed|crash/i.test(l)) div.className = 'err-line';
    else if (/warn/i.test(l)) div.className = 'warn-line';
    logEl.appendChild(div);
    while (logEl.childNodes.length > 800) logEl.removeChild(logEl.firstChild);
    logEl.scrollTop = logEl.scrollHeight;
  };
  append('— Лог запуска —');

  unsub = onWs((msg) => {
    if (msg.topic !== 'run:' + res.runId) return;
    if (msg.e === 'log') {
      if (typeof msg.seq === 'number' && msg.seq < fileLines) return; // уже есть из файла
      append(msg.line);
    }
    else if (msg.e === 'lan') append(`[лаунчер] Обнаружен LAN-порт: ${msg.port}`);
    else if (msg.e === 'exit') {
      exited = true;
      statusEl.innerHTML = msg.code === 0 ? `${ic('check')} Игра завершена (0)` : `${ic('x')} Выход с кодом ${msg.code}`;
      statusEl.className = 'badge ' + (msg.code === 0 ? 'installed' : 'danger');
      stopBtn.disabled = true;
      append(`— Процесс завершён, код ${msg.code} —`);
      S.running = null;
    }
  });

  // подтягиваем уже накопленный лог (если игра стартовала мгновенно)
  api(`/api/runs/${res.runId}/log`).then((j) => {
    const text = j.text || '';
    const complete = text.split(/\r?\n/);
    complete.pop(); // '' если файл на \n, или незавершённая строка — её досшлёт WS
    if (complete.length) {
      for (const l of complete) append(l);
      fileLines = complete.length;
    }
    if (j.exitCode !== null && j.exitCode !== undefined && !exited) {
      exited = true;
      statusEl.innerHTML = j.exitCode === 0 ? `${ic('check')} Игра завершена (0)` : `${ic('x')} Выход с кодом ${j.exitCode}`;
      statusEl.className = 'badge ' + (j.exitCode === 0 ? 'installed' : 'danger');
      stopBtn.disabled = true;
    }
    if (j.lanPort) append(`[лаунчер] LAN-порт: ${j.lanPort}`);
  }).catch(() => {});

  // первый лог может прийти сразу — подключаемся с задержкой не нужно, WS уже открыт
  S.running = { runId: res.runId, label: res.command || '' };

  // если через 12 секунд ни строки и нет статуса — предупредим
  setTimeout(() => {
    if (!exited && logEl.childNodes.length <= 1) {
      append('[лаунчер] Игра запускается (вывод пока пуст)…');
    }
  }, 12000);
}

/** Быстрый выбор версии: установленные + свежие из manifest. */
export function quickVersionOptions() {
  return S.installed.map((v) => ({ id: v.id, label: v.id, type: v.type }));
}
