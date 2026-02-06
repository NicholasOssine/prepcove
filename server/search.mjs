import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parsePgn } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import { OPENINGS } from './openings.mjs';

export const INDEX_VERSION = 2;
const DEPTH = 24;
const POSITION_DEPTH = 14;
const MAX_POSITIONS = 3000;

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

function indexNames(data) {
  const names = new Map();
  for (const chapter of data.chapters) {
    const name = [...new Set(wordsOf(`${chapter.title ?? ''} ${chapter.subtitle ?? ''} ${chapter.group ?? ''}`))].join(' ').slice(0, 200);
    if (name) names.set(name, (names.get(name) ?? 0) + 1);
  }
  return { names: [...names].sort((a, b) => b[1] - a[1]), entries: data.chapters.length };
}
export const namesOnly = (data) => ({ openings: {}, positions: {}, sans: {}, ...indexNames(data) });

const pause = () => new Promise((go) => { setTimeout(go, 0); });

export async function indexCollection(data) {
  const openings = new Map(), positions = new Map(), sans = new Map();
  let read = 0, since = Date.now();
  const into = (total, part, lines) => { for (const [key, count] of part) total.set(key, (total.get(key) ?? 0) + Math.min(1, count / lines)); };
  for (const chapter of data.chapters) {
    try {
      if (readEntry(chapter.pgn ?? '', (o, p, s, lines) => { into(openings, o, lines); into(positions, p, lines); into(sans, s, lines); })) read++;
    } catch {}
    if (Date.now() - since > 12) { await pause(); since = Date.now(); }
  }
  const shares = (map, limit = Infinity) => Object.fromEntries([...map].sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([key, sum]) => [key, Math.max(.001, Math.round(sum / Math.max(1, read) * 1000) / 1000)]));
  return {
    openings: shares(openings), positions: shares(positions, MAX_POSITIONS), sans: shares(sans, 800),
    ...indexNames(data),
  };
}

const MOVE = /^(?:[nbrqk]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[nbrq])?|[o0]-[o0](?:-[o0])?)[+#]?[!?]*$/i;
const OPTIONAL = new Set(['the', 'a', 'an', 'as', 'for', 'in', 'of', 'on', 'to', 'with', 'and', 'or', 'vs', 'versus', 'against', 'my', 'best',
  'repertoire', 'repertoires', 'opening', 'openings', 'defense', 'defenses', 'variation', 'variations', 'line', 'lines', 'main', 'game', 'games',
  'collection', 'course', 'study', 'chess', 'theory', 'complete', 'full', 'play', 'playing']);

function spellings(token) {
  const bare = token.replace(/[+#!?]+$/, '');
  if (/^[o0]-/i.test(bare)) return [bare.replace(/[o0]/gi, 'O')];
  const upper = bare[0].toUpperCase() + bare.slice(1);
  return /^[nrqk]/.test(bare) ? [upper] : /^b/.test(bare) && bare.length > 2 ? [bare, upper] : [bare];
}

export function parseQuery(text) {
  const moves = [], words = [];
  const cleaned = String(text).replace(/(\d+)\s*\.+\s*/g, ' ');
  for (const token of cleaned.split(/[\s,;/]+/).filter(Boolean)) {
    if (MOVE.test(token)) moves.push(spellings(token));
    else words.push(...wordsOf(token));
  }
  let position = '';
  if (moves.length) {
    const board = Chess.default();
    const legal = moves.every((ways) => {
      for (const way of ways) {
        const move = parseSan(board, way);
        if (move) { board.play(move); return true; }
      }
      return false;
    });
    if (legal) position = keyOf(board);
  }
  const needed = words.filter((word) => !OPTIONAL.has(word));
  return {
    moves, position, side: position ? (moves.length % 2 ? 'white' : 'black') : '',
    needed: needed.length || moves.length ? needed : words,
    optional: needed.length || moves.length ? words.filter((word) => OPTIONAL.has(word)) : [],
    phrase: words.join(' '), empty: !moves.length && !words.length,
  };
}

function near(a, b) {
  const allowed = a.length >= 9 ? 2 : a.length >= 5 ? 1 : 0;
  if (!allowed || a[0] !== b[0] || Math.abs(a.length - b.length) > allowed) return false;
  let before = [], row = Array.from({ length: b.length + 1 }, (_, n) => n);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    if (Math.min(...next) > allowed) return false;
    before = row; row = next;
  }
  return row[b.length] <= allowed;
}
function closeness(word, target) {
  if (word === target) return 1;
  if (word.length >= 2 && target.startsWith(word)) return .85;
  if (word.length >= 4 && target.includes(word)) return .6;
  return near(word, target) ? .55 : 0;
}
