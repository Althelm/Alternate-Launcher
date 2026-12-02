// Явная проверка VirusTotal: ключ только в памяти запроса, файлы не сохраняются.
import crypto from 'node:crypto';
const BASE = 'https://www.virustotal.com/api/v3';
export const SCAN_LIMIT = 32 * 1024 * 1024;
function apiKey(value) {
  const key = String(value || '').trim();
  if (!/^[A-Za-z0-9]{16,128}$/.test(key)) { const e = new Error('Укажите действительный API-ключ VirusTotal'); e.status = 400; throw e; }
  return key;
}
async function request(url, key, options = {}, fetchImpl = globalThis.__launcherFetch || fetch) {
  if (!url.startsWith(BASE + '/')) throw new Error('Недопустимый адрес проверки');
  const response = await fetchImpl(url, { ...options, headers: { ...options.headers, 'x-apikey': apiKey(key), accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(120000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const e = new Error(response.status === 404 ? 'Этот файл пока неизвестен VirusTotal' : response.status === 429 ? 'Лимит запросов VirusTotal исчерпан. Попробуйте позже.' : response.status === 401 || response.status === 403 ? 'VirusTotal отклонил ключ или доступ' : `VirusTotal: HTTP ${response.status}`);
    e.status = response.status; throw e;
  }
  return data;
}
export async function lookupHash(hash, key, fetchImpl) {
  hash = String(hash || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) { const e = new Error('Некорректный SHA-256'); e.status = 400; throw e; }
  const data = await request(`${BASE}/files/${hash}`, key, {}, fetchImpl);
  return { id: hash, status: 'completed', stats: data.data?.attributes?.last_analysis_stats || {}, date: data.data?.attributes?.last_analysis_date || null };
}
export async function uploadScan(buffer, key, fetchImpl) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > SCAN_LIMIT) { const e = new Error('Файл должен быть размером от 1 байта до 32 МБ'); e.status = 400; throw e; }
  const boundary = 'al-' + crypto.randomBytes(18).toString('hex');
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="sample.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`), buffer, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const data = await request(`${BASE}/files`, key, { method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, body }, fetchImpl);
  const id = String(data.data?.id || '');
  if (!/^[A-Za-z0-9_=-]{1,512}$/.test(id)) throw new Error('VirusTotal не вернул идентификатор анализа');
  return { id, status: 'queued' };
}
export async function scanStatus(id, key, fetchImpl) {
  id = String(id || '');
  if (!/^[A-Za-z0-9_=-]{1,512}$/.test(id)) { const e = new Error('Некорректный идентификатор анализа'); e.status = 400; throw e; }
  const data = await request(`${BASE}/analyses/${encodeURIComponent(id)}`, key, {}, fetchImpl);
  return { id, status: data.data?.attributes?.status || 'queued', stats: data.data?.attributes?.stats || {} };
}
