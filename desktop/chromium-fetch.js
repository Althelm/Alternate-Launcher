// net.request использует системный прокси; ручной redirect нужен для проверки каждого URL.
import { net } from 'electron';
import { Readable } from 'node:stream';

export function chromiumFetch(url, { signal, method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason || new Error('Отменено'));
    const req = net.request({ url, method, redirect: 'manual', credentials: 'omit' });
    for (const [name, value] of Object.entries(headers)) req.setHeader(name, value);
    let settled = false;
    const abort = () => { req.abort(); if (!settled) { settled = true; reject(signal.reason || new Error('Отменено')); } };
    signal?.addEventListener('abort', abort, { once: true });
    req.once('redirect', (status, method, location) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      resolve(new Response(null, { status, headers: { location } }));
    });
    req.once('response', res => {
      if (settled) return;
      settled = true;
      res.once('end', () => signal?.removeEventListener('abort', abort));
      res.once('close', () => signal?.removeEventListener('abort', abort));
      const headers = new Headers();
      for (const [key, value] of Object.entries(res.headers)) for (const part of Array.isArray(value) ? value : [value]) if (part != null) headers.append(key, String(part));
      resolve(new Response(Readable.toWeb(res), { status: res.statusCode, headers }));
    });
    req.once('error', error => {
      signal?.removeEventListener('abort', abort);
      if (!settled) { settled = true; reject(error); }
    });
    if (body) req.write(body);
    req.end();
  });
}
