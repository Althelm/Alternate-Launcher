// Аккаунты: оффлайн, официальный вход Microsoft (device code), скины, переключение.
import { api, nf } from '../net.js';
import { S, refreshAccounts } from '../state.js';
import { esc, toast, openModal, confirmDialog } from '../ui.js';
import { ic } from '../icons.js';

export async function render(root) {
  await refreshAccounts();
  root.innerHTML = `
    <div class="view-head">
      <div><h1>Аккаунты</h1><p>Управляйте профилями, выбирайте активный аккаунт и меняйте скины.</p></div>
      <div class="actions">
        <button class="btn" id="a-offline">+ Оффлайн</button>
        <button class="btn primary" id="a-ms">${ic('shield')} Войти через Microsoft</button>
      </div>
    </div>
    <div class="grid cols-2" id="a-list"></div>`;

  draw(root);
  root.querySelector('#a-offline').onclick = () => openOffline(root);
  root.querySelector('#a-ms').onclick = () => openMicrosoft(root);
}

function draw(root) {
  const list = root.querySelector('#a-list');
  if (!S.accounts.length) {
    list.innerHTML = `<div class="empty" style="grid-column:1/-1"><div class="e-ico">${ic('user', 36)}</div>
      <b>Аккаунтов нет</b>Добавьте оффлайн-ник или войдите официально через Microsoft.</div>`;
    return;
  }
  list.innerHTML = S.accounts.map((a) => {
    const active = a.id === S.activeId;
    return `
    <div class="card" data-id="${esc(a.id)}">
      <div class="row">
        <div class="account-portrait account-full">${a.skin?.file ? `<canvas class="skin-figure" width="16" height="32" data-src="/api/skins/${encodeURIComponent(a.uuid)}?t=${a.skin.updatedAt || 0}" data-model="${esc(a.skin.model || 'classic')}" data-height="${a.skin.height === 32 ? 32 : 64}" aria-label="Выбранный скин"></canvas>` : ic('user', 30)}</div>
        <div style="flex:1;min-width:0">
          <div class="row"><h4 style="margin:0">${esc(a.label || a.name)}</h4>
            ${active ? '<span class="badge installed">активный</span>' : ''}
            <span class="badge ${a.type === 'microsoft' ? 'release' : 'old'}">${a.type === 'microsoft' ? 'официальный' : 'оффлайн'}</span>
          </div>
          <div class="sub" style="margin-top:6px">${esc(a.name)} · ${a.skin?.file ? 'свой скин' : 'стандартный скин'}</div>
          ${a.type === 'microsoft' && a.tokenExpired ? '<div class="sub danger-txt">Требуется обновить вход</div>' : ''}
        </div>
      </div>
      <div class="card-actions">
        ${!active ? '<button class="btn sm primary" data-act="use">Выбрать</button>' : ''}
        <button class="btn sm" data-act="skin">${ic('image')} Скин</button>
        <button class="btn sm" data-act="edit">${ic('pencil')} Изменить</button>
        ${a.type === 'microsoft' ? `<button class="btn sm" data-act="refresh">${ic('refresh')} Токен</button>` : ''}
        <button class="btn sm danger" data-act="del">Удалить</button>
      </div>
    </div>`;
  }).join('');

  drawSkinFigures(list);
  list.querySelectorAll('.card').forEach((card) => {
    const id = card.dataset.id;
    const acc = S.accounts.find((x) => x.id === id);
    card.querySelector('[data-act="use"]')?.addEventListener('click', async () => {
      await api('/api/accounts/active', { method: 'POST', body: { id } });
      await refreshAccounts();
      toast('Аккаунт выбран', acc.name);
      draw(root);
      updateTop();
    });
    card.querySelector('[data-act="skin"]')?.addEventListener('click', () => openSkinPicker(acc, root));
    card.querySelector('[data-act="edit"]')?.addEventListener('click', () => openEditAccount(acc, root));
    card.querySelector('[data-act="refresh"]')?.addEventListener('click', async (e) => {
      const btn = e.target; btn.disabled = true; btn.textContent = '…';
      try {
        await api('/api/accounts/refresh', { method: 'POST', body: { id } });
        await refreshAccounts();
        toast('Токен обновлён', acc.name);
        draw(root);
      } catch (err) {
        toast('Не удалось обновить', err.message, 'err', 8000);
        btn.disabled = false; btn.innerHTML = `${ic('refresh')} Токен`;
      }
    });
    card.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
      const ok = await confirmDialog('Удалить аккаунт?', `${acc.name} будет удалён из лаунчера (игра не затрагивается).`, { danger: true });
      if (!ok) return;
      await api('/api/accounts/delete', { method: 'POST', body: { id } });
      await refreshAccounts();
      draw(root);
      updateTop();
      toast('Удалён', acc.name);
    });
  });
}

