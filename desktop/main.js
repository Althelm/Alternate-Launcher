import { app, BrowserWindow, dialog, session, shell } from 'electron';
import crypto from 'node:crypto';
import { chromiumFetch } from './chromium-fetch.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';

app.setName('Alternate Launcher');
const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
else {
  let window, splash;
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(async () => {
    splash = new BrowserWindow({ width: 500, height: 258, frame: false, resizable: false,
      center: true, show: false, backgroundColor: '#211813',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });
    await splash.loadFile(path.join(app.getAppPath(), 'desktop', 'splash.html'));
    splash.show();
    await new Promise(resolve => setTimeout(resolve, 150));
    // Keep storage compatible with the previous standalone build.
    globalThis.__BUNDLED__ = true;
    // Chromium учитывает системные настройки сети и прокси Windows.
    globalThis.__launcherFetch = chromiumFetch;
    process.env.AL_DESKTOP = '1';
    const token = crypto.randomBytes(32).toString('hex');
    process.env.AL_DESKTOP_TOKEN = token;
    const { serverReady } = await import('../server/index.js');
    const { url } = await serverReady;
    await session.defaultSession.cookies.set({ url, name: 'al_session', value: token, httpOnly: true, sameSite: 'strict' });
    window = new BrowserWindow({
      width: 1420, height: 920, minWidth: 840, minHeight: 600,
      backgroundColor: '#1b1411', title: 'Alternate Launcher', autoHideMenuBar: true,
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
    });
    const localOrigin = new URL(url).origin;
    function external(target) {
      try {
        const parsed = new URL(target);
        if (parsed.protocol === 'https:') shell.openExternal(parsed.href).catch(() => {});
      } catch { /* invalid link */ }
    }
    window.webContents.setWindowOpenHandler(({ url: target }) => {
      // Local exports must run inside the authenticated session, not in a browser.
      if (target.startsWith(localOrigin + '/api/instances/') && target.endsWith('/export')) {
        window.webContents.downloadURL(target);
      } else external(target);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event, target) => {
      if (new URL(target).origin !== localOrigin) { event.preventDefault(); external(target); }
    });
    window.once('ready-to-show', () => { window.show(); if (splash && !splash.isDestroyed()) splash.close(); });
    await window.loadURL(url);
    if (process.env.AL_DESKTOP_SMOKE_FILE) {
      const response = await window.webContents.executeJavaScript("fetch('/api/health').then(r => r.json())");
      if (!response.ok) throw new Error('Health check failed');
      const uiReady = await window.webContents.executeJavaScript(`new Promise(resolve => {
        let attempts = 0;
        const check = () => {
          if (document.querySelector('#nav .nav-item')) return resolve(true);
          if (++attempts > 150) return resolve(false);
          setTimeout(check, 100);
        };
        check();
      })`);
      if (!uiReady) throw new Error('UI did not initialize');
      const websocket = await window.webContents.executeJavaScript(`new Promise(resolve => {
        const ws = new WebSocket('ws://' + location.host + '/ws');
        const timer = setTimeout(() => { ws.close(); resolve(false); }, 5000);
        ws.onopen = () => { clearTimeout(timer); ws.close(); resolve(true); };
        ws.onerror = () => { clearTimeout(timer); resolve(false); };
      })`);
      if (!websocket) throw new Error('WebSocket did not connect');
      // Validate Chromium transport and manually controlled redirects in the packaged app.
      const testServer = http.createServer((req, res) => {
        if (req.url === '/redirect') res.writeHead(302, { location: '/file' }).end();
        else res.end('network ok');
      });
      await new Promise(resolve => testServer.listen(0, '127.0.0.1', resolve));
      try {
        const base = `http://127.0.0.1:${testServer.address().port}`;
        const redirect = await chromiumFetch(base + '/redirect');
        if (redirect.status !== 302 || !redirect.headers.get('location')) throw new Error('Redirect handling failed');
        const data = await chromiumFetch(base + '/file');
        if (await data.text() !== 'network ok') throw new Error('Chromium transport failed');
      } finally { testServer.close(); }
      if (process.env.AL_DESKTOP_SMOKE_JAVA) {
        const result = await window.webContents.executeJavaScript(`fetch('/api/java/install', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ major: 25, component: 'java-runtime-epsilon' })
        }).then(r => r.json())`);
        if (!result.ok || result.major !== 25 || result.source !== 'Mojang') throw new Error('Java smoke test failed: ' + JSON.stringify(result));
      }
      await fs.writeFile(path.resolve(process.env.AL_DESKTOP_SMOKE_FILE), JSON.stringify(response));
      app.quit();
    }
  }).catch(async (err) => {
    console.error(err);
    if (splash && !splash.isDestroyed()) splash.close();
    if (process.env.AL_DESKTOP_SMOKE_FILE) {
      await fs.writeFile(process.env.AL_DESKTOP_SMOKE_FILE + '.error', String(err?.stack || err)).catch(() => {});
    } else dialog.showErrorBox('Не удалось запустить Alternate Launcher', String(err?.stack || err));
    app.exit(1);
  });
  app.on('window-all-closed', () => app.quit());
}
