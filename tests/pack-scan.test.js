import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { lookupHash, uploadScan, scanStatus } from '../server/virustotal.js';
import { ftbFiles, ftbTargets } from '../public/js/ftb.js';

test('VirusTotal explicitly separates hash lookup, upload and status, and rejects invalid input', async () => {
  const calls = [];
  const fake = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('/analyses/')) return Response.json({ data: { attributes: { status:'completed', stats:{ malicious:2 } } } });
    if (options.method === 'POST') return Response.json({ data:{ id:'YWJjLTE=' } });
    return Response.json({ data:{ attributes:{ last_analysis_stats:{ harmless:12 }, last_analysis_date:1700000000 } } });
  };
  const key='a'.repeat(64), hash='b'.repeat(64);
  assert.equal((await lookupHash(hash,key,fake)).stats.harmless,12);
  const sent = await uploadScan(Buffer.from('sample'),key,fake);
  assert.equal(sent.status,'queued');
  assert.equal((await scanStatus(sent.id,key,fake)).stats.malicious,2);
  assert.equal(calls[0].options.headers['x-apikey'], key);
  assert.ok(calls[1].options.body.includes(Buffer.from('sample')));
  await assert.rejects(lookupHash('wrong',key,fake));
  await assert.rejects(uploadScan(Buffer.alloc(0),key,fake));
  await assert.rejects(scanStatus('../bad',key,fake));
});

test('FTB selects client files, validates paths and known loaders', () => {
  assert.deepEqual(ftbTargets([{name:'minecraft',version:'1.21.1'}, {name:'neoforge',type:'modloader',version:'21.1.250'}]), {game:'1.21.1',kind:'neoforge',version:'21.1.250'});
  const entry = {path:'./mods',name:'a.jar',url:'https://files.feed-the-beast.com/a',sha1:'a'.repeat(40),size:3};
  const files = ftbFiles([entry,{...entry,serveronly:true}], 'inst_abcdef');
  assert.equal(files.length,1); assert.equal(files[0].path,'instances:inst_abcdef/game/mods/a.jar');
  assert.throws(() => ftbFiles([{...entry,path:'../../escape'}], 'inst_abcdef'));
  assert.throws(() => ftbFiles([{...entry,sha1:''}], 'inst_abcdef'));
  assert.throws(() => ftbTargets([{type:'modloader',name:'unknown'}]));
});

test('mrpack extracts overrides into new instance and rejects traversal', async () => {
  const home=await mkdtemp(path.join(os.tmpdir(),'al-pack-'));
  try {
    process.env.ALTERNATE_LAUNCHER_HOME = home;
    const { analyzePack, applyPack } = await import('../server/packs.js');
    const zip = new AdmZip();
    zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify({name:'Test pack',dependencies:{minecraft:'1.20.1','fabric-loader':'0.15.0'},files:[{path:'mods/a.jar',downloads:['https://cdn.modrinth.com/a'],hashes:{sha1:'a'.repeat(40)}}]})));
    zip.addFile('overrides/config/test.txt',Buffer.from('hello'));
    zip.addFile('client-overrides/config/client.txt',Buffer.from('client'));
    await writeFile(path.join(home,'uploads','up_aabb.zip'),zip.toBuffer());
    const info=await analyzePack('up_aabb');
    assert.deepEqual(info.loaderSpec,{kind:'fabric',version:'0.15.0'});
    const result=await applyPack('up_aabb',{createInstance:true,instanceVersion:'fabric-profile'});
    assert.equal(await readFile(path.join(home,'instances',result.instance.id,'game/config/test.txt'),'utf8'),'hello');
    assert.equal(await readFile(path.join(home,'instances',result.instance.id,'game/config/client.txt'),'utf8'),'client');
    await assert.rejects(readFile(path.join(home,'game/config/test.txt')));
    const bad = new AdmZip(); bad.addFile('modrinth.index.json', Buffer.from(JSON.stringify({dependencies:{minecraft:'1.20.1'},files:[{path:'../escape',downloads:['https://cdn.modrinth.com/a'],hashes:{sha1:'a'.repeat(40)}}]})));
    await writeFile(path.join(home,'uploads','up_badbad.zip'),bad.toBuffer());
    await assert.rejects(analyzePack('up_badbad'), /Небезопасный/);
  } finally { await rm(home,{recursive:true,force:true}); }
});
