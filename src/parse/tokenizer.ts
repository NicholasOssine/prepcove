import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { isNormal } from 'chessops/types';
import { opposite } from 'chessops/util';
import { GameTree } from '../tree/store.js';
import { promoCode } from '../tree/encode.js';
import type { GameIndexEntry } from './scan.js';

const SP = 0x20, TAB = 0x09, CR = 0x0d, LF = 0x0a;
const LBRACE = 0x7b, RBRACE = 0x7d, LPAREN = 0x28, RPAREN = 0x29;
const SEMI = 0x3b, DOLLAR = 0x24, STAR = 0x2a, DOT = 0x2e, LBRACKET = 0x5b;

export const FLAG_NULL = 1;

const isSpace = (c: number) => c === SP || c === TAB || c === CR || c === LF;
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;

const isSanChar = (c: number) =>
  (c >= 0x41 && c <= 0x5a) ||
  (c >= 0x61 && c <= 0x7a) ||
  (c >= 0x30 && c <= 0x39) ||
  c === 0x2d || c === 0x3d || c === 0x2b || c === 0x23 ||
  c === 0x21 || c === 0x3f || c === 0x40;

export interface ParseResult {
  tree: GameTree;
  errors: string[];
}

const cleanSan = (s: string): string => s.replace(/[!?]+$/, '').replace(/[+#]+$/, '');

export function parseGame(bytes: Uint8Array, entry: GameIndexEntry): ParseResult {
  const tree = new GameTree(256);
  tree.headers = entry.headers;
  tree.startFen = entry.headers.FEN;

  const errors: string[] = [];

  let root: Chess;
  if (tree.startFen) {
    const setup = parseFen(tree.startFen);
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
      const from = i;
      while (i < end && !isSpace(bytes[i]) && bytes[i] !== LBRACE && bytes[i] !== LPAREN && bytes[i] !== RPAREN) i++;
      const tok = String.fromCharCode(...bytes.subarray(from, i));
      if (tok.includes('-') || tok.includes('/')) continue;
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
      const san = cleanSan(raw);
      const move = parseSan(pos, san);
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

  return { tree, errors };
}
