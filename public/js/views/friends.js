// Друзья: заявки, чат (P2P WebRTC через сигналинг-хаб), приглашения в мир, прямое подключение.
import { api, onWs, wsSend } from '../net.js';
import { S, refreshFriends, setSelectedVersion, loadManifest, installedVersion } from '../state.js';
import { esc, toast, openModal, fmtAgo } from '../ui.js';
import { launchGame } from '../play.js';
import { ic } from '../icons.js';

let unsub = null;
let selected = null;      // выбранный пеер/друг
let pcs = new Map();      // peerId → RTCPeerConnection
let channels = new Map(); // peerId → RTCDataChannel
let chats = new Map();    // peerId → [{who:'me'|'them'|'sys', text, at}]
let pendingInvite = null;
let publicIp = '';

const STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];

export async function render(root) {
  unsub && unsub();

  root.innerHTML = `
    <div class="view-head">
      <div><h1>Друзья</h1><p>Заходите к друзьям в мир: между лаунчерами открывается прямое локальное соединение (WebRTC), а адрес мира передаётся в игру.</p></div>
      <div class="actions"><button class="btn" id="f-refresh">${ic('refresh')} Обновить</button></div>
    </div>

    <div class="grid cols-2 mb">
      <div class="panel">
        <h3>${ic('key')} Ваш код друга</h3>
        <div class="code-box" id="f-code" title="Нажмите, чтобы скопировать">${esc(S.friendsCode || '…')}</div>
        <div class="hint mt">Друг добавляет вас по этому коду, когда оба лаунчера в сети.</div>
        <div class="row mt">
          <input class="input" id="f-add-code" placeholder="LCH-XXXX-XXXX" style="flex:1">
          <button class="btn primary" id="f-add">Добавить</button>
        </div>
      </div>
      <div class="panel">
        <h3>${ic('wifi')} Сейчас в сети</h3>
        <div class="list" id="f-peers"><div class="muted small">Подключение…</div></div>
        <div class="hint mt">Ваш статус: ${S.wsOpen ? '<b class="accent">в сети</b>' : '<b class="danger-txt">нет связи с хабом</b>'}</div>
      </div>
    </div>

    <div class="friends-layout">
      <div class="panel" style="padding:14px">
        <h3 style="margin-bottom:10px">${ic('users')} Список друзей</h3>
        <div class="list" id="f-list"></div>
        <div class="mt" id="f-reqs"></div>
      </div>
      <div class="panel chat-panel" id="f-chat">
        <div class="muted" style="margin:auto;text-align:center">
          <div>${ic('message', 36)}</div>Выберите друга, чтобы написать сообщение или пригласить в мир
        </div>
      </div>
    </div>`;

  root.querySelector('#f-code').onclick = async () => {
    try { await navigator.clipboard.writeText(S.friendsCode); toast('Код скопирован', S.friendsCode); } catch {}
  };
  root.querySelector('#f-add').onclick = async () => {
    const code = root.querySelector('#f-add-code').value.trim().toUpperCase();
    if (!code) return;
    if (!wsSend({ t: 'friend:add', code })) toast('Нет связи', 'Хаб друзей недоступен', 'err');
    else root.querySelector('#f-add-code').value = '';
  };
  root.querySelector('#f-refresh').onclick = async () => { await refreshFriends(); drawLists(root); };

  drawLists(root);
  fetchPublicIp();

  unsub = onWs((msg) => {
    if (msg.t === 'signal') { handleSignal(msg); return; }
    if (msg.t === 'msg') { handleMsg(msg, root); return; }
    if (msg.t === 'peers' || msg.t === 'welcome') { drawLists(root); return; }
  });
}

async function fetchPublicIp() {
  try {
    const { nf } = await import('../net.js');
    const r = await nf('https://api.ipify.org?format=json');
    if (r.ok) publicIp = r.json().ip || '';
  } catch {}
}

function onlinePeers() {
  const map = new Map();
  for (const p of S.peers) map.set(p.id, p);
  return map;
}