async function updateTop() {
  const { activeAccount } = await import('../state.js');
  const acc = activeAccount();
  const el = document.getElementById('top-account-name');
  if (el) el.textContent = acc ? (acc.label || acc.name) : 'Гость';
  const av = document.getElementById('top-avatar');
  if (av) {
    av.innerHTML = acc?.skin?.file ? skinFace(`/api/skins/${encodeURIComponent(acc.uuid)}?t=${acc.skin.updatedAt || 0}`, acc.skin.height) : '';
  }
}

function skinFace(url, height = 64) {
  const vertical = height === 32 ? '400%' : '800%';
  const y = height === 32 ? '33.333%' : '14.286%';
  return `<span class="skin-face" aria-hidden="true" style="--skin:url('${esc(url)}');--skin-vertical:${vertical};--skin-y:${y}"><span></span></span>`;
}

// Отрисовываем переднюю сторону скина, а не растягиваем PNG-атлас целиком.
function drawSkinFigures(root) {
  root.querySelectorAll('.skin-figure').forEach(canvas => {
    const image = new Image();
    image.onload = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, 16, 32); ctx.imageSmoothingEnabled = false;
      const part = (sx, sy, sw, sh, dx, dy, dw = sw) => ctx.drawImage(image, sx, sy, sw, sh, dx, dy, dw, sh);
      const slim = canvas.dataset.model === 'slim';
      const aw = slim ? 3 : 4;
      part(8, 8, 8, 8, 4, 0); part(20, 20, 8, 12, 4, 8);
      part(44, 20, aw, 12, 4 - aw, 8); part(4, 20, 4, 12, 4, 20);
      if (canvas.dataset.height === '32') {
        part(44, 20, aw, 12, 12, 8); part(4, 20, 4, 12, 8, 20);
      } else {
        part(36, 52, aw, 12, 12, 8); part(20, 52, 4, 12, 8, 20);
        part(20, 36, 8, 12, 4, 8); part(44, 36, aw, 12, 4 - aw, 8);
        part(52, 52, aw, 12, 12, 8); part(4, 36, 4, 12, 4, 20); part(4, 52, 4, 12, 8, 20);
      }
      part(40, 8, 8, 8, 4, 0);
    };
    image.src = canvas.dataset.src;
  });
}

function openEditAccount(acc, root) {
  const offline = acc.type === 'offline';
  const m = openModal({
    title: 'Изменить профиль',
    sub: offline ? 'При смене ника изменится игровой UUID. Миры и настройки могут воспринимать его как нового игрока.' : 'Игровой ник Microsoft меняется только в профиле Minecraft. Здесь можно изменить название в лаунчере.',
    body: `${offline ? `<div class="field"><label for="edit-name">Игровой ник</label><input class="input" id="edit-name" maxlength="16" value="${esc(acc.name)}"></div>` : ''}
      <div class="field"><label for="edit-label">Название в лаунчере</label><input class="input" id="edit-label" maxlength="32" value="${esc(acc.label || '')}" placeholder="Необязательно"></div>`,
    actions: [{ label: 'Отмена', ghost: true }, { label: 'Сохранить', primary: true, onClick: async close => {
      await api('/api/accounts/update', { method: 'POST', body: { id: acc.id, name: offline ? m.body.querySelector('#edit-name').value.trim() : acc.name, label: m.body.querySelector('#edit-label').value.trim() } });
      await refreshAccounts(); close(); draw(root); updateTop(); toast('Профиль обновлён');
    } }],
  });
}

