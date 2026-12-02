// Локальная коллекция недавно загруженных скинов.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { PNG } from 'pngjs';
import { DATA, readJson, writeJson } from './util.js';

const DIR = path.join(DATA, 'skins');
const RECENT = path.join(DIR, 'recent');
const INDEX = path.join(DIR, 'recent.json');
const idPattern = /^[a-f0-9]{64}$/;
export const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function validateSkin(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || buf.length > 2 * 1024 * 1024 ||
      !buf.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
      buf.toString('ascii', 12, 16) !== 'IHDR') throw new Error('Выберите корректный PNG-файл размером до 2 МБ');
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  if (width !== 64 || (height !== 32 && height !== 64)) throw new Error('Размер скина должен быть 64×64 или 64×32 пикселя');
  try { PNG.sync.read(buf, { checkCRC: true }); } catch { throw new Error('PNG-файл повреждён'); }
  return { width, height };
}

// При первом открытии переносим уже сохранённые скины из старых версий в историю.
export function seedRecentSkins(accounts) {
  if (fs.existsSync(INDEX)) return;
  const entries = [];
  fs.mkdirSync(RECENT, { recursive: true });
  for (const acc of accounts) {
    const file = accountSkinPath(acc.uuid);
    if (!file || !acc.skin?.file || !fs.existsSync(file)) continue;
    try {
      const buf = fs.readFileSync(file);
      const { height } = validateSkin(buf);
      const id = crypto.createHash('sha256').update(buf).digest('hex');
      if (entries.some(entry => entry.id === id)) continue;
      fs.copyFileSync(file, recentSkinPath(id));
      entries.push({ id, height, model: ['auto', 'classic', 'slim'].includes(acc.skin.model) ? acc.skin.model : 'auto', uploadedAt: acc.skin.updatedAt || fs.statSync(file).mtimeMs });
    } catch { /* Повреждённый или старый некорректный файл не удаляем. */ }
  }
  entries.sort((a, b) => b.uploadedAt - a.uploadedAt);
  writeJson(INDEX, entries.slice(0, 20));
}

export function listRecentSkins() {
  const list = readJson(INDEX, []);
  return (Array.isArray(list) ? list : []).filter(s => s && idPattern.test(s.id) && fs.existsSync(path.join(RECENT, s.id + '.png'))).slice(0, 20);
}
export function recentSkinPath(id) {
  return idPattern.test(String(id)) ? path.join(RECENT, id + '.png') : null;
}
export function accountSkinPath(uuid) {
  return uuidPattern.test(String(uuid)) ? path.join(DIR, uuid + '.png') : null;
}
export async function saveSkin(acc, buf, model, { record = true } = {}) {
  if (!acc || !accountSkinPath(acc.uuid)) throw new Error('Аккаунт не найден');
  if (!['auto', 'classic', 'slim'].includes(model)) throw new Error('Неизвестная модель скина');
  const { height } = validateSkin(buf);
  await fsp.mkdir(DIR, { recursive: true });
  await fsp.writeFile(accountSkinPath(acc.uuid), buf);
  const updatedAt = Date.now();
  acc.skin = { model, file: acc.uuid + '.png', height, updatedAt };
  if (record) {
    await fsp.mkdir(RECENT, { recursive: true });
    const id = crypto.createHash('sha256').update(buf).digest('hex');
    await fsp.writeFile(recentSkinPath(id), buf);
    const prior = listRecentSkins().filter(s => s.id !== id);
    const all = [{ id, model, height, uploadedAt: updatedAt }, ...prior];
    writeJson(INDEX, all.slice(0, 20));
    for (const old of all.slice(20)) await fsp.unlink(recentSkinPath(old.id)).catch(() => {});
  }
  return acc.skin;
}
