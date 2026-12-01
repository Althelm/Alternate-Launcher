// Аккаунты: оффлайн, официальный вход Microsoft (device code), скины, переключение.
import { api, nf, b64 } from '../net.js';
import { S, refreshAccounts } from '../state.js';
import { esc, toast, openModal, confirmDialog } from '../ui.js';
import { ic } from '../icons.js';

export async function render(root) {
  await refreshAccounts();
  root.innerHTML = `
    <div class="view-head">
      <div><h1>Аккаунты</h1><p>Оффлайн-ники или официальный вход через Microsoft/Mojang (связь с серверами Mojang), загрузка скина.</p></div>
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
        <div class="skin-preview" style="width:74px;height:124px">
          <div class="ph-ico">${ic('user', 44)}</div>
          <img src="/api/skins/${encodeURIComponent(a.uuid)}?t=${a.lastUsed || 0}" alt="" onerror="this.remove()">
        </div>
        <div style="flex:1;min-width:0">
          <div class="row"><h4 style="margin:0">${esc(a.name)}</h4>
            ${active ? '<span class="badge installed">активный</span>' : ''}
            <span class="badge ${a.type === 'microsoft' ? 'release' : 'old'}">${a.type === 'microsoft' ? 'официальный' : 'оффлайн'}</span>
          </div>
          <div class="sub mono" style="margin-top:6px">UUID: ${esc(a.uuid)}</div>
          <div class="sub">Скин: ${a.skin?.file ? esc(a.skin.model || 'auto') : 'стандартный'}</div>
          ${a.type === 'microsoft' ? `<div class="sub">Токен: ${a.tokenExpired ? '<b class="danger-txt">истёк</b>' : 'ok'}</div>` : ''}
        </div>
      </div>
      <div class="card-actions">
        ${!active ? '<button class="btn sm primary" data-act="use">Выбрать</button>' : ''}
        <label class="btn sm">${ic('image')} Скин<input type="file" accept="image/png" data-act="skin" hidden></label>
        ${a.type === 'microsoft' ? `<button class="btn sm" data-act="refresh">${ic('refresh')} Токен</button>` : ''}
        <button class="btn sm danger" data-act="del">Удалить</button>
      </div>
    </div>`;
  }).join('');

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
    card.querySelector('[data-act="skin"]')?.addEventListener('change', (e) => uploadSkin(acc, e.target.files[0], root));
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
  if (el) el.textContent = acc ? acc.name : 'Гость';
  const av = document.getElementById('top-avatar');
  if (av) {
    av.innerHTML = '';
    if (acc) {
      const img = document.createElement('img');
      img.src = `/api/skins/${encodeURIComponent(acc.uuid)}?t=${Date.now()}`;
      img.onerror = () => img.remove();
      av.appendChild(img);
    }
  }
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
  if (file.type !== 'image/png') { toast('Только PNG', '', 'warn'); return; }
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
    m.body.querySelectorAll('[data-model]').forEach((b) => b.onclick = () => { const v = b.dataset.model; m.close(); resolve(v); });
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
    await api('/api/accounts/microsoft', { method: 'POST', body: mc });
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
    accessToken: mc.access_token,
    mcExpiresAt: Date.now() + (mc.expires_in || 86400) * 1000,
    refreshToken: tokens.refresh_token || '',
    msExpiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : 0,
    xuid: xsts.DisplayClaims?.xui?.[0]?.xid || '',
  };
}