async function openSkinPicker(acc, root) {
  let skins;
  try { skins = (await api('/api/skins/recent')).skins; }
  catch (e) { toast('Не удалось загрузить скины', e.message, 'err'); return; }
  const m = openModal({
    title: 'Скины',
    sub: 'Выберите недавно загруженный скин или добавьте PNG размером 64×64 или 64×32.',
    body: `<label class="btn primary skin-upload">${ic('upload')} Загрузить скин<input type="file" accept="image/png,.png" id="skin-file" hidden></label>
      <h3 class="recent-heading">Недавно загруженные</h3>
      ${skins.length ? `<div class="skin-history">${skins.map(s => `<button class="skin-choice" data-skin="${esc(s.id)}" title="Применить скин" aria-label="Применить скин, загруженный ${esc(new Date(s.uploadedAt).toLocaleString('ru-RU'))}"><canvas class="skin-figure" width="16" height="32" data-src="/api/skins/recent/${esc(s.id)}" data-model="${esc(s.model)}" data-height="${s.height === 32 ? 32 : 64}" aria-hidden="true"></canvas><span>${esc(s.model === 'slim' ? 'Тонкие руки' : s.model === 'classic' ? 'Обычные руки' : 'Авто')}</span></button>`).join('')}</div>` : '<p class="hint">Здесь появятся ваши последние загруженные скины.</p>'}`,
    actions: [{ label: 'Закрыть', ghost: true }],
  });
  drawSkinFigures(m.body);
  m.body.querySelector('#skin-file').onchange = (event) => { const file = event.target.files[0]; m.close(); uploadSkin(acc, file, root); };
  m.body.querySelectorAll('[data-skin]').forEach(button => button.onclick = async () => {
    button.disabled = true;
    try {
      const r = await api('/api/skins/apply', { method: 'POST', body: { accountId: acc.id, id: button.dataset.skin } });
      await refreshAccounts(); m.close(); draw(root); updateTop();
      if (acc.type === 'microsoft' && !r.mojang) toast('Скин сохранён локально', r.mojangError || 'Не удалось обновить скин на серверах Mojang', 'warn', 8000);
      else toast('Скин выбран', acc.type === 'offline' ? 'Сохранён локально' : 'Обновлён на серверах Mojang');
    } catch (e) { toast('Не удалось применить скин', e.message, 'err'); button.disabled = false; }
  });
}

function openOffline(root) {
  const m = openModal({
    title: 'Оффлайн-аккаунт',
    sub: 'Ник используется для входа в одиночную игру и на серверы без проверки лицензии.',
    body: `<div class="field"><label>Никнейм</label>
      <input class="input" id="of-name" placeholder="Steve" maxlength="16"></div>`,
    actions: [
      { label: 'Отмена', ghost: true },
      { label: 'Добавить', primary: true, onClick: async (close) => {
        const name = m.body.querySelector('#of-name').value.trim();
        const r = await api('/api/accounts/offline', { method: 'POST', body: { name } });
        await refreshAccounts();
        close();
        toast('Аккаунт добавлен', name);
        draw(root);
        updateTop();
      } },
    ],
  });
}

