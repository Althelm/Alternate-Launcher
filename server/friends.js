// Друзья: WebSocket-хаб присутствия, заявки, чат и сигналинг WebRTC (P2P «локальное соединение»).
import { state, saveFriends, upsertFriend, removeFriend } from './store.js';

const peers = new Map(); // ws → peer {id, name, code, launcherId}

function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const ws of peers.keys()) {
    if (ws.readyState === 1) ws.send(s);
  }
}

function peerList() {
  return [...peers.values()].map((p) => ({ id: p.id, name: p.name, code: p.code }));
}

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

export function handleConnection(ws) {
  let self = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    switch (msg.t) {
      case 'hello': {
        self = {
          id: msg.launcherId || 'anon_' + Math.random().toString(36).slice(2, 10),
          name: String(msg.name || 'Игрок').slice(0, 32),
          code: state.friends.code,
          ws,
        };
        // один launcherId — один коннект (переподключение заменяет старый)
        for (const [ows, p] of peers) if (p.id === self.id && ows !== ws) { peers.delete(ows); try { ows.close(); } catch {} }
        peers.set(ws, self);
        send(ws, { t: 'welcome', self: { id: self.id, name: self.name, code: self.code }, peers: peerList() });
        broadcast({ t: 'peers', peers: peerList() });
        break;
      }
      case 'rename': {
        if (!self) break;
        self.name = String(msg.name || self.name).slice(0, 32);
        broadcast({ t: 'peers', peers: peerList() });
        break;
      }
      case 'signal': { // WebRTC offer/answer/ICE → конкретному другу
        if (!self) break;
        const target = [...peers.values()].find((p) => p.id === msg.to || p.code === msg.to);
        if (target) send(target.ws, { t: 'signal', from: self.id, fromName: self.name, data: msg.data });
        else send(ws, { t: 'error', text: 'Друг не в сети' });
        break;
      }
      case 'msg': { // chat | invite | friend:req | friend:accept | friend:decline
        if (!self) break;
        const payload = { t: 'msg', kind: msg.kind, from: self.id, fromName: self.name, fromCode: self.code, payload: msg.payload };
        if (msg.to === '*') { broadcast(payload); break; }
        const target = [...peers.values()].find((p) => p.id === msg.to || p.code === msg.to);
        if (target) send(target.ws, payload);
        else send(ws, { t: 'error', text: 'Получатель не в сети' });
        break;
      }
      case 'friend:add': { // добавить по коду LCH-XXXX-XXXX
        if (!self) break;
        const code = String(msg.code || '').toUpperCase();
        // ищем пира с другим id (важно для демо: две вкладки одного сервера делят один код)
        const target = [...peers.values()].find((p) => p.code === code && p.id !== self.id);
        if (!target) { send(ws, { t: 'error', text: 'Никто с кодом ' + code + ' сейчас не в сети' }); break; }
        send(target.ws, { t: 'msg', kind: 'friend:req', from: self.id, fromName: self.name, fromCode: self.code, payload: {} });
        send(ws, { t: 'info', text: 'Заявка отправлена игроку ' + target.name });
        break;
      }
      case 'ping': send(ws, { t: 'pong', at: Date.now() }); break;
    }
  });

  ws.on('close', () => {
    if (peers.get(ws) === self) {
      peers.delete(ws);
      broadcast({ t: 'peers', peers: peerList() });
    }
  });
  ws.on('error', () => {});
}

// ---------- Локальный список друзей ----------

export function listFriends() {
  const online = new Set(peerList().map((p) => p.id));
  const onlineByCode = new Set(peerList().map((p) => p.code));
  return state.friends.friends.map((f) => ({
    ...f,
    online: online.has(f.id) || (f.code ? onlineByCode.has(f.code) : false),
  }));
}

export function addFriendLocal(f) {
  return upsertFriend(f);
}

export function deleteFriend(id) {
  removeFriend(id);
  return { ok: true };
}

export function friendCode() {
  return saveFriends().code;
}

export function peersOnline() {
  return peerList();
}
