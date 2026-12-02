import { api } from '../net.js';
import { esc, fmtBytes, toast } from '../ui.js';
import { ic } from '../icons.js';

export function render(root) {
  root.innerHTML = `
    <div class="view-head"><div><h1>Проверка файлов</h1><p>Посмотрите результаты антивирусов перед установкой мода или сборки.</p></div></div>
    <div class="scan-layout"><section class="panel scan-panel"><span class="scan-icon">${ic('shield', 26)}</span><h2>Проверить файл</h2>
      <p class="muted">Проверка выполняется сервисом VirusTotal. Укажите свой API-ключ и выберите файл размером до 32 МБ.</p>
      <div class="field"><label for="scan-key">API-ключ VirusTotal</label><input class="input" id="scan-key" type="password" autocomplete="off" placeholder="Ваш ключ API"></div>
      <div class="field"><label for="scan-file">Файл для проверки</label><div class="file-picker"><input class="file-picker-input" id="scan-file" type="file"><label class="file-picker-button" for="scan-file">Выбрать файл</label><span id="scan-file-name">Файл не выбран</span></div></div>
      <div class="scan-note">${ic('info', 18)} <div><b>Важно о конфиденциальности</b><br>При поиске VirusTotal получает хэш; при отправке — содержимое файла. Сервис может сделать эти данные доступными другим исследователям. Не отправляйте личные и конфиденциальные файлы.</div></div>
      <label class="scan-consent"><input id="scan-consent" type="checkbox"> Я понимаю, что данные отправляются стороннему сервису.</label>
      <div class="row scan-buttons"><button class="btn primary" id="scan-lookup">${ic('search')} Найти по хэшу</button><button class="btn" id="scan-upload">${ic('upload')} Отправить файл</button></div>
      <p class="hint">Сначала можно поискать уже известный результат, не отправляя содержимое файла. Ключ хранится только в этом окне и не сохраняется.</p>
    </section><section class="panel"><span class="eyebrow">РЕЗУЛЬТАТ</span><h2>Отчёт проверки</h2><div id="scan-result" class="scan-result-empty">${ic('file', 30)}<p>Выберите файл и запустите проверку. Результат появится здесь.</p></div></section></div>`;
  let analysisId = '';
  const result = root.querySelector('#scan-result');
  root.querySelector('#scan-file').addEventListener('change', e => { root.querySelector('#scan-file-name').textContent = e.target.files[0]?.name || 'Файл не выбран'; });
  const key = () => root.querySelector('#scan-key').value.trim();
  const file = () => root.querySelector('#scan-file').files[0];
  function validate() {
    const f = file();
    if (!key()) throw new Error('Введите API-ключ VirusTotal');
    if (!f) throw new Error('Выберите файл');
    if (!f.size || f.size > 32 * 1024 * 1024) throw new Error('Размер файла должен быть от 1 байта до 32 МБ');
    if (!root.querySelector('#scan-consent').checked) throw new Error('Подтвердите передачу данных стороннему сервису');
    return f;
  }
  function show(data, name) {
    const s = data.stats || {};
    result.className = 'scan-result';
    result.innerHTML = `<div class="scan-file-name">${ic('file', 20)} <b>${esc(name)}</b></div>
      <p>${data.status === 'completed' ? 'Анализ завершён' : 'Файл отправлен. Проверка ещё выполняется.'}</p>
      ${data.status === 'completed' ? `<div class="scan-stats"><div><b>${Number(s.malicious || 0)}</b><span>вредоносный</span></div><div><b>${Number(s.suspicious || 0)}</b><span>подозрительный</span></div><div><b>${Number(s.harmless || 0) + Number(s.undetected || 0)}</b><span>не обнаружили угроз</span></div></div>${data.date ? `<p class="hint">Последний анализ: ${esc(new Date(data.date * 1000).toLocaleString('ru-RU'))}</p>` : ''}` : '<button class="btn" id="scan-refresh">Обновить результат</button>'}
      <p class="hint">Отсутствие обнаружений не гарантирует безопасность. Сверяйте источник файла и дату анализа.</p>`;
    result.querySelector('#scan-refresh')?.addEventListener('click', async e => {
      e.currentTarget.disabled = true;
      try { show(await api('/api/scan/status', { method:'POST', body:{ id:analysisId, key:key() } }), name); }
      catch (err) { toast('Не удалось обновить', err.message, 'err', 8000); e.currentTarget.disabled = false; }
    });
  }
  root.querySelector('#scan-lookup').onclick = async e => {
    const b = e.currentTarget;
    try {
      const f = validate(); b.disabled = true; result.className = 'scan-result'; result.textContent = 'Вычисляем SHA-256 и ищем отчёт…';
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map(x => x.toString(16).padStart(2,'0')).join('');
      const data = await api('/api/scan/hash', { method:'POST', body:{ hash, key:key() } }); show(data, f.name);
    } catch (err) { result.textContent = err.message; toast('Проверка не выполнена', err.message, 'warn', 8000); }
    finally { b.disabled = false; }
  };
  root.querySelector('#scan-upload').onclick = async e => {
    const b = e.currentTarget;
    try {
      const f = validate(); b.disabled = true; result.className = 'scan-result'; result.textContent = `Отправляем ${f.name} (${fmtBytes(f.size)})…`;
      const response = await fetch('/api/scan/upload', { method:'POST', headers:{ 'Content-Type':'application/octet-stream', 'x-api-key':key(), 'x-scan-consent':'yes' }, body:f });
      const data = await response.json(); if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
      analysisId = data.id; show(data, f.name);
    } catch (err) { result.textContent = err.message; toast('Отправка не выполнена', err.message, 'err', 8000); }
    finally { b.disabled = false; }
  };
}
