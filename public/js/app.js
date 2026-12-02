// Оболочка: навигация, топбар, WebSocket, запуск приложения.
import { connectWs, onWs, setHello, api } from './net.js';
import { S, loadCore, activeAccount, refreshFriends } from './state.js';
import { $, $$, esc, toast } from './ui.js';
import { loadManifest, bindNet } from './state.js';
import { nf } from './net.js';
import { ic } from './icons.js';

import * as home from './views/home.js';
import * as versions from './views/versions.js';
import * as workshop from './views/workshop.js';
import * as friends from './views/friends.js';
import * as quickplay from './views/quickplay.js';
import * as instances from './views/instances.js';
import * as accounts from './views/accounts.js';
import * as settings from './views/settings.js';
import * as scan from './views/scan.js';
import * as launchcfg from './views/launchcfg.js';

bindNet(nf);

const ROUTES = {
  home: { title: 'Главная', icon: () => ic('home', 19), render: home.render },
  versions: { title: 'Версии', icon: () => ic('box', 19), render: versions.render },
  workshop: { title: 'Мастерская', icon: () => ic('store', 19), render: workshop.render },
  instances: { title: 'Сборки', icon: () => ic('package', 19), render: instances.render },
  quickplay: { title: 'Быстрая игра', icon: () => ic('zap', 19), render: quickplay.render },
  friends: { title: 'Друзья', icon: () => ic('users', 19), render: friends.render },
  '-sep': { sep: true },
  accounts: { title: 'Аккаунты', icon: () => ic('user', 19), render: accounts.render },
  launchcfg: { title: 'Запуск', icon: () => ic('sliders', 19), render: launchcfg.render },
  scan: { title: 'Проверка файлов', icon: () => ic('shield', 19), render: scan.render },
  settings: { title: 'Настройки', icon: () => ic('settings', 19), render: settings.render },
};

function currentRoute() {
  const h = (location.hash || '#/home').replace(/^#\/?/, '') || 'home';
  return ROUTES[h] ? h : 'home';
}

function renderNav() {
  const nav = $('#nav');
  nav.innerHTML = '';
  for (const [key, r] of Object.entries(ROUTES)) {
    if (r.sep) { const s = document.createElement('div'); s.className = 'nav-label'; s.textContent = 'ЛАУНЧЕР'; nav.appendChild(s); continue; }
    if (key === 'home') { const s = document.createElement('div'); s.className = 'nav-label'; s.textContent = 'ИГРА'; nav.appendChild(s); }
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'nav-item' + (currentRoute() === key ? ' active' : '');
    el.dataset.route = key;
    if (currentRoute() === key) el.setAttribute('aria-current', 'page');
    el.innerHTML = r.icon() + `<span>${r.title}</span>`;
    el.onclick = () => { location.hash = '#/' + key; $('#sidebar').classList.remove('open'); $('#btn-sidebar').setAttribute('aria-expanded', 'false'); };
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
  $('#top-account-name').textContent = acc ? (acc.label || acc.name) : 'Гость';
  const av = $('#top-avatar');
  av.innerHTML = '';
  if (acc?.skin?.file) {
    const face = document.createElement('span');
    face.className = 'skin-face';
    face.style.setProperty('--skin', `url("/api/skins/${encodeURIComponent(acc.uuid)}?t=${acc.skin.updatedAt || 0}")`);
    face.style.setProperty('--skin-vertical', acc.skin.height === 32 ? '400%' : '800%');
    face.style.setProperty('--skin-y', acc.skin.height === 32 ? '33.333%' : '14.286%');
    face.appendChild(document.createElement('span'));
    av.appendChild(face);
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
  const sidebar = $('#sidebar'), menuButton = $('#btn-sidebar');
  const closeMenu = () => { sidebar.classList.remove('open'); menuButton.setAttribute('aria-expanded', 'false'); };
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.onclick = () => { const open = sidebar.classList.toggle('open'); menuButton.setAttribute('aria-expanded', String(open)); };
  document.addEventListener('pointerdown', (e) => { if (sidebar.classList.contains('open') && !sidebar.contains(e.target) && !menuButton.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  window.addEventListener('hashchange', renderRoute);
  await renderRoute();
  updateTopbar();

  // фоновая загрузка манифеста версий (для домашней страницы)
  loadManifest().catch(() => {});
}


boot();
