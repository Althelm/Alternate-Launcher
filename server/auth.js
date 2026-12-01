// Аккаунты: оффлайн и официальный вход Microsoft → Xbox Live → XSTS → Minecraft Services.
// Шаги выполняются с сервера (есть интернет при локальном запуске); если сеть сервера
// недоступна — фронтенд повторит шаг через свой прямой запрос (см. public/js/net.js).
import { state, saveAccounts, addAccount, DEFAULT_MS_CLIENT_ID } from './store.js';
import { formatUuid, offlineUuid } from './util.js';

const timeout = (ms) => new Promise((r) => setTimeout(r, ms));

export async function apiFetch(url, { method = 'GET', headers = {}, body, token } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined && typeof body === 'object' && !(body instanceof Buffer)) {
    h['Content-Type'] = h['Content-Type'] || 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(url, { method, headers: h, body });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) {
    const err = new Error((json && (json.error || json.message || json.error_description)) || `HTTP ${res.status} ${url}`);
    err.status = res.status;
    err.json = json;
    err.text = text;
    throw err;
  }
  return json;
}

export function clientId() {
  return state.settings.msClientId || DEFAULT_MS_CLIENT_ID;
}

// ---------- Microsoft device code flow ----------

export async function startDeviceLogin() {
  const res = await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId(),
      scope: 'XboxLive.signin offline_access',
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error_description || json.error || `HTTP ${res.status}`);
  return json; // { device_code, user_code, verification_uri, interval, expires_in }
}

export async function pollDeviceToken(deviceCode, { interval = 5, signal } = {}) {
  const deadline = Date.now() + 5 * 60 * 1000;
  let iv = interval * 1000;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('Отменено');
    await timeout(iv);
    const res = await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: clientId(),
        device_code: deviceCode,
      }),
    });
    const json = await res.json();
    if (json.access_token) return json;
    if (json.error === 'authorization_pending') continue;
    if (json.error === 'slow_down') { iv += 5000; continue; }
    if (json.error === 'expired_token') throw new Error('Код истёк — попробуйте ещё раз');
    if (json.error === 'authorization_declined') throw new Error('Авторизация отклонена');
    throw new Error(json.error_description || json.error || 'Ошибка авторизации');
  }
  throw new Error('Время ожидания авторизации истекло');
}

/** Полный обмен: MS-токен → Xbox → XSTS → Minecraft → профиль. */
export async function exchangeMicrosoft(msTokens) {
  const msAccess = msTokens.access_token;

  const xbl = await apiFetch('https://user.auth.xboxlive.com/user/authenticate', {
    method: 'POST',
    body: {
      Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: 'd=' + msAccess },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT',
    },
  });
  const xblToken = xbl.Token;
  const uhs = xbl.DisplayClaims?.xui?.[0]?.uhs;

  const xsts = await apiFetch('https://xsts.auth.xboxlive.com/xsts/authorize', {
    method: 'POST',
    body: {
      Properties: { SandboxId: 'RETAIL', UserTokens: [xblToken] },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT',
    },
  });
  const xstsToken = xsts.Token;
  const xuid = xsts.DisplayClaims?.xui?.[0]?.xid || '';

  const mc = await apiFetch('https://api.minecraftservices.com/authentication/login_with_xbox', {
    method: 'POST',
    body: { identityToken: `XBL3.0 x=${uhs};${xstsToken}` },
  });
  const mcToken = mc.access_token;

  let profile = null;
  try {
    profile = await apiFetch('https://api.minecraftservices.com/minecraft/profile', { token: mcToken });
  } catch (e) {
    if (e.status === 404) {
      throw new Error('У аккаунта нет профиля Minecraft: купите Minecraft: Java Edition или создайте профиль на minecraft.net');
    }
    throw e;
  }

  return {
    accessToken: mcToken,
    mcExpiresAt: (mc.expires_in ? Date.now() + mc.expires_in * 1000 : Date.now() + 24 * 3600 * 1000),
    refreshToken: msTokens.refresh_token || '',
    msExpiresAt: msTokens.expires_in ? Date.now() + msTokens.expires_in * 1000 : 0,
    uuid: formatUuid(profile.id),
    name: profile.name,
    xuid,
  };
}

export async function refreshMicrosoft(account) {
  if (!account.refreshToken) throw new Error('Нет refresh-токена — войдите заново');
  const res = await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId(),
      refresh_token: account.refreshToken,
      scope: 'XboxLive.signin offline_access',
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error_description || json.error || 'Ошибка обновления токена');
  const full = await exchangeMicrosoft(json);
  Object.assign(account, full);
  saveAccounts();
  return account;
}

export async function addMicrosoftAccount(msTokens) {
  const full = await exchangeMicrosoft(msTokens);
  return addAccount({ type: 'microsoft', lastUsed: Date.now(), ...full });
}

// ---------- Скины ----------

export async function uploadSkinToMojang(account, buffer, model = 'auto') {
  if (account.type !== 'microsoft') throw new Error('Загрузка скина в Mojang доступна только для официальных аккаунтов');
  if (account.mcExpiresAt && account.mcExpiresAt < Date.now() - 60_000) {
    await refreshMicrosoft(account);
  }
  const form = new FormData();
  const variants = model === 'auto' ? ['', 'slim'] : model === 'slim' ? ['slim'] : [''];
  let lastErr = null;
  for (const variant of variants) {
    try {
      form.set('file', new Blob([buffer], { type: 'image/png' }), 'skin.png');
      if (variant) form.set('variant', variant);
      const url = variant
        ? 'https://api.mojang.com/profile/skins?model=slim'
        : 'https://api.mojang.com/profile/skins';
      const res = await fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${account.accessToken}` }, body: form });
      if (res.ok) return { ok: true };
      const text = await res.text();
      lastErr = new Error(`Mojang: HTTP ${res.status} ${text.slice(0, 200)}`);
      if (res.status !== 400) throw lastErr;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Не удалось загрузить скин');
}

export function makeOffline(name) {
  return addAccount({
    type: 'offline',
    name,
    uuid: formatUuid(offlineUuid(name)),
    accessToken: '0',
    lastUsed: Date.now(),
  });
}
