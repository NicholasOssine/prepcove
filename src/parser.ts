import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { isNormal } from 'chessops/types';
import { opposite } from 'chessops/util';
import { FLAG_FORCE_VARIATION, GameTree, promoCode } from './store.js';

export interface GameIndexEntry {
  index: number;
  start: number;
  end: number;
  headers: Record<string, string>;
  title: string;
  subtitle: string;
  hasSetup: boolean;
}

const TAG_RE = /\[\s*(\w+)\s*"((?:[^"\\]|\\.)*)"\s*\]/g;

const EVENT = [0x5b, 0x45, 0x76, 0x65, 0x6e, 0x74];

const isEventTagAt = (b: Uint8Array, i: number): boolean => {
  for (let k = 0; k < EVENT.length; k++) if (b[i + k] !== EVENT[k]) return false;
  const after = b[i + EVENT.length];
  return after === 0x20 || after === 0x09;
};

export function scanGames(bytes: Uint8Array): GameIndexEntry[] {
  const starts: number[] = [];
  const n = bytes.length;

  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const contentStart = i;
  let inBrace = false, inSemi = false, inQuote = false, escaped = false;
  for (; i < n; i++) {
    const c = bytes[i];
    if (inBrace) { if (c === 0x7d) inBrace = false; continue; }
    if (inSemi) { if (c === 0x0a) inSemi = false; continue; }
    if (inQuote) {
      if (escaped) escaped = false;
      else if (c === 0x5c) escaped = true;
      else if (c === 0x22) inQuote = false;
      continue;
    }
    if (c === 0x7b) { inBrace = true; continue; }
    if (c === 0x3b) { inSemi = true; continue; }
    if (c === 0x22) { inQuote = true; continue; }
    if (c === 0x5b && isEventTagAt(bytes, i)) starts.push(i);
  }

  if (!starts.length && n > contentStart) starts.push(contentStart);

  const dec = new TextDecoder('utf-8', { fatal: false });
  const out: GameIndexEntry[] = [];

  for (let g = 0; g < starts.length; g++) {
    const start = starts[g];
    const end = g + 1 < starts.length ? starts[g + 1] : n;
    const head = dec.decode(bytes.subarray(start, Math.min(end, start + 2048)));
    const headers: Record<string, string> = {};
    TAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TAG_RE.exec(head)) !== null) {
      headers[m[1]] = m[2].replace(/\\(.)/g, '$1').replace(/[\uE000-\uF8FF\uFFFD]/g, '').trim();
    }

    const white = headers.White ?? '';
    const black = headers.Black ?? '';
    const title = white && white !== '?' ? white : headers.Event && headers.Event !== '?' ? headers.Event : `Game ${g + 1}`;
    const subtitle = black && black !== '?' ? black : '';

    out.push({
      index: g,
      start,
      end,
      headers,
      title,
      subtitle,
      hasSetup: headers.SetUp === '1' || !!headers.FEN,
    });
  }
  return out;
}

const SP = 0x20, TAB = 0x09, CR = 0x0d, LF = 0x0a;
const LBRACKET = 0x5b;

const isSpace = (c: number) => c === SP || c === TAB || c === CR || c === LF;
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;

const LBRACE = 0x7b, RBRACE = 0x7d, SEMI = 0x3b;

const LPAREN = 0x28, RPAREN = 0x29;

const DOLLAR = 0x24, STAR = 0x2a, DOT = 0x2e;
const DASH = 0x2d, SLASH = 0x2f;
const commentDecoder = new TextDecoder('utf-8', { fatal: false });
const FORCE_VARIATION_TAG = '[%pgnreader_force]';

const isSanChar = (c: number) =>
  (c >= 0x41 && c <= 0x5a) ||
  (c >= 0x61 && c <= 0x7a) ||
  (c >= 0x30 && c <= 0x39) ||
  c === 0x2d || c === 0x3d || c === 0x2b || c === 0x23 ||
  c === 0x21 || c === 0x3f || c === 0x40;

export const FLAG_NULL = 1;

export interface ParseResult {
  tree: GameTree;
  errors: string[];
}