async function uploadSkin(acc, file, root) {
  if (!file) return;
  if (file.type && file.type !== 'image/png') { toast('Только PNG', '', 'warn'); return; }
  if (file.size > 2 * 1024 * 1024) { toast('Слишком большой файл', 'до 2 МБ', 'warn'); return; }
  const buf = new Uint8Array(await file.arrayBuffer());
  const sig = [0x89, 0x50, 0x4e, 0x47];
  if (!sig.every((b, i) => buf[i] === b)) { toast('Это не PNG-файл', '', 'err'); return; }

  const model = await chooseSkinModel(acc);
  if (model === null) return;

  try {
    const res = await fetch('/api/skins/upload', {
      method: 'POST',
      headers: { 'x-uuid': acc.uuid, 'x-model': model, 'Content-Type': 'application/octet-stream' },
      body: buf,
    });
    const j = await res.json();
    if (!res.ok || j.ok === false) throw new Error(j.error || 'HTTP ' + res.status);
    if (j.mojang) toast('Скин загружен', 'Обновлён на серверах Mojang ✓');
    else if (acc.type === 'microsoft') toast('Скин сохранён', (j.mojangError ? 'Mojang: ' + j.mojangError + ' — ' : '') + 'онлайн-обновление не удалось, локально сохранён', 'warn', 8000);
    else toast('Скин сохранён', 'Для оффлайн-аккаунта хранится локально (на серверах Mojang не отображается)');
    await refreshAccounts();
    draw(root);
    updateTop();
  } catch (e) {
    toast('Ошибка загрузки скина', e.message, 'err', 8000);
  }
}

function chooseSkinModel(acc) {
  return new Promise((resolve) => {
    const m = openModal({
      title: 'Модель скина',
      sub: 'Классическая (Steve) или slim-руки (Alex)?',
      body: `<div class="row">
        <button class="btn" data-model="auto" style="flex:1">Авто</button>
        <button class="btn" data-model="classic" style="flex:1">Steve</button>
        <button class="btn" data-model="slim" style="flex:1">Slim</button>
      </div>`,
      actions: [{ label: 'Отмена', ghost: true, onClick: (close) => { close(); resolve(null); } }],
      onClose: () => resolve(null),
    });
    m.body.querySelectorAll('[data-model]').forEach((b) => b.onclick = () => { const v = b.dataset.model; resolve(v); m.close(); });
  });
}

// ---------- Microsoft device code ----------

async function openMicrosoft(root) {
  const m = openModal({
    title: 'Вход через Microsoft',
    sub: 'Официальный аккаунт: связь с серверами Microsoft и Mojang. Пароль вводится только на сайте Microsoft.',
    body: `<div class="muted" id="ms-step">Запуск авторизации…</div>`,
    actions: [{ label: 'Отмена', ghost: true }],
  });

  try {
    // 1) device code (напрямую или через прокси — nf сам выберет)
    const dc = await nf('https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: S.settings.msClientId || 'c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb',
        scope: 'XboxLive.signin offline_access',
      }),
    });
    if (!dc.ok) {
      let detail = '';
      try { const e = dc.json(); detail = e.error_description || e.error || e.error_codes || ''; } catch {}
      throw new Error(`Microsoft: HTTP ${dc.status} ${detail}`);
    }
    const data = dc.json();

    m.body.innerHTML = `
      <div class="device-code">${esc(data.user_code)}
        <small>Введите код на странице Microsoft</small></div>
      <div class="row" style="justify-content:center">
        <a class="btn primary" href="${esc(data.verification_uri)}" target="_blank" rel="noopener">Открыть ${esc(data.verification_uri)}</a>
        <button class="btn" id="ms-copy">Копировать код</button>
      </div>
      <div class="hint" style="text-align:center;margin-top:14px" id="ms-status">Ожидание подтверждения… <span class="spinner"></span></div>`;
    m.body.querySelector('#ms-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(data.user_code); toast('Код скопирован'); } catch {}
    };

    const statusEl = m.body.querySelector('#ms-status');

    // 2) опрос токена
    const tokens = await pollTokens(data, statusEl);

    // 3) обмен в аккаунт Minecraft
    statusEl.textContent = 'Получение профиля Minecraft…';
    const mc = await exchangeToMinecraft(tokens, statusEl);

    // 4) сохранение на сервере лаунчера
    const saved = await api('/api/accounts/microsoft', { method: 'POST', body: mc });
    if (mc.skinUrl && /^https:\/\/textures\.minecraft\.net\//i.test(mc.skinUrl)) {
      try {
        const texture = await nf(mc.skinUrl);
        if (texture.ok) await fetch('/api/skins/cache', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-uuid': saved.account.uuid, 'x-model': mc.skinModel }, body: texture.bytes });
      } catch { /* Авторизация остаётся успешной, если скин недоступен. */ }
    }
    await refreshAccounts();
    m.close();
    toast('Вход выполнен', `${mc.name} — официальный аккаунт`);
    draw(root);
    updateTop();
  } catch (e) {
    m.body.innerHTML = `<div class="banner err">${esc(e.message)}</div>
      <div class="hint">Если сеть не пускает запросы напрямую, запустите лаунчер локально (<code>npm start</code>) — сервер выполнит запросы сам. Оффлайн-вход работает всегда.</div>`;
    toast('Вход не удался', e.message, 'err', 9000);
  }
}

