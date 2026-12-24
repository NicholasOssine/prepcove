import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parsePgn } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import { OPENINGS } from './openings.mjs';
import { linesIn } from './tags.mjs';

export const INDEX_VERSION = 3;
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
const openingSide = OPENINGS.map(({ moves }) => moves.length % 2 ? 'white' : 'black');

function readEntry(pgn, add) {
  const game = parsePgn(pgn)[0];
  if (!game || !game.moves.children.length) return false;
  if (game.headers.get('FEN') || game.headers.get('SetUp') === '1') return false;
  const lookup = named();
  const openings = new Map(), positions = new Map(), sans = new Map();
  const ends = { white: 0, black: 0 };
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
    if (!lines && depth && depth < DEPTH) ends[depth % 2 ? 'white' : 'black']++;
    lines ||= 1;
    for (const index of own) more(openings, index, lines);
    if (depth && depth <= POSITION_DEPTH) more(positions, key, lines);
    return lines;
  };
  const total = walk(game.moves, Chess.default(), 0, new Set(), new Set(), new Set(), '');
  const declared = game.headers.get('Orientation')?.trim().toLowerCase();
  const side = declared === 'white' || declared === 'black' ? declared
    : ends.white > ends.black ? 'white' : ends.black > ends.white ? 'black' : '';
  add(openings, positions, sans, total, side);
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
  let read = 0, lines = 0, since = Date.now();
  const sides = { white: 0, black: 0 };
  const into = (total, part, lines) => { for (const [key, count] of part) total.set(key, (total.get(key) ?? 0) + Math.min(1, count / lines)); };
  for (const chapter of data.chapters) {
    try {
      lines += linesIn(chapter.pgn ?? '');
      if (readEntry(chapter.pgn ?? '', (o, p, s, lines, side) => {
        into(openings, o, lines); into(positions, p, lines); into(sans, s, lines);
        if (side) sides[side]++;
      })) read++;
    } catch {}
    if (Date.now() - since > 12) { await pause(); since = Date.now(); }
  }
  const shares = (map, limit = Infinity) => Object.fromEntries([...map].sort((a, b) => b[1] - a[1]).slice(0, limit)
    .map(([key, sum]) => [key, Math.max(.001, Math.round(sum / Math.max(1, read) * 1000) / 1000)]));
  return {
    openings: shares(openings), positions: shares(positions, MAX_POSITIONS), sans: shares(sans, 800),
    ...indexNames(data), lines,
    sides,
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
const best = (word, targets) => { let top = 0; for (const target of targets) { top = Math.max(top, closeness(word, target)); if (top === 1) break; } return top; };

const sideFactor = (row, side) => !side ? 1 : row.side === side ? 1.4 : row.side === 'both' ? 1.15 : 1;

export function relevance(query, row, index, loose = false) {
  const title = wordsOf(row.title), opening = wordsOf(row.opening), author = wordsOf(`${row.author} ${row.author_handle ?? ''}`);
  const tags = wordsOf(row.tags ?? '');
  const typed = [[title, 6], [opening, 5], [tags, 5], [author, 4]];
  const typedScore = (term) => Math.max(term === row.side ? 3 : 0, ...typed.map(([words, weight]) => best(term, words) * weight));
  const scoreAll = (terms) => {
    const together = terms.length > 1 && openingWords.some((words) => terms.every((term) => words.includes(term)));
    const base = terms.map(together ? () => 0 : typedScore);
    let top = base, topHits = base.filter(Boolean).length, topSum = base.reduce((sum, value) => sum + value, 0);
    const offer = (close, weight) => {
      const merged = base.map((value, n) => Math.max(value, close[n] * weight));
      const hits = merged.filter(Boolean).length, sum = merged.reduce((all, value) => all + value, 0);
      if (hits > topHits || (hits === topHits && sum > topSum)) { top = merged; topHits = hits; topSum = sum; }
    };
    if (together) for (const [words, weight] of typed) offer(terms.map((term) => best(term, words)), weight);
    if (!index || !terms.length) return top;
    for (const [id, share] of Object.entries(index.openings)) {
      const close = terms.map((term) => best(term, openingWords[id]));
      if (close.some(Boolean)) offer(close, 5 * (.25 + .75 * share) * sideFactor(row, openingSide[id]));
    }
    const same = new Map();
    for (const [name, count] of index.names) {
      const targets = name.split(' ');
      let close = terms.map((term) => best(term, targets));
      if (!close.some(Boolean)) continue;
      if (targets.length > 1 && targets.every((word) => terms.includes(word))) close = close.map((value) => value || .5);
      const key = close.map((value) => value ? 1 : 0).join('');
      const known = same.get(key);
      if (known) { known.count += count; known.close = known.close.map((value, n) => Math.max(value, close[n])); }
      else same.set(key, { count, close });
    }
    for (const { count, close } of same.values()) offer(close, 4 * (.35 + .65 * Math.min(1, count / Math.max(1, index.entries))));
    return top;
  };
  const parts = scoreAll(query.needed);
  if (query.moves.length) {
    const written = [...title, ...opening, ...tags];
    let score = 0;
    if (index && query.position) score = 6 * (.2 + .8 * (index.positions[query.position] ?? 0)) * Number(query.position in index.positions) * sideFactor(row, query.side);
    if (index && (!query.position || (loose && query.moves.length > 1))) {
      const shares = query.moves.map((ways) => Math.max(...ways.map((way) => index.sans[way] ?? 0)));
      if (shares.every(Boolean)) score = Math.max(score, 5 * (.2 + .8 * Math.min(...shares)) * (query.position ? .5 : 1));
    }
    if (query.moves.every((ways) => written.includes(ways[0].toLowerCase()))) score = Math.max(score, 5 * sideFactor(row, query.side));
    parts.push(score);
  }
  const hits = parts.filter(Boolean).length;
  if (hits < (loose ? Math.ceil(parts.length * 2 / 3) : parts.length) || !hits) return 0;
  let score = parts.reduce((sum, part) => sum + part, 0) / parts.length;
  for (const term of query.optional) score += Math.min(.4, scoreAll([term])[0] / 10);
  if (query.phrase) {
    const names = [title.join(' '), opening.join(' '), ...(row.tags ?? '').split('\n').map((tag) => wordsOf(tag).join(' ')).filter(Boolean)];
    if (names.includes(query.phrase)) score += 3;
    else if (names.some((name) => name.startsWith(query.phrase))) score += 1.5;
  }
  return score;
}

export function searchRows(text, rows, indexOf) {
  const query = parseQuery(text);
  if (query.empty) return rows.map((row) => ({ row, match: 0 }));
  for (const loose of [false, true]) {
    const found = rows.map((row) => ({ row, match: relevance(query, row, indexOf(row.id), loose) })).filter(({ match }) => match > 0);
    if (found.length) return found;
  }
  return [];
}
