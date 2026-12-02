// Сетевой слой: запросы к серверу лаунчера + прямые внешние запросы с фолбэком на прокси.

/** JSON-запрос к API лаунчера. */
export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    if (typeof body === 'string' || body instanceof Blob || body instanceof ArrayBuffer) {
      init.body = body;
      if (typeof body === 'string') init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    } else {
      init.body = JSON.stringify(body);
      init.headers['Content-Type'] = 'application/json';
    }
  }
  const res = await fetch(path, init);
  let json = null;
  try { json = await res.json(); } catch {}
  if (!res.ok || (json && json.ok === false)) {
    const err = new Error((json && json.error) || `HTTP ${res.status}`);
    err.status = res.status;
    err.json = json;
    throw err;
  }
  return json;
}

/**
 * Внешний запрос: сначала напрямую из браузера (CORS), при сетевой ошибке —
 * через прокси лаунчера (работает при локальном запуске).
 * Возвращает адаптер { status, ok, headers, json(), text(), arrayBuffer(), bytes }.
 */
export async function nf(url, { method = 'GET', headers = {}, body, onProgress } = {}) {
  // 1) напрямую
  try {
    const res = await fetch(url, { method, headers, body, redirect: 'follow' });
    if (onProgress && res.body) {
      // стримим с прогрессом
      const total = Number(res.headers.get('content-length')) || 0;
      const reader = res.body.getReader();
      const chunks = [];
      let done = 0;
      for (;;) {
        const { value, done: d } = await reader.read();
        if (d) break;
        chunks.push(value);
        done += value.length;
        onProgress(done, total);
      }
      const buf = concat(chunks, done);
      return mkAdapter(res.status, res.headers, buf);
    }
    const buf = BufferPoly(await res.arrayBuffer());
    return mkAdapter(res.status, res.headers, buf);
  } catch (e) {
    // 2) прокси
    if (e && e.status) throw e; // HTTP-ошибка от сервера — не фолбэк
    try {
      return await proxyNf(url, { method, headers, body, onProgress });
    } catch (e2) {
      const err = new Error(`Сетевой сбой при запросе ${shortUrl(url)}: ${e2.message || e.message}`);
      err.cause = e;
      throw err;
    }
  }
}

async function proxyNf(url, { method, headers, body, onProgress }) {
  let bodyBase64;
  if (body !== undefined && body !== null) {
    const buf = body instanceof ArrayBuffer ? new Uint8Array(body)
      : ArrayBuffer.isView(body) ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
      : typeof body === 'string' ? new TextEncoder().encode(body)
      : null;
    if (buf) {
      if (onProgress) onProgress(buf.length, buf.length);
      bodyBase64 = b64(buf);
    }
  }
  const r = await api('/api/proxy', { method: 'POST', body: { url, method, headers, bodyBase64 } });
  const bytes = r.base64 ? fromB64(r.body) : new Uint8Array(0);
  if (onProgress) onProgress(bytes.length, bytes.length);
  return mkAdapter(r.status, r.headers, bytes);
}

function mkAdapter(status, headers, bytes) {
  const h = {};
  if (headers && headers.forEach) headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
  else if (headers) for (const k of Object.keys(headers)) h[k.toLowerCase()] = String(headers[k]);
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: h,
    bytes,
    get length() { return bytes.length; },
    json() { return JSON.parse(new TextDecoder().decode(bytes)); },
    text() { return new TextDecoder().decode(bytes); },
    arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
  };
}

function concat(chunks, total) {
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
function BufferPoly(ab) { return new Uint8Array(ab); }
function shortUrl(u) { try { return new URL(u).host + new URL(u).pathname.slice(0, 40); } catch { return u; } }

export function b64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}
export function fromB64(b) {
  const s = atob(b);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** SHA1 (необязательно, для верификации на клиенте). */
export async function sha1Hex(bytes) {
  try {
    const d = await crypto.subtle.digest('SHA-1', bytes);
    return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
  } catch { return ''; }
}

// ---------- Запись файлов на диск лаунчера ----------

export async function writeToFile(vpath, bytes, { sha1 = '', size = 0, skipIfExists = false, onProgress } = {}) {
  if (onProgress) onProgress(0, bytes.length);
  const headers = { 'x-vpath': vpath, 'Content-Type': 'application/octet-stream' };
  if (sha1) headers['x-sha1'] = sha1;
  if (size) headers['x-size'] = String(size);
  if (skipIfExists) headers['x-skip'] = '1';
  const res = await fetch('/api/fs/write', { method: 'POST', headers, body: bytes });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) throw new Error(json.error || `Запись файла не удалась (${res.status})`);
  if (onProgress) onProgress(bytes.length, bytes.length);
  return json;
}

