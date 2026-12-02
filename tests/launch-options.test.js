import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { patchOptions } from '../server/launch.js';

test('fullscreen can be enabled on first launch and disabled later', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'launch-options-'));
  try {
    const game = path.join(dir, 'new-game');
    await patchOptions(game, { fullscreen: 'true' });
    assert.match(await readFile(path.join(game, 'options.txt'), 'utf8'), /^fullscreen:true$/m);
    await patchOptions(game, { fullscreen: 'false' });
    assert.match(await readFile(path.join(game, 'options.txt'), 'utf8'), /^fullscreen:false$/m);
    assert.equal((await readFile(path.join(game, 'options.txt'), 'utf8')).match(/fullscreen:/g).length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
