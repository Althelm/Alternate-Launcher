import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('pixel tiles fill their viewBox without transparent gaps', () => {
  for (const [name, width, height] of [['blue-stone', 16, 16], ['blue-trim', 16, 4]]) {
    const svg = read(`public/assets/textures/${name}.svg`);
    assert.match(svg, new RegExp(`viewBox=['"]0 0 ${width} ${height}['"]`));
    const pixels = [...svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="1" height="1" fill="#[\da-f]+"\/>/gi)];
    assert.equal(pixels.length, width * height);
    const coords = new Set(pixels.map(([, x, y]) => `${x},${y}`));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) assert.ok(coords.has(`${x},${y}`), `${name} missing ${x},${y}`);
    }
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
