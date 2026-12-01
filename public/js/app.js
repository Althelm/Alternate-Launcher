// Оболочка: навигация, топбар, WebSocket, запуск приложения.
import { connectWs, onWs, setHello, api } from './net.js';
import { S, loadCore, activeAccount, refreshFriends } from './state.js';
import { $, $$, esc, toast } from './ui.js';
import { loadManifest, bindNet } from './state.js';
import { nf } from './net.js';

import * as home from './views/home.js';
import * as versions from './views/versions.js';
import * as workshop from './views/workshop.js';
import * as friends from './views/friends.js';
import * as quickplay from './views/quickplay.js';
import * as instances from './views/instances.js';
import * as accounts from './views/accounts.js';
import * as settings from './views/settings.js';
import * as launchcfg from './views/launchcfg.js';

bindNet(nf);

const ROUTES = {
  home: { title: 'Главная', icon: homeIcon, render: home.render },
  versions: { title: 'Версии', icon: cubeIcon, render: versions.render },
  workshop: { title: 'Мастерская', icon: shopIcon, render: workshop.render },
  instances: { title: 'Сборки', icon: layersIcon, render: instances.render },
  quickplay: { title: 'Быстрая игра', icon: boltIcon, render: quickplay.render },
  friends: { title: 'Друзья', icon: peopleIcon, render: friends.render },
  '-sep': { sep: true },
  accounts: { title: 'Аккаунты', icon: userIcon, render: accounts.render },
  launchcfg: { title: 'Запуск', icon: slidersIcon, render: launchcfg.render },
  settings: { title: 'Настройки', icon: gearIcon, render: settings.render },
};

