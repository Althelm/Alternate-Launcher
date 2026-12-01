// Пиксельные SVG-иконки (16×16, crispEdges) — отрисованы вручную, без растра.
// Используются в плитках, сетке версий и карточках для стилистики Minecraft.
import { ic } from './icons.js';

const PAL = {
  grass: { g: '#79c05a', G: '#5e9e3e', d: '#8b5e3c', D: '#6e452c', l: '#a97a50', m: '#57391f' },
  craft: { w: '#b07a3f', k: '#6e452c', l: '#c99555', s: '#8a5a30' },
  stone: { s: '#7d7d7d', m: '#5f5f5f', h: '#9a9a9a' },
  store: { R: '#e2513f', W: '#f5f0e6', k: '#3d2717', t: '#c99555', e: '#9ad7ff', D: '#6e452c' },
  chest: { k: '#3d2717', w: '#a06b3c', b: '#7a4e28', g: '#ffd75e' },
  globe: { b: '#3f7fd6', B: '#2f66b8', G: '#5dbb63', D: '#3f8f45', w: '#cfe8ff' },
  server: { k: '#1f2430', M: '#4b5563', L: '#6b7480', g: '#3ddc97', a: '#ffc53d' },
  diamond: { l: '#a5f3fc', m: '#22d3ee', d: '#0e7490', k: '#164e63' },
  pack: { k: '#5b3a1e', t: '#c98a4b', p: '#e8c27a', d: '#a56a35' },
  book: { k: '#3d4451', s: '#5b6472', w: '#f2f3f5', g: '#9aa4b2' },
  sword: { l: '#d8e8f5', m: '#9fb4c8', d: '#5f7285', h: '#8a5a30', k: '#3d2717', g: '#ffd75e' },
  creeper: { g: '#5dbb63', G: '#3f8f45', k: '#1f2a1f' },
};

