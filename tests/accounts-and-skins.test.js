import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import net from 'node:net';

const port = await new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const home = await mkdtemp(path.join(os.tmpdir(), 'launcher-test-'));
const base = `http://127.0.0.1:${port}`;
let proc;
async function start() {
  const binary = process.env.TEST_LAUNCHER_BINARY;
  proc = spawn(binary || process.execPath, binary ? [] : ['server/index.js'], { env: { ...process.env, PORT: String(port), ALTERNATE_LAUNCHER_HOME: home, AL_NO_BROWSER: '1' }, stdio: 'ignore' });
  for (let i=0;i<100;i++) { try { const r = await fetch(base+'/api/health'); if (r.ok) return; } catch {} await new Promise(r => setTimeout(r, 50)); }
  throw new Error('Server did not start');
}
async function stop() { if (proc && proc.exitCode === null) { const p = proc; await new Promise(resolve => { p.once('exit', resolve); p.kill(); }); } }
async function json(route, body) {
  const r = await fetch(base + route, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
function makePng(width=64, height=64, color=50) {
  const png = new PNG({ width, height });
  for (let i=0;i<png.data.length;i+=4) { png.data[i]=color; png.data[i+1]=120; png.data[i+2]=180; png.data[i+3]=255; }
  return PNG.sync.write(png);
}
test('profile editing and recent skins persist, validate, and can be reused', async () => {
  try {
    await start();
    const created = (await json('/api/accounts/offline', {name:'PlayerTest'})).body.account;
    assert.ok(created.id);
    async function upload(uuid, buf, model='classic') {
      const r = await fetch(base+'/api/skins/upload', {method:'POST',headers:{'content-type':'application/octet-stream','x-uuid':uuid,'x-model':model},body:buf});
      return { status:r.status, body:await r.json() };
    }
    assert.equal((await upload(created.uuid,makePng(63,64))).body.ok,false);
    assert.equal((await upload('invalid',makePng())).status,404);
    assert.equal((await upload(created.uuid,makePng(64,64,80))).body.ok,true);
    const one = (await json('/api/skins/recent')).body.skins;
    assert.equal(one.length,1); assert.equal(one[0].height,64);
    const edited = await json('/api/accounts/update', {id:created.id,name:'NewPlayer',label:'Мой профиль'});
    assert.equal(edited.body.account.name,'NewPlayer'); assert.equal(edited.body.account.label,'Мой профиль');
    assert.notEqual(edited.body.account.uuid,created.uuid);
    assert.equal((await fetch(base+'/api/skins/'+edited.body.account.uuid)).status,200);
    assert.equal((await upload(edited.body.account.uuid,makePng(64,32,100),'slim')).body.ok,true);
    let recent=(await json('/api/skins/recent')).body.skins;
    assert.equal(recent.length,2); assert.equal(recent[0].model,'slim');
    assert.equal((await json('/api/skins/apply',{accountId:created.id,id:one[0].id})).body.ok,true);
    let account=(await json('/api/accounts')).body.accounts[0];
    assert.equal(account.skin.model,'classic');
    assert.equal((await json('/api/accounts/update',{id:created.id,name:'??',label:''})).status,400);
    await stop(); await start();
    recent=(await json('/api/skins/recent')).body.skins;
    account=(await json('/api/accounts')).body.accounts[0];
    assert.equal(recent.length,2); assert.equal(account.name,'NewPlayer'); assert.equal(account.skin.model,'classic');
    assert.equal((await fetch(base+'/api/skins/recent/'+recent[0].id)).status,200);
    assert.equal((await json('/api/accounts/offline',{name:'NewPlayer'})).body.account.skin.model,'classic');
    // При обновлении со старой версии сохранённый скин попадает в историю.
    await stop(); await unlink(path.join(home,'skins','recent.json')); await start();
    const migrated=(await json('/api/skins/recent')).body.skins;
    assert.equal(migrated.length,1); assert.equal(migrated[0].model,'classic');
  } finally { await stop(); await rm(home,{recursive:true,force:true}); }
});
