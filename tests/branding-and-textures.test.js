import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('refined textures have a full base and are referenced by the interface', () => {
  for (const name of ['blue-stone', 'blue-trim']) {
    const svg = read(`public/assets/textures/${name}.svg`);
    assert.match(svg, /viewBox="0 0 128 (?:128|8)"/);
    assert.match(svg, /<rect width="128" height="(?:128|8)" fill=/);
  }
  const css = read('public/css/style.css');
  assert.match(css, /url\(["']?\/assets\/textures\/blue-stone\.svg/);
  assert.match(css, /url\(["']?\/assets\/textures\/blue-trim\.svg/);
});

test('shell uses the emblem and home uses the full logo', () => {
  const html = read('public/index.html');
  const home = read('public/js/views/home.js');
  assert.match(html, /src="\/assets\/logo-mark\.svg"/);
  assert.doesNotMatch(html, /src="\/assets\/logo(?:-full)?\.svg"/);
  assert.match(home, /src="\/assets\/logo\.svg"/);
});

test('logos are unframed and the main accent is blue', () => {
  const css = read('public/css/style.css');
  for (const selector of ['logo-img', 'hero-logo']) {
    const block = css.match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`))?.[1];
    assert.ok(block, `missing .${selector}`);
    assert.doesNotMatch(block, /\b(?:border|background|box-shadow)\s*:/);
  }
  assert.match(css, /--brand:\s*#0076b5/i);
});