function drawLists(root) {
  const peersEl = root.querySelector('#f-peers');
  if (!peersEl) return;
  const others = S.peers.filter((p) => p.code !== S.friendsCode);
  peersEl.innerHTML = others.length ? others.map((p) => `
    <div class="list-item">
      <div class="ico"><span class="dot on"></span></div>
      <div class="grow"><div class="title">${esc(p.name)}</div><div class="meta">${esc(p.code)}</div></div>
      <button class="btn sm" data-peer="${esc(p.id)}">Написать</button>
    </div>`).join('') : `<div class="muted small">Никого, кроме вас. Попросите друга открыть Alternate Launcher.</div>`;

  peersEl.querySelectorAll('[data-peer]').forEach((b) => b.onclick = () => {
    const p = S.peers.find((x) => x.id === b.dataset.peer);
    if (p) selectPeer(root, { id: p.id, name: p.name, code: p.code, online: true });
  });

  const listEl = root.querySelector('#f-list');
  const friends = S.friends || [];
  listEl.innerHTML = friends.length ? friends.map((f) => `
    <div class="list-item" data-fid="${esc(f.id)}" style="cursor:pointer">
      <div class="ico"><span class="dot ${f.online ? 'on' : 'off'}"></span></div>
      <div class="grow"><div class="title">${esc(f.name)}</div>
        <div class="meta">${f.online ? 'в сети' : 'не в сети'} · видели ${fmtAgo(f.lastSeen || f.addedAt)}</div></div>
    </div>`).join('') : `
    <div class="empty" style="padding:26px 14px"><div class="e-ico">${ic('users', 36)}</div>
      <b>Друзей пока нет</b>Добавьте по коду слева.</div>`;

  listEl.querySelectorAll('[data-fid]').forEach((el) => el.onclick = () => {
    const f = S.friends.find((x) => x.id === el.dataset.fid);
    if (f) selectPeer(root, f);
  });

  // входящие заявки копим в #f-reqs
  const reqsEl = root.querySelector('#f-reqs');
  if (reqsEl && pendingRequests.length) {
    reqsEl.innerHTML = pendingRequests.map((r, i) => `
      <div class="invite-card">
        <b>Заявка от ${esc(r.fromName)}</b>
        <div class="small muted mt">код ${esc(r.fromCode)}</div>
        <div class="row mt">
          <button class="btn sm primary" data-acc="${i}">Принять</button>
          <button class="btn sm ghost" data-dec="${i}">Отклонить</button>
        </div>
      </div>`).join('');
    reqsEl.querySelectorAll('[data-acc]').forEach((b) => b.onclick = async () => {
      const r = pendingRequests[+b.dataset.acc];
      const res = await api('/api/friends/accept', { method: 'POST', body: { id: r.from, name: r.fromName, code: r.fromCode } });
      S.friends = res.friends;
      // подтверждаем отправителю
      wsSend({ t: 'msg', kind: 'friend:accept', to: r.from, payload: {} });
      pendingRequests.splice(+b.dataset.acc, 1);
      toast('Друг добавлен', r.fromName);
      drawLists(root);
    });
    reqsEl.querySelectorAll('[data-dec]').forEach((b) => b.onclick = () => {
      pendingRequests.splice(+b.dataset.dec, 1);
      drawLists(root);
    });
  } else if (reqsEl) reqsEl.innerHTML = '';

  if (selected) renderChat(root, selected);
}

let pendingRequests = [];

// ---------- Чат / P2P ----------

function selectPeer(root, f) {
  selected = f;
  ensureConnection(f);
  renderChat(root, f);
}

function ensureConnection(f) {
  if (pcs.has(f.id)) return;
  if (!window.RTCPeerConnection) return;
  const pc = new RTCPeerConnection({ iceServers: STUN });
  pcs.set(f.id, pc);

  pc.onicecandidate = (e) => {
    if (e.candidate) wsSend({ t: 'signal', to: f.id, data: { kind: 'ice', candidate: e.candidate.toJSON() } });
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      pushChat(f.id, { who: 'sys', text: 'Прямое соединение установлено (P2P)' });
      renderChatIfVisible(f.id);
    } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      pushChat(f.id, { who: 'sys', text: `Соединение: ${pc.connectionState} — используем сообщения через хаб` });
      renderChatIfVisible(f.id);
    }
  };

  const channel = pc.createDataChannel('alt-launcher', { ordered: true });
  bindChannel(f.id, channel);
  channels.set(f.id, channel);

  pc.createOffer()
    .then((offer) => pc.setLocalDescription(offer))
    .then(() => wsSend({ t: 'signal', to: f.id, data: { kind: 'offer', sdp: pc.localDescription } }))
    .catch((e) => console.warn('offer', e));
}

