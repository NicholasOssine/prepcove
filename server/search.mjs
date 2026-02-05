import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parsePgn } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import { OPENINGS } from './openings.mjs';

export const INDEX_VERSION = 2;
const DEPTH = 24;
const POSITION_DEPTH = 14;

const keyOf = (position) => makeFen(position.toSetup()).split(' ').slice(0, 2).join(' ');

export const plain = (text) => String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f'’`]/g, '').toLowerCase()
  .replace(/defence/g, 'defense').replace(/centre/g, 'center');
const wordsOf = (text) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

let book;
function named() {
  if (book) return book;
  book = new Map();
  OPENINGS.forEach(({ moves }, index) => {
    const position = Chess.default();
    for (const san of moves) {
      const move = parseSan(position, san);
      if (!move) throw new Error(`Opening table: ${san} is not legal in ${moves.join(' ')}`);
      position.play(move);
    }
    const key = keyOf(position);
    book.set(key, [...(book.get(key) ?? []), index]);
  });
  return book;
}
const EXTRA = 4;
const setLines = OPENINGS.flatMap(({ moves }, index) => moves.length < 8 ? [] : [{ index, length: moves.length, needs: moves.map((san, ply) => (ply % 2 ? 'b' : 'w') + san) }]);
const openingWords = OPENINGS.map(({ name, also }) => wordsOf(`${name} ${also}`));

function readEntry(pgn, add) {
  const game = parsePgn(pgn)[0];
  if (!game || !game.moves.children.length) return false;
  if (game.headers.get('FEN') || game.headers.get('SetUp') === '1') return false;
  const lookup = named();
  const openings = new Map(), positions = new Map(), sans = new Map();
  const more = (map, key, lines) => map.set(key, (map.get(key) ?? 0) + lines);
  const walk = (node, position, depth, playedAbove, namesAbove, movesAbove, last) => {
    let here = namesAbove, own = [], key;
    if (depth) {
      key = keyOf(position);
      own = (lookup.get(key) ?? []).filter((index) => !namesAbove.has(index));
      for (const { index, length, needs } of setLines) {
        if (depth < length || depth > length + EXTRA || !needs.includes(last) || namesAbove.has(index) || own.includes(index)) continue;
        if (needs.every((move) => movesAbove.has(move))) own.push(index);
      }
      if (own.length) here = new Set([...namesAbove, ...own]);
    }
    let lines = 0;
    if (depth < DEPTH) {
      for (const child of node.children) {
        const move = parseSan(position, child.data.san);
        if (!move) continue;
        const next = position.clone();
        const san = makeSanAndPlay(next, move).replace(/[+#]/g, '');
        const fresh = !playedAbove.has(san);
        const played = (depth % 2 ? 'b' : 'w') + san;
        const count = walk(child, next, depth + 1, fresh ? new Set(playedAbove).add(san) : playedAbove, here, new Set(movesAbove).add(played), played);
        if (fresh) more(sans, san, count);
        lines += count;
      }
    }
    lines ||= 1;
    for (const index of own) more(openings, index, lines);
    if (depth && depth <= POSITION_DEPTH) more(positions, key, lines);
    return lines;
  };
  const total = walk(game.moves, Chess.default(), 0, new Set(), new Set(), new Set(), '');
  add(openings, positions, sans, total);
  return true;
}
