import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chessops/chess';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen';
import { parsePgn } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';

const WIDTH = 1200, HEIGHT = 630;
const FONT = 'PrepCove Card';
const COVERS = ['#2f6df6', '#e0484d', '#f0a020', '#1f9d63', '#8b5cf6', '#e5559b', '#14a3a3', '#5f7186'];
const SAMPLE = 80, PGN_START = 20_000, MAX_PLIES = 12, MIN_PLIES = 6;

function opening(pgn) {
  const game = parsePgn(pgn.slice(0, PGN_START))[0];
  if (!game) return null;
  const sans = [];
  for (const node of game.moves.mainline()) if (sans.push(node.san) >= MAX_PLIES) break;
  const start = game.headers.get('FEN') || INITIAL_FEN;
  return start === INITIAL_FEN && !sans.length ? null : { start, sans };
}

export function previewFen(chapters) {
  const lines = chapters.slice(0, SAMPLE).flatMap((chapter) => {
    try { return opening(chapter.pgn ?? '') ?? []; } catch { return []; }
  });
  const most = (values) => {
    const counts = new Map();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0];
  };
  if (!lines.length) return INITIAL_FEN;
  const [start] = most(lines.map((line) => line.start));
  const setup = parseFen(start);
  const position = setup.isOk ? Chess.fromSetup(setup.value) : null;
  if (!position?.isOk) return INITIAL_FEN;
  const board = position.value;
  if (start !== INITIAL_FEN) return makeFen(board.toSetup());
  let together = lines.filter((line) => line.start === start);
  const all = together.length;
  for (let ply = 0; ply < MAX_PLIES; ply++) {
    const next = together.filter((line) => line.sans[ply]);
    if (!next.length) break;
    const [san, count] = most(next.map((line) => line.sans[ply]));
    if (ply >= MIN_PLIES && count * 2 < all) break;
    const move = parseSan(board, san);
    if (!move) break;
    makeSanAndPlay(board, move);
    together = next.filter((line) => line.sans[ply] === san);
  }
  return makeFen(board.toSetup());
}

let pieces;
function pieceImages() {
  if (pieces) return pieces;
  const css = readFileSync(createRequire(import.meta.url).resolve('chessground/assets/chessground.cburnett.css'), 'utf8');
  pieces = {};
  for (const [, role, colour, image] of css.matchAll(/piece\.(\w+)\.(white|black)\s*\{\s*background-image:\s*url\(['"]?(data:image\/svg\+xml;base64,[^'")]+)/g)) {
    const letter = role === 'knight' ? 'n' : role[0];
    pieces[colour === 'white' ? letter.toUpperCase() : letter] = image;
  }
  return pieces;
}

function boardSvg(fen, black, x, y, size) {
  const square = size / 8;
  const images = pieceImages();
  let out = `<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="#fff"/>`;
  for (let i = 0; i < 64; i++) if ((i + (i >> 3)) % 2) out += `<rect x="${x + (i % 8) * square}" y="${y + (i >> 3) * square}" width="${square}" height="${square}" fill="#c3cfe7"/>`;
  fen.split(' ')[0].split('/').forEach((row, rank) => {
    let file = 0;
    for (const letter of row) {
      if (/\d/.test(letter)) { file += Number(letter); continue; }
      if (!images[letter]) continue;
      const column = black ? 7 - file : file, line = black ? 7 - rank : rank;
      out += `<image x="${x + column * square}" y="${y + line * square}" width="${square}" height="${square}" href="${images[letter]}"/>`;
      file++;
    }
  });
  return out + `<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="none" stroke="#a6a6a6" stroke-width="2"/>`;
}

const xml = (text) => String(text).replace(/[\u0000-\u001f\u007f\ufffe\uffff]/g, ' ').replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const mark = (x, y, size, fill, wave) => `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 36 36"><path fill="${fill}" d="M6 23.5c4.7-1.1 7.1-5.6 8.6-11.8 4.1 4.1 8.6 6.2 15.4 6.3-2.9 7.2-8.2 11-15.2 11C10.9 29 7.9 27.2 6 23.5Z"/><path fill="none" stroke="${wave}" stroke-width="1.5" stroke-linecap="round" d="M8 19.5c4.4.2 7.8 2 10.1 5.3"/></svg>`;

const options = {
  font: {
    fontFiles: ['bold', 'medium'].map((name) => fileURLToPath(new URL(`./fonts/card-${name}.ttf`, import.meta.url))),
    loadSystemFonts: false, defaultFontFamily: FONT,
  },
};

const WIDTHS = JSON.parse(readFileSync(new URL('./fonts/card-bold-widths.json', import.meta.url), 'utf8'));

export function wrap(text, size, width, most) {
  const widthOf = (word) => [...word].reduce((sum, letter) => sum + (WIDTHS[letter] ?? 1000), 0) * size / 1000;
  const cut = (word) => {
    let short = [...word];
    while (short.length > 1 && widthOf(short.join('') + '…') > width) short = short.slice(0, -1);
    return short.join('') + '…';
  };
  const lines = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1);
    if (last && widthOf(`${last} ${word}`) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else if (lines.length === most) { lines[most - 1] = cut(`${last} ${word}`); break; }
    else lines.push(widthOf(word) > width ? cut(word) : word);
  }
  return lines;
}

export async function drawCard({ title, lines = [], fen, black = false, cover = 0 }) {
  const { Resvg, renderAsync } = await import('@resvg/resvg-js');
  const text = title.slice(0, 160);
  let size = 68, rows = wrap(text, size, 500, 3);
  for (const smaller of [56, 46]) {
    if (!rows.some((row) => row.endsWith('…'))) break;
    size = smaller;
    rows = wrap(text, size, 500, smaller === 46 ? 5 : 4);
  }
  const top = 178 + size * .8;
  const after = top + (rows.length - 1) * size * 1.12 + 56;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="${FONT}">
<rect width="${WIDTH}" height="${HEIGHT}" fill="#fff"/><rect width="14" height="${HEIGHT}" fill="${COVERS[cover] ?? COVERS[0]}"/>
${mark(56, 50, 64, COVERS[cover] ?? COVERS[0], '#fff')}<text x="130" y="95" font-weight="700" font-size="36">PrepCove</text>
${rows.map((row, index) => `<text x="64" y="${top + index * size * 1.12}" font-weight="700" font-size="${size}">${xml(row)}</text>`).join('')}
${lines.map((line, index) => `<text x="64" y="${after + index * 42}" font-size="30" fill="#454545">${xml(line)}</text>`).join('')}
${boardSvg(fen, black, 608, 43, 544)}</svg>`;
  return Buffer.from((await renderAsync(svg, options)).asPng());
}