function bindChannel(peerId, channel) {
  channel.onopen = () => {
    pushChat(peerId, { who: 'sys', text: 'Канал данных открыт — сообщения идут напрямую' });
    renderChatIfVisible(peerId);
  };
  channel.onmessage = (e) => {
    try {
      const m = JSON.parse(e.data);
      receivePeerMessage(peerId, m);
    } catch {}
  };
  channel.onclose = () => renderChatIfVisible(peerId);
}

async function handleSignal(msg) {
  const from = msg.from;
  let pc = pcs.get(from);
  if (!pc) {
    // ответный хэндшейк: мы — инициатор только если сами создавали PC.
    // Если PC нет — создаём ответляющий
    if (!window.RTCPeerConnection) return;
    pc = new RTCPeerConnection({ iceServers: STUN });
    pcs.set(from, pc);
    pc.onicecandidate = (e) => {
      if (e.candidate) wsSend({ t: 'signal', to: from, data: { kind: 'ice', candidate: e.candidate.toJSON() } });
    };
    pc.ondatachannel = (e) => bindChannel(from, e.channel);
    pc.onconnectionstatechange = () => renderChatIfVisible(from);
  }
  try {
    const d = msg.data;
    if (d.kind === 'offer') {
      await pc.setRemoteDescription(d.sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      wsSend({ t: 'signal', to: from, data: { kind: 'answer', sdp: pc.localDescription } });
    } else if (d.kind === 'answer') {
      await pc.setRemoteDescription(d.sdp);
    } else if (d.kind === 'ice' && d.candidate) {
      await pc.addIceCandidate(d.candidate);
    }
  } catch (e) {
    console.warn('signal', e);
  }
}

function pushChat(peerId, msg) {
  if (!chats.has(peerId)) chats.set(peerId, []);
  const arr = chats.get(peerId);
  arr.push({ at: Date.now(), ...msg });
  if (arr.length > 300) arr.shift();
}

function receivePeerMessage(from, m) {
  if (m.type === 'chat') {
    pushChat(from, { who: 'them', text: m.text });
    renderChatIfVisible(from);
    notifyMessage(from, m.text);
  } else if (m.type === 'invite') {
    showIncomingInvite(m.payload, from, m.fromName);
  } else if (m.type === 'friend:accept') {
    refreshFriends().then(() => drawLists(document.getElementById('view')));
  }
}

function notifyMessage(from, text) {
  const f = (S.friends || []).find((x) => x.id === from) || { name: from };
  toast(`Сообщение от ${f.name}`, text.slice(0, 120));
}

function handleMsg(msg, root) {
  const { kind, from, fromName, fromCode, payload } = msg;
  if (kind === 'chat') {
    pushChat(from, { who: 'them', text: payload.text });
    renderChatIfVisible(from);
    notifyMessage(from, payload.text);
    // открываем ответный канал P2P
    if (!pcs.has(from)) {
      const f = { id: from, name: fromName, code: fromCode, online: true };
      ensureConnection(f);
    }
  } else if (kind === 'invite') {
    showIncomingInvite(payload, from, fromName);
  } else if (kind === 'friend:req') {
    pendingRequests.push({ from, fromName, fromCode });
    toast('Заявка в друзья', `${fromName} хочет добавить вас`, 'ok', 8000);
    drawLists(root);
  } else if (kind === 'friend:accept') {
    refreshFriends().then(() => drawLists(root));
    toast('Друг принял заявку', fromName);
  }
}

function sendTo(peerId, obj) {
  const ch = channels.get(peerId);
  if (ch && ch.readyState === 'open') {
    ch.send(JSON.stringify(obj));
    return 'p2p';
  }
  wsSend({ t: 'msg', to: peerId, kind: obj.type === 'invite' ? 'invite' : 'chat', payload: obj });
  return 'hub';
}

function renderChatIfVisible(peerId) {
  const v = document.getElementById('view');
  if (v && selected && selected.id === peerId && location.hash.includes('friends')) renderChat(v, selected);
}

function renderChat(root, f) {
  const panel = root.querySelector('#f-chat');
  if (!panel) return;
  const msgs = chats.get(f.id) || [];
  const online = S.peers.some((p) => p.id === f.id) || f.online;
  const ch = channels.get(f.id);
  const p2p = ch && ch.readyState === 'open';

  panel.innerHTML = `
    <div class="chat-head">
      <div class="ico" style="width:36px;height:36px;border-radius:0;background:var(--panel3);border:2px solid #000;display:flex;align-items:center;justify-content:center">${online ? '<span class="dot on"></span>' : '<span class="dot off"></span>'}</div>
      <div class="grow">
        <div class="title"><b>${esc(f.name)}</b></div>
        <div class="meta small muted">${p2p ? 'прямое P2P-соединение' : online ? 'через хаб (P2P подключается…)' : 'не в сети'}</div>
      </div>
      <button class="btn sm primary" id="c-invite" ${online ? '' : 'disabled'} title="Пригласить в свой мир">${ic('globe')} В мир</button>
      <button class="btn sm danger" id="c-del" title="Удалить из друзей">${ic('trash')}</button>
    </div>
    <div class="chat-log" id="c-log">
      ${msgs.map((m) => m.who === 'sys'
        ? `<div class="msg sys">${esc(m.text)}</div>`
        : `<div class="msg ${m.who === 'me' ? 'mine' : 'theirs'}">
             ${m.who === 'theirs' ? `<div class="who">${esc(f.name)}</div>` : ''}
             <div>${esc(m.text)}</div>
             <div class="who" style="text-align:right;margin-top:3px">${new Date(m.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}</div>
           </div>`).join('') || '<div class="msg sys">Напишите первое сообщение — оно доставится напрямую, если возможно.</div>'}
      ${pendingInvite && pendingInvite.from === f.id ? inviteCardHtml(pendingInvite.payload) : ''}
    </div>
    <div class="chat-input">
      <input class="input" id="c-text" placeholder="${online ? 'Сообщение…' : 'друг не в сети'}" ${online ? '' : 'disabled'}>
      <button class="btn primary" id="c-send" ${online ? '' : 'disabled'} title="Отправить">${ic('send')}</button>
    </div>`;

  const log = panel.querySelector('#c-log');
  log.scrollTop = log.scrollHeight;

  const send = () => {
    const input = panel.querySelector('#c-text');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    pushChat(f.id, { who: 'me', text });
    const via = sendTo(f.id, { type: 'chat', text, fromName: 'me' });
    renderChat(root, f);
    if (via === 'hub') toast('Отправлено через хаб', 'P2P-канал ещё не открыт', 'warn', 3000);
  };
  panel.querySelector('#c-send').onclick = send;
  panel.querySelector('#c-text').onkeydown = (e) => { if (e.key === 'Enter') send(); };

  panel.querySelector('#c-del').onclick = async () => {
    const res = await api('/api/friends/remove', { method: 'POST', body: { id: f.id } });
    S.friends = res.friends;
    selected = null;
    toast('Друг удалён', f.name);
    drawLists(root);
  };

  panel.querySelector('#c-invite').onclick = () => openInviteModal(f);

  panel.querySelectorAll('[data-join]').forEach((b) => b.onclick = () => doJoin(f, pendingInvite.payload));
}

function inviteCardHtml(p) {
  return `
    <div class="invite-card">
      <b>${ic('globe')} Приглашение в мир</b>
      <div class="small mt">${esc(p.worldName || 'Мир')} · адрес <b class="mono">${esc(p.host)}:${esc(p.port)}</b></div>
      <div class="small muted">Версия: ${esc(p.version || '?')}</div>
      <div class="row mt">
        <button class="btn sm primary" data-join>Присоединиться</button>
        <button class="btn sm ghost" data-dismiss>Позже</button>
      </div>
    </div>`;
}

function showIncomingInvite(payload, from, fromName) {
  pendingInvite = { from, fromName, payload };
  pushChat(from, { who: 'sys', text: `${fromName} зовёт в мир: ${payload.worldName || ''} (${payload.host}:${payload.port})` });
  toast('Приглашение в мир', `От ${fromName}: ${payload.worldName || ''} — ${payload.host}:${payload.port}`, 'ok', 12000);
  renderChatIfVisible(from);
  // авто-переход во вкладку друзей
  if (!location.hash.includes('friends')) { /* не перехватываем */ }
}

// ---------- Приглашение с нашей стороны ----------

async function openInviteModal(f) {
  const session = await api('/api/friends/session');
  let detected = session.detectedPort || 0;
  const lanList = session.lanIps.map((x) => x.ip);

  const m = openModal({
    title: `Пригласить ${f.name} в мир`,
    sub: 'Откройте мир в Minecraft кнопкой «Открыть для сети локальной игры», затем отправьте приглашение.',
    body: `
      <div class="field"><label>Адрес (IP) — откуда друг подключится</label>
        <select class="input" id="iv-host">
          ${lanList.map((ip) => `<option value="${esc(ip)}">${esc(ip)} — локальная сеть</option>`).join('')}
          ${publicIp ? `<option value="${esc(publicIp)}">${esc(publicIp)} — внешний (нужен проброс порта)</option>` : ''}
          ${!lanList.length ? `<option value="127.0.0.1">127.0.0.1</option>` : ''}
        </select></div>
      <div class="field"><label>Порт LAN-игры</label>
        <input class="input" id="iv-port" placeholder="например 52314" value="${detected || ''}">
        <div class="hint">Порт виден в логе игры: «Started a local server on port …». ${session.detectedPort ? `Сейчас обнаружен: <b>${session.detectedPort}</b>.` : ''}</div>
      </div>
      <div class="field"><label>Название мира (необязательно)</label>
        <input class="input" id="iv-world" placeholder="Мой мир"></div>
      <div class="field"><label>Версия</label>
        <select class="input" id="iv-ver">
          ${S.installed.map((v) => `<option value="${esc(v.id)}" ${v.id === S.selectedVersion ? 'selected' : ''}>${esc(v.id)}</option>`).join('')}
        </select></div>
      <div class="hint">Приглашение уйдёт другу сразу по P2P-каналу (или через хаб).</div>`,
    actions: [
      { label: 'Отмена', ghost: true },
      { label: 'Отправить приглашение', primary: true, onClick: async (close) => {
        const host = m.body.querySelector('#iv-host').value;
        const port = m.body.querySelector('#iv-port').value.trim();
        const worldName = m.body.querySelector('#iv-world').value.trim();
        const version = m.body.querySelector('#iv-ver').value;
        if (!/^\d{2,5}$/.test(port)) throw new Error('Укажите корректный порт (2–5 цифр)');
        const payload = { host, port: Number(port), worldName, version };
        const via = sendTo(f.id, { type: 'invite', payload, fromName: 'вы' });
        pushChat(f.id, { who: 'me', text: `Приглашение: ${worldName || 'мир'} ${host}:${port}` });
        close();
        renderChat(document.getElementById('view'), f);
        toast('Приглашение отправлено', `через ${via === 'p2p' ? 'прямой канал' : 'хаб'}`);
      } },
    ],
  });
}

function doJoin(f, p) {
  pendingInvite = null;
  const start = async () => {
    let versionId = p.version;
    if (!installedVersion(versionId)) {
      // пробуем поставить версию приглашения
      try {
        const { ensureVersionInstalled } = await import('../play.js');
        await ensureVersionInstalled(versionId);
      } catch {
        versionId = S.selectedVersion;
        toast('Версия не найдена', `В приглашении ${p.version}, ставим вашу ${versionId}`, 'warn');
      }
    }
    await launchGame({
      versionId,
      serverAddress: `${p.host}:${p.port}`,
      label: `Игра с другом: ${f.name}`,
    });
  };
  start().catch((e) => { if (e.message !== 'Отменено') toast('Ошибка', e.message, 'err', 8000); });
}

// кнопка «Позже» в карточке приглашения
document.addEventListener('click', (e) => {
  if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-dismiss')) {
    pendingInvite = null;
    renderChatIfVisible(selected?.id);
  }
});