const cleanSan = (s: string): string => s.replace(/[!?+#]+$/, '');

export function parseGame(bytes: Uint8Array, entry: GameIndexEntry): ParseResult {
  const tree = new GameTree(256);
  tree.source = bytes;
  tree.headers = entry.headers;
  tree.startFen = entry.headers.FEN;

  const errors: string[] = [];

  let root: Chess;
  if (tree.startFen) {
    const setup = parseFen(tree.startFen);
    if (!setup.isOk) errors.push('Invalid FEN');
    root = setup.isOk
      ? Chess.fromSetup(setup.value).unwrap(
          (p) => p,
          () => Chess.default(),
        )
      : Chess.default();
  } else {
    root = Chess.default();
  }

  const line: Chess[] = [root];
  let cur = 0;
  const stack: { node: number; savedPos: Chess }[] = [];

  let i = entry.start;
  const end = entry.end;

  while (i < end) {
    while (i < end && isSpace(bytes[i])) i++;
    if (bytes[i] !== LBRACKET) break;
    while (i < end && bytes[i] !== LF) i++;
  }

  const addComment = (node: number, from: number, to: number) => {
    const list = tree.comments.get(node);
    if (list) list.push([from, to]);
    else tree.comments.set(node, [[from, to]]);
    if (node > 0 && commentDecoder.decode(bytes.subarray(from, to)).includes(FORCE_VARIATION_TAG)) {
      tree.flags[node] |= FLAG_FORCE_VARIATION;
    }
  };

  while (i < end) {
    const c = bytes[i];

    if (isSpace(c)) { i++; continue; }

    if (c === LBRACE) {
      const from = ++i;
      while (i < end && bytes[i] !== RBRACE) i++;
      addComment(cur, from, i);
      if (i < end) i++;
      continue;
    }

    if (c === SEMI) {
      const from = ++i;
      while (i < end && bytes[i] !== LF) i++;
      addComment(cur, from, i);
      continue;
    }

    if (c === LPAREN) {
      i++;
      const parent = tree.parent[cur];
      if (parent < 0) continue;
      stack.push({ node: cur, savedPos: line[tree.ply[cur]] });
      cur = parent;
      continue;
    }

    if (c === RPAREN) {
      i++;
      const frame = stack.pop();
      if (frame) {
        cur = frame.node;
        line[tree.ply[cur]] = frame.savedPos;
      }
      continue;
    }

    if (c === DOLLAR) {
      i++;
      let v = 0;
      while (i < end && isDigit(bytes[i])) v = v * 10 + (bytes[i++] - 0x30);
      const list = tree.nags.get(cur);
      if (list) list.push(v); else tree.nags.set(cur, [v]);
      continue;
    }

    if (c === STAR) { i++; continue; }
    if (c === DOT) { i++; continue; }

    if (isDigit(c)) {
      while (i < end && isDigit(bytes[i])) i++;
      if (i < end && (bytes[i] === DASH || bytes[i] === SLASH)) {
        while (i < end && !isSpace(bytes[i]) && bytes[i] !== RPAREN) i++;
        continue;
      }
      while (i < end && bytes[i] === DOT) i++;
      continue;
    }

    if (isSanChar(c)) {
      const from = i;
      while (i < end && isSanChar(bytes[i])) i++;
      const raw = String.fromCharCode(...bytes.subarray(from, i));

      if (raw === 'Z0' || raw === '--') {
        const pos0 = line[tree.ply[cur]];
        const skipped = pos0.clone();
        skipped.turn = opposite(skipped.turn);
        skipped.epSquare = undefined;
        const nullNode = tree.addChild(cur, 0, 0, 0);
        tree.flags[nullNode] |= FLAG_NULL;
        line[tree.ply[nullNode]] = skipped;
        cur = nullNode;
        continue;
      }

      const pos = line[tree.ply[cur]];
      if (/^(?:\+|\-|\+\-|\-\+|=)$/.test(raw)) continue;
      const san = cleanSan(raw).replace(/(?:\+\-|\-\+|=)+$/, '');
      let move = parseSan(pos, san);
      if (!move && /^[a-h](?:x[a-h])?[18]$/.test(san)) move = parseSan(pos, `${san}=Q`);
      if (!move || !isNormal(move)) {
        if (errors.length < 20) errors.push(raw);
        continue;
      }
      const next = pos.clone();
      next.play(move);
      const node = tree.addChild(cur, move.from, move.to, promoCode(move.promotion));
      line[tree.ply[node]] = next;
      cur = node;
      continue;
    }

    i++;
  }

  tree.parseErrors = errors;
  return { tree, errors };
}

export interface Shape { orig: string; dest?: string; brush: string }

export interface Annotation {
  prose: string;
  shapes: Shape[];
  cp?: number;
  mate?: number;
  notrain?: boolean;
}

const CMD = /\[%([a-zA-Z]+)([^\]]*)\]/g;
const BRUSH: Record<string, string> = {
  G: 'green', R: 'red', Y: 'yellow', B: 'blue', C: 'paleBlue', O: 'yellow', M: 'red',
};

export function parseComment(text: string): Annotation {
  const shapes: Shape[] = [];
  let cp: number | undefined;
  let mate: number | undefined;
  let notrain = false;

  const prose = text.replace(CMD, (_m, key: string, args: string) => {
    const a = args.trim();
    switch (key.toLowerCase()) {
      case 'csl':
        for (const t of a.split(',')) {
          const v = t.trim();
          if (v.length === 3) shapes.push({ orig: v.slice(1), brush: BRUSH[v[0]] ?? 'green' });
        }
        break;
      case 'cal':
        for (const t of a.split(',')) {
          const v = t.trim();
          if (v.length === 5) shapes.push({ orig: v.slice(1, 3), dest: v.slice(3, 5), brush: BRUSH[v[0]] ?? 'green' });
        }
        break;
      case 'eval': {
        const first = a.split(',')[0];
        const mm = /^#([+-]?\d+)$/.exec(first);
        if (mm) mate = Number(mm[1]);
        else {
          const n = Number(first);
          if (Number.isFinite(n)) cp = a.includes(',') || !first.includes('.') ? n : n * 100;
        }
        break;
      }
      case 'notrain':
        notrain = true;
        break;
    }
    return ' ';
  });

  return { prose: prose.replace(/\s+/g, ' ').trim(), shapes, cp, mate, ...(notrain ? { notrain } : {}) };
}

export const formatCp = (cp: number): string => `${cp > 0 ? '+' : cp < 0 ? '\u2212' : ''}${Math.abs(cp / 100).toFixed(2)}`;