async function pollTokens(data, statusEl) {
  const clientId = S.settings.msClientId || 'c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb';
  const interval = Math.max(3, data.interval || 5) * 1000;
  const deadline = Date.now() + (data.expires_in || 900) * 1000;
  let iv = interval;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, iv));
    const r = await nf('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: clientId,
        device_code: data.device_code,
      }),
    });
    let j = {};
    try { j = r.json(); } catch {}
    if (j.access_token) return j;
    if (j.error === 'authorization_pending') { statusEl.textContent = 'Ожидание подтверждения…'; continue; }
    if (j.error === 'slow_down') { iv += 5000; continue; }
    if (j.error === 'expired_token') throw new Error('Код истёк — попробуйте ещё раз');
    if (j.error === 'authorization_declined') throw new Error('Вы отклонили авторизацию');
    throw new Error(j.error_description || j.error || `HTTP ${r.status}`);
  }
  throw new Error('Время ожидания истекло');
}

async function exchangeToMinecraft(tokens, statusEl) {
  const post = async (url, body) => {
    const r = await nf(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) {
      let detail = '';
      try { const j = r.json(); detail = j.XErr || j.error || j.message || JSON.stringify(j).slice(0, 160); } catch {}
      throw new Error(`${new URL(url).host}: HTTP ${r.status} ${detail}`);
    }
    return r.json();
  };

  statusEl.textContent = 'Авторизация Xbox Live…';
  const xbl = await post('https://user.auth.xboxlive.com/user/authenticate', {
    Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: 'd=' + tokens.access_token },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT',
  });
  const uhs = xbl.DisplayClaims?.xui?.[0]?.uhs;

  statusEl.textContent = 'Проверка XSTS…';
  const xsts = await post('https://xsts.auth.xboxlive.com/xsts/authorize', {
    Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
    RelyingParty: 'rp://api.minecraftservices.com/',
    TokenType: 'JWT',
  });

  statusEl.textContent = 'Вход в Minecraft Services…';
  const mc = await post('https://api.minecraftservices.com/authentication/login_with_xbox', {
    identityToken: `XBL3.0 x=${uhs};${xsts.Token}`,
  });

  statusEl.textContent = 'Получение профиля…';
  const pr = await nf('https://api.minecraftservices.com/minecraft/profile', {
    headers: { Authorization: 'Bearer ' + mc.access_token },
  });
  if (pr.status === 404) throw new Error('У аккаунта нет профиля Minecraft. Купите Minecraft: Java Edition или создайте профиль на minecraft.net.');
  if (!pr.ok) throw new Error('Профиль Minecraft: HTTP ' + pr.status);
  const profile = pr.json();

  return {
    name: profile.name,
    uuid: profile.id,
    skinUrl: profile.skins?.find(s => s.state === 'ACTIVE')?.url || '',
    skinModel: profile.skins?.find(s => s.state === 'ACTIVE')?.variant === 'SLIM' ? 'slim' : 'classic',
    accessToken: mc.access_token,
    mcExpiresAt: Date.now() + (mc.expires_in || 86400) * 1000,
    refreshToken: tokens.refresh_token || '',
    msExpiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : 0,
    xuid: xsts.DisplayClaims?.xui?.[0]?.xid || '',
  };
}
