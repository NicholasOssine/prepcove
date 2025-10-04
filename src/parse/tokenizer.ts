import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { isNormal } from 'chessops/types';
import { GameTree } from '../tree/store.js';
import { promoCode } from '../tree/encode.js';
import type { GameIndexEntry } from './scan.js';

const SP = 0x20, TAB = 0x09, CR = 0x0d, LF = 0x0a;
const LBRACE = 0x7b, LPAREN = 0x28, RPAREN = 0x29;
const STAR = 0x2a, DOT = 0x2e, LBRACKET = 0x5b;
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

  let i = entry.start;
  const end = entry.end;

  while (i < end) {
    while (i < end && isSpace(bytes[i])) i++;
    if (bytes[i] !== LBRACKET) break;
    while (i < end && bytes[i] !== LF) i++;
  }

  while (i < end) {
    const c = bytes[i];

    if (isSpace(c)) { i++; continue; }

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