export async function writeMany(files) {
  // files: [{ path, bytes, sha1 }]
  const payload = { files: files.map((f) => ({ path: f.path, sha1: f.sha1 || '', data: b64(f.bytes) })) };
  const res = await fetch('/api/fs/write-many', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) throw new Error(json.error || 'Пакетная запись не удалась');
  return json;
}

/**
 * Скачивание списка файлов плана [{url, path, sha1, size}] с прогрессом.
 * Мелкие файлы батчятся, крупные — по одному. При ошибке — повторы.
 */
export async function downloadPlan(files, { onProgress, signal, concurrency = 6 } = {}) {
  const totalBytes = files.reduce((a, f) => a + (f.size || 0), 0);
  let doneBytes = 0;
  let doneCount = 0;
  const failed = [];

  const SMALL = 300 * 1024;
  const small = files.filter((f) => (f.size || 0) <= SMALL && f.size > 0);
  const large = files.filter((f) => (f.size || 0) > SMALL || !f.size);

  const report = (extra = 0) => onProgress && onProgress({
    doneBytes: doneBytes + extra, totalBytes, doneCount: doneCount + (extra ? 1 : 0), total: files.length,
  });

  async function fetchOne(f) {
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new Error('Отменено');
      try {
        const sources = f.urls?.length ? f.urls : [f.url];
        const url = sources[attempt % sources.length];
        const r = await nf(url, { onProgress: (d) => { /* мелкие без пофайлового прогресса */ } });
        if (!r.ok) throw new Error(`HTTP ${r.status} для ${f.url}`);
        if (f.sha1) {
          const h = await sha1Hex(r.bytes);
          if (h && h !== f.sha1) throw new Error(`SHA1 не совпал: ${f.url}`);
        }
        return r.bytes;
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  // --- крупные файлы ---
  let li = 0;
  async function largeWorker() {
    while (li < large.length) {
      const f = large[li++];
      try {
        const bytes = await fetchOne(f);
        await writeToFile(f.path, bytes, { sha1: f.sha1, size: f.size || bytes.length, skipIfExists: true });
        doneBytes += f.size || bytes.length;
        doneCount++;
        report();
      } catch (e) {
        failed.push({ file: f, error: e.message });
        doneCount++;
        report();
      }
    }
  }

  // --- мелкие файлы: скачивание + батч-запись ---
  let si = 0;
  const batch = [];
  const flush = async () => {
    if (!batch.length) return;
    const group = batch.splice(0, batch.length);
    await writeMany(group);
    doneBytes += group.reduce((a, f) => a + f.bytes.length, 0);
    doneCount += group.length;
    report();
  };
  async function smallWorker() {
    while (si < small.length) {
      const f = small[si++];
      try {
        const bytes = await fetchOne(f);
        batch.push({ path: f.path, bytes, sha1: f.sha1 });
        if (batch.length >= 48 || batch.reduce((a, x) => a + x.bytes.length, 0) > 4 * 1024 * 1024) {
          await flush();
        }
      } catch (e) {
        failed.push({ file: f, error: e.message });
        doneCount++;
        report();
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(concurrency, Math.max(large.length, 1)); i++) workers.push(largeWorker());
  for (let i = 0; i < Math.min(concurrency, Math.max(small.length, 1)); i++) workers.push(smallWorker());
  await Promise.all(workers);
  await flush();

  if (failed.length) {
    const err = new Error(`Не скачано файлов: ${failed.length}. Первая ошибка: ${failed[0].error}`);
    err.failed = failed;
    throw err;
  }
  return { doneBytes, totalBytes, doneCount };
}

// ---------- WebSocket ----------
let ws = null;
let wsOpened = false;
const listeners = new Set();
let reconnectTimer = 0;
let helloSent = false;
let helloPayload = {};

export function wsSend(obj) {
  if (ws && ws.readyState === 1) { ws.send(JSON.stringify(obj)); return true; }
  return false;
}

export function onWs(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setHello(payload) {
  helloPayload = payload;
  helloSent = false;
  if (wsOpened) { wsSend({ t: 'hello', ...payload }); helloSent = true; }
}

export function connectWs() {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    wsOpened = true;
    if (!helloSent && helloPayload.launcherId) { wsSend({ t: 'hello', ...helloPayload }); helloSent = true; }
    emit({ t: '_open' });
  };
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    emit(msg);
  };
  ws.onclose = () => {
    wsOpened = false;
    emit({ t: '_close' });
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectWs, 2500);
  };
  ws.onerror = () => { try { ws.close(); } catch {} };
}

function emit(msg) { for (const fn of listeners) { try { fn(msg); } catch (e) { console.error(e); } } }
