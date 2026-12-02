import { app, BrowserWindow, dialog, session, shell } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

app.setName('Alternate Launcher');
const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
else {
  let window;
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.whenReady().then(async () => {
    // Keep storage compatible with the previous standalone build.
    globalThis.__BUNDLED__ = true;
    process.env.AL_DESKTOP = '1';
    const token = crypto.randomBytes(32).toString('hex');
    process.env.AL_DESKTOP_TOKEN = token;
    const { serverReady } = await import('../server/index.js');
    const { url } = await serverReady;
    await session.defaultSession.cookies.set({ url, name: 'al_session', value: token, httpOnly: true, sameSite: 'strict' });
    window = new BrowserWindow({
      width: 1420, height: 920, minWidth: 840, minHeight: 600,
      backgroundColor: '#081321', title: 'Alternate Launcher', autoHideMenuBar: true,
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
    window.once('ready-to-show', () => window.show());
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
      await fs.writeFile(path.resolve(process.env.AL_DESKTOP_SMOKE_FILE), JSON.stringify(response));
      app.quit();
    }
  }).catch((err) => {
    console.error(err);
    dialog.showErrorBox('Не удалось запустить Alternate Launcher', String(err?.stack || err));
    app.exit(1);
  });
  app.on('window-all-closed', () => app.quit());
}