// Каждая строка — 16 пикселей; '.' = прозрачно. Короткие строки дополняются.
const PATTERNS = {
  grass: [
    'gggggggggggggggg',
    'gggGggggggGggggg',
    'ggGggggggggggGgg',
    'gggggdggggdgggGg',
    'dDdddddldddddDdd',
    'ddddDdddddlddddD',
    'dldddddDdddddddd',
    'ddddDdddddDddddl',
    'dDddddddddDddddd',
    'ddddldDddddddddd',
    'dDdddddddldddDdd',
    'ddddDdddddDdddld',
    'dlddddDddddDdddd',
    'ddddddldddddddDd',
    'dDddddddDddddldd',
    'DDDDDDDDDDDDDDDD',
  ],
  craft: [
    'kkkkkkkkkkkkkkkk',
    'wwwkwwwkwwwkwwwk',
    'wwwkwwwkwwwkwwwk',
    'wwwkllkwwwkwwwk',
    'wwwkwwwkwwwkwwwk',
    'wwwkwwwkwwwkwwwk',
    'kkkkkkkkkkkkkkkk',
    'llllllllllllllll',
    'wwwwwwwwwwwwwwww',
    'wwwwwwwwwwkkkwww',
    'wwwwwwwwwkwwkwww',
    'kkkkkkkkkkkkkkkk',
    'wwwwwwwwwwwwwwww',
    'wwwwwwwwwwwwwwww',
    'wwwwwwwwwwwwwwww',
    'kkkkkkkkkkkkkkkk',
  ],
  stone: [
    'mmmmmmmmmmmmmmmm',
    'mssssmssssmssssm',
    'mssssmssssmssssm',
    'mshssmssssmssssm',
    'mssssmssssmssshs',
    'mmmmmmmmmmmmmmmm',
    'msssmsssssmssssm',
    'msssmsssssmssssm',
    'msssmssshsmssssm',
    'msssmsssssmssshs',
    'mmmmmmmmmmmmmmmm',
    'msssssmsssssmsss',
    'msssssmsssssmsss',
    'mshsssmsssssmsss',
    'msssssmsssssmssh',
    'mmmmmmmmmmmmmmmm'
  ],
  store: [
    'RWRWRWRWRWRWRWRW',
    'RWRWRWRWRWRWRWRW',
    'RWRWRWRWRWRWRWRW',
    'kkkkkkkkkkkkkkkk',
    'tttttttttttttttt',
    'tkeeeeeeeeeeeekt',
    'tkeeeeeeeeeeeekt',
    'tkeeeeeeeeeeeekt',
    'tkeeeeeeeeeeeekt',
    'tttttttttttttttt',
    'ttttDDDDDDDDtttt',
    'ttttDDDDDDDDtttt',
    'ttttDDDDDDDDtttt',
    'ttttDDDDDDDDtttt',
    'ttttDDDDDDDDtttt',
    'kkkkkkkkkkkkkkkk',
  ],
  chest: [
    'kkkkkkkkkkkkkkkk',
    'kwwwwwwwwwwwwwwk',
    'kwwwwwwwwwwwwwwk',
    'kwwwwwwgwwwwwwwk',
    'kwwwwwwgwwwwwwwk',
    'kwwwwwwgwwwwwwwk',
    'kbbbbbbggbbbbbbk',
    'kbbbbbbggbbbbbbk',
    'kbbbbbbbbbbbbbbk',
    'kbbbbbbbbbbbbbbk',
    'kbbbbbbbbbbbbbbk',
    'kbbbbbbbbbbbbbbk',
    'kbbbbbbbbbbbbbbk',
    'kbbbbbbbbbbbbbbk',
    'kbbbbbbbbbbbbbbk',
    'kkkkkkkkkkkkkkkk',
  ],
  globe: [
    '.....bbbbbb.....',
    '...bbbbbbbbbb...',
    '..bbbbbbbbbbbb..',
    '.bbbbGGbbbbbbbb.',
    '.bbbbGGGbbwwbbb.',
    'bbbbbbGbbwwbbbbb',
    'bbbbbbbbbbDDDDbb',
    'bbbbbbbbbbDDDDDb',
    'bbbbbbbbbbbbDDDD',
    'bbGGGbbbbbbbbbbb',
    'bGGGGbbbbbbbbbbb',
    '.GGGGbbbbbbbbbb.',
    '.bbbbbbbbbbbbbb.',
    '..bbbbbbbbbbbb..',
    '...bbbbbbbbbb...',
    '.....bbbbbb.....'
  ],
  server: [
    'kkkkkkkkkkkkkkkk',
    'kMMMMMMMMMMMMMMk',
    'kMggggMMMMMMMMMk',
    'kMMMMMMMMMMMMMMk',
    'kkkkkkkkkkkkkkkk',
    'kMMMMMMMMMMMMMMk',
    'kMgaagMMMMMMMMMk',
    'kMMMMMMMMMMMMMMk',
    'kkkkkkkkkkkkkkkk',
    'kMLMLMLMLMLMLMLk',
    'kMLMLMLMLMLMLMLk',
    'kMLMLMLMLMLMLMLk',
    'kMLMLMLMLMLMLMLk',
    'kMLMLMLMLMLMLMLk',
    'kMMMMMMMMMMMMMMk',
    'kkkkkkkkkkkkkkkk',
  ],
  diamond: [
    '.....llllll.....',
    '...llllllllll...',
    '..llllllllllll..',
    '.llllllllllllll.',
    'llllllllllllllll',
    'llllllllllllllll',
    '.lllmmmmmmmmlll.',
    '..llmmmddmmmmm..',
    '...lmmdmmmdml...',
    '....lmmddmml....',
    '.....lmdmml.....',
    '......dmml......',
    '......ddmm......',
    '.......dl.......',
    '.......dd.......',
    '........d.......'
  ],
  pack: [
    'kkkkkkkkkkkkkkkk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'kdddddpppddddddk',
    'kttttppppppttttk',
    'kttttppppppttttk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'ktttttpppptttttk',
    'kkkkkkkkkkkkkkkk',
  ],
  book: [
    'kkkkkkkkkkkkkkkk',
    'kssswwwwwwwwwwwk',
    'kssswwwwwwwwwwwk',
    'kssswwgggggggwwk',
    'kssswwwwwwwwwwwk',
    'kssswwwwwwwwwwwk',
    'kssswwgggggggwwk',
    'kssswwwwwwwwwwwk',
    'kssswwwwwwwwwwwk',
    'kssswwgggggggwwk',
    'kssswwwwwwwwwwwk',
    'kssswwwwwwwwwwwk',
    'kssswwgggggggwwk',
    'kssswwwwwwwwwwwk',
    'kssswwwwwwwwwwwk',
    'kkkkkkkkkkkkkkkk'
  ],
  sword: [
    '..........lll...',
    '.........llmmd..',
    '........llmmdk..',
    '.......llmmdkh..',
    '......llmmdkh...',
    '.....llmmdkh....',
    '....llmmdkh.....',
    '...llmmdkh......',
    '..llmmdkh.......',
    '.llmmdkh........',
    'llmmdkh.........',
    'gg..kh..........',
    'gk.hhh..........',
    'kkk.hhh.........',
    '....hhh.........',
    '................'
  ],
  creeper: [
    'gggggggggggggggg',
    'gGGggggggggGGggg',
    'gGGggggggggGGggg',
    'gggggggggggggggg',
    'ggkkkggggggkkkgg',
    'ggkkkggggggkkkgg',
    'gggggggggggggggg',
    'ggggggkkkkgggggg',
    'ggggggkkkkgggggg',
    'gggggkkkkkkggggg',
    'gggggkkkkkkggggg',
    'gggggkkkkkkggggg',
    'ggggggkkkkgggggg',
    'ggggggkkkkgggggg',
    'gggggggggggggggg',
    'gggggggggggggggg'
  ],
};

/**
 * Пиксельная иконка SVG.
 * @param {string} name ключ из PATTERNS
 * @param {number} size размер в px
 */
export function px(name, size = 16) {
  const rows = PATTERNS[name];
  if (!rows) return ic('box', size);
  const pal = PAL[name] || {};
  let rects = '';
  for (let y = 0; y < 16; y++) {
    const row = String(rows[y] || '').padEnd(16, '.').slice(0, 16);
    let x = 0;
    while (x < 16) {
      const c = row[x];
      if (c === '.') { x++; continue; }
      let w = 1;
      while (x + w < 16 && row[x + w] === c) w++;
      const fill = pal[c] || '#ff00ff';
      rects += `<rect x="${x}" y="${y}" width="${w}" height="1" fill="${fill}"/>`;
      x += w;
    }
  }
  return `<svg class="i px" width="${size}" height="${size}" viewBox="0 0 16 16" ` +
    `shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

export function hasPx(name) { return !!PATTERNS[name]; }
