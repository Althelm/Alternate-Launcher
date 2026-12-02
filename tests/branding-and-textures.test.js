import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
test('new branding is derived from the supplied PDF and used in the shell', () => {
  const html = read('public/index.html'), home = read('public/js/views/home.js');
  assert.match(html, /src="\/assets\/logo\.svg"/);
  assert.match(home, /class="game-stage"/);
  assert.match(read('public/css/style.css'), /assets\/hero\.jpg/);
  assert.match(read('public/css/style.css'), /#fe3b00/i);
  assert.match(read('server/store.js'), /#fe3b00/i);
  assert.ok(read('scripts/logo-paths.json').includes('mark'));
  assert.match(read('desktop/main.js'), /splash\.html/);
});
