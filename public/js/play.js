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
        break;
      }
      progress.update({ sub: `Скачивание: ${plan.files.length} файлов, ${fmtBytes(plan.totalBytes)}` });
      await downloadPlan(plan.files, {
        signal: progress.signal,
        onProgress: (p) => progress.update({ ...p, sub: `Скачивание ${versionId}…` }),
      });
    }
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

/**
 * Автоустановка нужной Java (Eclipse Adoptium Temurin).
 * Браузер запрашивает каталог Adoptium и скачивает архив, сервер распаковывает
 * его в DATA/java — после чего findJava(major) подхватывает сборку автоматически.
 */
export async function ensureJava(major) {
  major = Number(major);
  if (!major) return null;
  const info = await api('/api/java');
  if ((info.installed || []).some((j) => j.major === major)) return major;
  if (info.java && info.java.major === major) return major;

  const progress = progressOverlay(`Установка Java ${major}`);
  try {
    progress.update({ sub: 'Запрос каталога Adoptium Temurin…' });
    const platform = S.info?.platform || (navigator.userAgent.includes('Windows') ? 'win32' : 'linux');
    const osName = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : 'linux';
    const arm = S.info?.arch === 'arm64' || /aarch64|arm/i.test(navigator.userAgent);
    const archName = arm ? 'aarch64' : 'x64';
    const listUrl = `https://api.adoptium.net/v3/assets/latest/${major}/hotspot` +
      `?architecture=${archName}&image_type=jre&os=${osName}&vendor=eclipse`;
    const lr = await nf(listUrl);
    if (!lr.ok) throw new Error(`Adoptium API: HTTP ${lr.status}`);
    const arr = await lr.json();
    if (!Array.isArray(arr) || !arr.length) throw new Error(`Сборка Java ${major} для этой системы не найдена`);
    const pkg = arr[0].binary.package;
    if (progress.signal.aborted) throw new Error('Отменено');

    progress.update({ sub: `Скачивание ${pkg.name}…`, doneBytes: 0, totalBytes: pkg.size || 0 });
    const dl = await nf(pkg.link, {
      onProgress: (d, t) => progress.update({
        sub: `Скачивание ${pkg.name}…`, doneBytes: d, totalBytes: t || pkg.size || 0,
      }),
    });
    if (!dl.ok) throw new Error(`Скачивание Java: HTTP ${dl.status}`);
    const bytes = dl.bytes;
    if (progress.signal.aborted) throw new Error('Отменено');

    progress.update({ sub: 'Передача архива лаунчеру…', doneBytes: 0, totalBytes: bytes.length });
    const file = `jre-${major}-${Date.now()}${pkg.name.endsWith('.zip') ? '.zip' : '.tar.gz'}`;
    const CH = 4 * 1024 * 1024;
    for (let i = 0; i < bytes.length; i += CH) {
      if (progress.signal.aborted) throw new Error('Отменено');
      const part = bytes.subarray(i, i + CH);
      await api('/api/java/upload', {
        method: 'POST',
        body: new Blob([part]),
        headers: { 'Content-Type': 'application/octet-stream', 'x-file': file, 'x-first': i === 0 ? '1' : '0' },
      });
      progress.update({
        sub: `Передача архива ${Math.min(i + CH, bytes.length) >> 20} / ${bytes.length >> 20} МБ…`,
        doneBytes: Math.min(i + CH, bytes.length), totalBytes: bytes.length,
      });
    }

    progress.update({ sub: 'Распаковка и проверка Java…' });
    const ex = await api('/api/java/extract', { method: 'POST', body: { file, major } });
    toast('Java установлена', `Java ${major} → ${ex.path}`);
    if (S.info) S.info.java = { path: ex.path, major: ex.major };
    progress.close();
    return major;
  } catch (e) {
    if (e.message === 'Отменено') { progress.close(); throw e; }
    progress.fail(e.message);
    setTimeout(() => progress.close(), 6000);
    throw e;
  }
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

  // Автоустановка нужной Java под версию игры (Adoptium Temurin).
  if (!opts.skipJava) {
    const need = await api(`/api/java/required?versionId=${encodeURIComponent(versionId)}`).catch(() => null);
    if (need && need.major) {
      try {
        await ensureJava(need.major);
      } catch (e) {
        if (e.message === 'Отменено') throw e;
        toast('Java', `Не удалось автоматически установить Java ${need.major}: ${e.message}`, 'warn', 8000);
      }
    }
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
