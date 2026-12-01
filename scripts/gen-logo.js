// Генерирует public/assets/logo.svg и logo-mark.svg из точной геометрии исходного PNG.
// Координаты восстановлены попиксельным сканом ALTlauncher.png (фон #00A9FE, сгиб #BAE6FC).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'assets');
fs.mkdirSync(OUT, { recursive: true });

const WHITE = '#FFFFFF';
const PALE = '#BAE6FC';

// ---------- Знак «A» ----------
function markPaths() {
  return `
  <!-- основной диагональный штрих -->
  <path fill="${WHITE}" d="M139 0 H203 L65 240 H0 Z"/>
  <!-- сгиб: светло-голубой треугольник -->
  <path fill="${PALE}" d="M203 0 L243 141 H193 L164 67 Z"/>
  <!-- сгиб: лепесток снизу -->
  <path fill="${PALE}" d="M244 141 H277 V174 H244 Z"/>
  <!-- кончик сгиба (белый, смотрит вниз) -->
  <path fill="${WHITE}" d="M193 141 H224 L200 166 Z"/>
  <!-- квадрат-нога правой части -->
  <path fill="${WHITE}" d="M197 176 H242 V220 H197 Z"/>`;
}

// ---------- ALTERNATE: тяжёлый гротеск, ручные контуры ----------
// базовая линия y=112, верх y=22, вес штриха 24
function alternatePaths() {
  const shapes = [];

  const A = (x) => [
    `M${x} 112 L${x + 24} 22 L${x + 54} 22 L${x + 78} 112 L${x + 53} 112 L${x + 48} 94 L${x + 30} 94 L${x + 25} 112 Z`,
    `M${x + 32} 42 L${x + 46} 42 L${x + 49} 76 L${x + 29} 76 Z`,
  ];
  const L = (x) => [`M${x} 22 H${x + 24} V88 H${x + 64} V112 H${x} Z`];
  const T = (x) => [`M${x} 22 H${x + 78} V46 H${x + 51} V112 H${x + 27} V46 H${x} Z`];
  const E = (x) => [`M${x} 22 H${x + 70} V46 H${x + 24} V55 H${x + 62} V79 H${x + 24} V88 H${x + 70} V112 H${x} Z`];
  const R = (x) => [
    `M${x} 22 H${x + 74} V80 H${x + 24} V112 H${x} Z`,
    `M${x + 24} 46 H${x + 50} V64 H${x + 24} Z`,
    `M${x + 42} 80 H${x + 66} L${x + 76} 112 H${x + 50} Z`,
  ];
  const N = (x) => [`M${x} 22 H${x + 24} L${x + 54} 72 V22 H${x + 78} V112 H${x + 54} L${x + 24} 62 V112 H${x} Z`];

  shapes.push(...A(321), ...L(417), ...T(499), ...E(595), ...R(683), ...N(777), ...A(873), ...T(969), ...E(1065));
  return shapes.map((d) => `\n  <path fill="${WHITE}" fill-rule="evenodd" d="${d}"/>`).join('');
}

// ---------- «Launcher»: пиксельный шрифт, матрицы ----------
const P = 8.4;          // размер пикселя
const ROW0 = 144;       // верх строки ascender
const X0 = 321;         // левый край надписи
const GLYPHS = {
  L: { cols: 4, startRow: 0, rows: ['1000', '1000', '1000', '1000', '1000', '1000', '1111'] },
  a: { cols: 5, startRow: 2, rows: ['01110', '00001', '01111', '10001', '01111'] },
  u: { cols: 5, startRow: 2, rows: ['10001', '10001', '10001', '10001', '01110'] },
  n: { cols: 5, startRow: 2, rows: ['11110', '10001', '10001', '10001', '10001'] },
  c: { cols: 5, startRow: 2, rows: ['01111', '10000', '10000', '10000', '01111'] },
  h: { cols: 5, startRow: 0, rows: ['10000', '10000', '11110', '10001', '10001', '10001', '10001'] },
  e: { cols: 5, startRow: 2, rows: ['01110', '10001', '11111', '10000', '01111'] },
  r: { cols: 4, startRow: 2, rows: ['1110', '1001', '1000', '1000', '1000'] },
};

function launcherPaths() {
  const gap = 3.5; // колонки между буквами
  let x = X0;
  let out = '';
  const word = ['L', 'a', 'u', 'n', 'c', 'h', 'e', 'r'];
  for (const ch of word) {
    const g = GLYPHS[ch];
    g.rows.forEach((row, ri) => {
      [...row].forEach((bit, ci) => {
        if (bit === '1') {
          const rx = (x + ci * P).toFixed(1);
          const ry = (ROW0 + (g.startRow + ri) * P).toFixed(1);
          out += `\n  <rect fill="${WHITE}" x="${rx}" y="${ry}" width="${P}" height="${P}"/>`;
        }
      });
    });
    x += (g.cols + gap) * P;
  }
  // фирменный «тик» после Launcher
  out += `\n  <rect fill="${WHITE}" x="${x.toFixed(1)}" y="${ROW0 + P}" width="${P}" height="${P}"/>`;
  return out;
}

const markSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 278 240" role="img" aria-label="Alternate Launcher">
  <title>Alternate Launcher</title>${markPaths()}
</svg>
`;

const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1143 240" role="img" aria-label="Alternate Launcher">
  <title>Alternate Launcher</title>${markPaths()}
  <!-- ALTERNATE -->${alternatePaths()}
  <!-- Launcher (пиксельный) -->${launcherPaths()}
</svg>
`;

fs.writeFileSync(path.join(OUT, 'logo-mark.svg'), markSvg);
fs.writeFileSync(path.join(OUT, 'logo.svg'), logoSvg);
console.log('logo.svg + logo-mark.svg записаны');
