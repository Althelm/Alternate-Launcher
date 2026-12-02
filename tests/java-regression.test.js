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

test('Mojang runtime verifies files, reports progress and installs atomically', async () => {
  const { installMojangJava } = await import('../server/mojang-java.js');
  const tmp = path.join(home, 'mojang-tmp'); const javaDir = path.join(home, 'mojang-java');
  const binName = process.platform === 'win32' ? 'java.exe' : 'java';
  const bytes = Buffer.from('fake binary');
  const fileHash = crypto.createHash('sha1').update(bytes).digest('hex');
  const manifest = Buffer.from(JSON.stringify({ files: {
    bin: { type: 'directory' },
    [`bin/${binName}`]: { type: 'file', executable: true, downloads: { raw: { url: 'https://piston-data.mojang.com/file', size: bytes.length, sha1: fileHash } } },
  } }));
  const manifestHash = crypto.createHash('sha1').update(manifest).digest('hex');
  const index = { 'windows-x64': { 'java-runtime-epsilon': [{ manifest: { url: 'https://piston-meta.mojang.com/manifest', sha1: manifestHash, size: manifest.length } }] } };
  const mock = async url => url.endsWith('/all.json') ? Response.json(index) : url.endsWith('/manifest') ? new Response(manifest) : new Response(bytes);
  const progress = [];
  const options = { platform: 'win32', arch: 'x64', fetchImpl: mock, tmpDir: tmp, javaDir, validate: () => 25, onProgress: p => progress.push(p) };
  const result = await installMojangJava(25, options);
  assert.equal(result.major, 25);
  assert.equal(await fs.readFile(result.path, 'utf8'), 'fake binary');
  assert.ok(progress.some(p => p.doneCount === 1 && p.doneBytes === bytes.length));
  assert.deepEqual(await fs.readdir(tmp), []);
  await assert.rejects(installMojangJava(25, { ...options, fetchImpl: async url => url.endsWith('/file') ? new Response(Buffer.from('tampered!!!')) : mock(url) }), /Контрольная сумма|размер/);
  assert.deepEqual(await fs.readdir(tmp), []);
});

test('installer falls back when Mojang is unreachable and never accepts invalid archive', async () => {
  const { installJava } = await import('../server/mojang-java.js');
  const data = Buffer.from('temurin');
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  const sources = [];
  const fetchImpl = async url => {
    sources.push(url);
    if (url.includes('mojang.com')) throw new TypeError('fetch failed');
    if (url.includes('api.adoptium.net')) return Response.json([{ binary: { package: { link: 'https://github.com/test/archive', checksum: hash, size: data.length } } }]);
    return new Response(data);
  };
  const result = await installJava(25, { fetchImpl, uploadsDir: home, extract: async file => ({ major: 25, content: await fs.readFile(file, 'utf8') }) });
  assert.equal(result.source, 'Temurin');
  assert.equal(result.content, 'temurin');
  assert.ok(sources.some(s => s.includes('mojang.com')));
  assert.ok(sources.some(s => s.includes('api.adoptium.net')));
});

test('Mojang manifest path traversal is rejected before writing', async () => {
  const { installMojangJava } = await import('../server/mojang-java.js');
  const payload = Buffer.from(JSON.stringify({ files: { '../escape': { type: 'directory' } } }));
  const manifest = { url: 'https://piston-meta.mojang.com/manifest', sha1: crypto.createHash('sha1').update(payload).digest('hex'), size: payload.length };
  const fetchImpl = async url => url.endsWith('/all.json') ? Response.json({ 'windows-x64': { 'java-runtime-epsilon': [{ manifest }] } }) : new Response(payload);
  await assert.rejects(installMojangJava(25, { fetchImpl, platform: 'win32', arch: 'x64', tmpDir: home }), /путь/);
});