function currentRoute() {
  const h = (location.hash || '#/home').replace(/^#\/?/, '') || 'home';
  return ROUTES[h] ? h : 'home';
}

function renderNav() {
  const nav = $('#nav');
  nav.innerHTML = '';
  for (const [key, r] of Object.entries(ROUTES)) {
    if (r.sep) { const s = document.createElement('div'); s.className = 'nav-sep'; nav.appendChild(s); continue; }
    const el = document.createElement('div');
    el.className = 'nav-item' + (currentRoute() === key ? ' active' : '');
    el.dataset.route = key;
    el.innerHTML = r.icon() + `<span>${r.title}</span>`;
    el.onclick = () => { location.hash = '#/' + key; $('#sidebar').classList.remove('open'); };
    nav.appendChild(el);
  }
}

async function renderRoute() {
  const key = currentRoute();
  const r = ROUTES[key];
  $('#crumb').innerHTML = `<b>${r.title}</b>`;
  renderNav();
  const view = $('#view');
  view.innerHTML = '<div class="muted" style="padding:30px">Загрузка…</div>';
  try {
    await r.render(view);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="banner err">Ошибка: ${esc(e.message)}</div>`;
  }
}

export function rerender() { renderRoute(); }

function updateTopbar() {
  const acc = activeAccount();
  $('#top-account-name').textContent = acc ? acc.name : 'Гость';
  const av = $('#top-avatar');
  av.innerHTML = '';
  if (acc) {
    const img = document.createElement('img');
    img.src = `/api/skins/${encodeURIComponent(acc.uuid)}?t=${Date.now()}`;
    img.onerror = () => { img.remove(); av.style.background = 'linear-gradient(135deg,var(--accent),var(--accent-dim))'; };
    av.appendChild(img);
  }
  $('#friends-online-count').textContent = String(S.peers.length);
}

async function boot() {
  try {
    await loadCore();
  } catch (e) {
    document.getElementById('view').innerHTML = `<div class="banner err">Не удалось связаться с сервером лаунчера: ${esc(e.message)}</div>`;
    return;
  }

  const launcherId = localStorage.getItem('al_launcher_id') || (() => {
    const id = 'L' + Math.random().toString(36).slice(2, 12);
    localStorage.setItem('al_launcher_id', id);
    return id;
  })();

  const acc = activeAccount();
  setHello({ launcherId, name: acc ? acc.name : 'Игрок' });

  connectWs();
  onWs((msg) => {
    if (msg.t === 'peers') {
      S.peers = msg.peers || [];
      updateTopbar();
      document.dispatchEvent(new CustomEvent('al:peers'));
    } else if (msg.t === 'welcome') {
      S.peers = msg.peers || [];
      S.wsOpen = true;
      updateTopbar();
      $('#conn-status').className = 'conn-status ok';
      $('#conn-status span').textContent = 'в сети';
      document.dispatchEvent(new CustomEvent('al:peers'));
    } else if (msg.t === '_close') {
      S.wsOpen = false;
      $('#conn-status').className = 'conn-status bad';
      $('#conn-status span').textContent = 'нет связи';
    } else if (msg.t === '_open') {
      $('#conn-status').className = 'conn-status ok';
      $('#conn-status span').textContent = 'в сети';
    } else if (msg.t === 'error') {
      toast('Друзья', msg.text, 'err');
    } else if (msg.t === 'info') {
      toast('Друзья', msg.text, 'ok');
    }
    document.dispatchEvent(new CustomEvent('al:ws', { detail: msg }));
  });

  $('#top-account').onclick = () => { location.hash = '#/accounts'; };
  $('#top-friends').onclick = () => { location.hash = '#/friends'; };
  $('#btn-sidebar').onclick = () => $('#sidebar').classList.toggle('open');

  window.addEventListener('hashchange', renderRoute);
  await renderRoute();
  updateTopbar();

  // фоновая загрузка манифеста версий (для домашней страницы)
  loadManifest().catch(() => {});
}

// ---------- SVG-иконки ----------
function homeIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3 2 12h3v8h6v-6h2v6h6v-8h3z"/></svg>`; }
function cubeIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 3 7v10l9 5 9-5V7zm0 2.2 6.5 3.6L12 11.4 5.5 7.8zM5 9.5l6 3.3v6.4l-6-3.3zm8 9.7v-6.4l6-3.3v6.4z"/></svg>`; }
function shopIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 18c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm10 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zM7.2 14h9.9c.8 0 1.5-.5 1.8-1.2l2-6A1 1 0 0 0 20 5.6H5.2l-.4-1.5A1 1 0 0 0 3.8 3.4H1v2h2l3.6 7.6-1.4 2.4c-.4.7 0 1.6.8 1.6H19v-2H7.4z"/></svg>`; }
function layersIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="m12 2 10 6-10 6L2 8zm0 8.5 8-4.8L22 12l-10 6-8-6 2-2.3zM2 16l10 6 10-6-1.8-1.1L12 19.5 3.8 14.9z"/></svg>`; }
function boltIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 21h-1l1-7H7.5c-.6 0-1-.4-1-1s.4-1 1-1H10l1-7H9c-.6 0-1-.4-1-1s.4-1 1-1h4l-1 7h3.5c.6 0 1 .4 1 1s-.4 1-1 1H13l-1 7h1c.6 0 1 .4 1 1s-.4 1-1 1z"/></svg>`; }
function peopleIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 11c1.66 0 3-1.34 3-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 3-1.34 3-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5C15 14.17 10.33 13 8 13zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/></svg>`; }
function userIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 12c2.2 0 4-1.8 4-4s-1.8-4-4-4-4 1.8-4 4 1.8 4 4 4zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg>`; }
function slidersIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 17v2h6v-2zM3 5v2h10V5zm10 16v-2h8v-2h-8v-2h-2v6zM7 9v2H3v2h4v2h2V9zM21 13v-2H11v2zm-6-4h2V7h4V5h-4V3h-2z"/></svg>`; }
function gearIcon() { return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.4 13a7.8 7.8 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-1.7-1L15 3h-4l-.3 2.6c-.6.3-1.2.6-1.7 1l-2.4-1-2 3.4L6.6 11a7.8 7.8 0 0 0 0 2l-2 1.6 2 3.4 2.4-1c.5.4 1.1.7 1.7 1L11 21h4l.3-2.6c.6-.3 1.2-.6 1.7-1l2.4 1 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg>`; }

boot();
