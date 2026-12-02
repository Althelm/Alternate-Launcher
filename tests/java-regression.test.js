import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const home = await fs.mkdtemp(path.join(os.tmpdir(), 'al-java-test-'));
process.env.ALTERNATE_LAUNCHER_HOME = home;
const { mergeVersions, requiredJava, saveVersionJson, buildCommand, findJava } = await import('../server/launch.js');
const { installTemurin } = await import('../server/java-install.js');
const { state } = await import('../server/store.js');

test('version inheritance uses nearest Java requirement', () => {
  assert.equal(requiredJava(mergeVersions([{ id: 'mod' }, { id: 'loader', javaVersion: { majorVersion: 25 } }, { id: 'base', javaVersion: { majorVersion: 21 } }])), 25);
});

test('Java 21 is rejected for Java 25, including explicit preset', { skip: process.platform === 'win32' }, async () => {
  const java21 = path.join(home, 'java21');
  const java25 = path.join(home, 'java25');
  await fs.writeFile(java21, '#!/bin/sh\necho \'openjdk version "21.0.8"\' >&2\n', { mode: 0o755 });
  await fs.writeFile(java25, '#!/bin/sh\necho \'openjdk version "25.0.1"\' >&2\n', { mode: 0o755 });
  await saveVersionJson({ id: '26.4-pre-3', javaVersion: { majorVersion: 25 }, mainClass: 'example.Main', libraries: [], arguments: { game: [], jvm: [] } });
  const opts = { versionId: '26.4-pre-3', account: { username: 'Steve', uuid: '1234', type: 'offline' } };
  await assert.rejects(buildCommand({ ...opts, preset: { javaPath: java21 } }), /нужна Java 25.*Java 21/);
  assert.equal((await buildCommand({ ...opts, preset: { javaPath: java25 } })).command, java25);
  state.settings.javaPath = java21;
  assert.notEqual(findJava(99)?.major, 21);
});

test('installer falls back to JDK, verifies checksum and deletes temporary archive', async () => {
  const data = Buffer.from('archive test');
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  const seen = [];
  const fetchImpl = async url => {
    seen.push(url);
    if (url.includes('image_type=jre')) return new Response('', { status: 404 });
    if (url.includes('image_type=jdk')) return Response.json([{ binary: { package: { link: 'https://github.com/test/archive', checksum: sha, size: data.length } } }]);
    return new Response(data);
  };
  const result = await installTemurin(25, { fetchImpl, uploadsDir: home, extract: async file => ({ content: await fs.readFile(file, 'utf8') }) });
  assert.equal(result.content, data.toString());
  assert.equal(seen.length, 3);
  assert.equal((await fs.readdir(home)).filter(n => n.endsWith('.download')).length, 0);
  await assert.rejects(installTemurin(25, { uploadsDir: home, fetchImpl: async url => url.includes('api.adoptium.net') ? Response.json([{ binary: { package: { link: 'https://github.com/test/archive', checksum: '0'.repeat(64) } } }]) : new Response(data), extract: () => { throw Error('must not extract'); } }), /Контрольная сумма/);
  assert.equal((await fs.readdir(home)).filter(n => n.endsWith('.download')).length, 0);
});

test('desktop server requires a session and rejects foreign origins', async () => {
  const proc = spawn(process.execPath, ['--input-type=module', '-e', `const {serverReady}=await import('./server/index.js');const {url}=await serverReady;console.log('READY '+url);`], {
    cwd: process.cwd(), env: { ...process.env, AL_DESKTOP: '1', AL_DESKTOP_TOKEN: 'secret-token', ALTERNATE_LAUNCHER_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let text = '';
  const url = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('server timeout: ' + text)), 20000);
    proc.stdout.on('data', b => { text += b; const m = /READY (http:\/\/\S+)/.exec(text); if (m) { clearTimeout(timeout); resolve(m[1]); } });
    proc.on('exit', code => { clearTimeout(timeout); reject(new Error('server exited ' + code)); });
  });
  try {
    assert.equal((await fetch(url + 'api/health')).status, 403);
    assert.equal((await fetch(url + 'api/health', { headers: { cookie: 'al_session=secret-token' } })).status, 200);
    assert.equal((await fetch(url + 'api/health', { headers: { cookie: 'al_session=secret-token', origin: 'https://evil.test' } })).status, 403);
  } finally { proc.kill(); await once(proc, 'exit').catch(() => {}); }
});
