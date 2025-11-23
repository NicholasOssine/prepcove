import type { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import { FLAG_FORCE_VARIATION, GameTree, NONE } from './store.js';
import { rootPosition, nodeMove, isNullMove, applyNode } from './position.js';

const TAG_ORDER = ['Event', 'Site', 'Date', 'Round', 'White', 'Black', 'Result'];

const tag = (k: string, v: string): string => `[${k} "${v.replace(/[\\"]/g, '\\$&')}"]\n`;

function wrap(tokens: string[], width = 80): string {
  const out: string[] = [];
  let line = '';
  for (const t of tokens) {
    if (line && line.length + 1 + t.length > width) { out.push(line); line = t; }
    else line = line ? `${line} ${t}` : t;
  }
  if (line) out.push(line);
  return out.join('\n');
}

function movetext(tree: GameTree, root: Chess, comment: (n: number) => string): string {
  const tokens: string[] = [];
  const rootNote = comment(0);
  if (rootNote) tokens.push(`{${rootNote}}`);

  const writeMove = (n: number, before: Chess, needNum: boolean): void => {
    const ply = tree.ply[n];
    if (ply % 2 === 1) tokens.push(`${Math.floor((ply - 1) / 2) + 1}.`);
    else if (needNum) tokens.push(`${Math.floor((ply - 1) / 2) + 1}...`);
    tokens.push(isNullMove(tree, n) ? 'Z0' : makeSan(before, nodeMove(tree, n)));
    let note = comment(n);
    if ((tree.flags[n] & FLAG_FORCE_VARIATION) !== 0 && !note.includes('[%pgnreader_force]')) {
      note = `${note}${note ? ' ' : ''}[%pgnreader_force]`;
    }
    if (note) tokens.push(`{${note}}`);
  };

  const writeLine = (parent: number, posAt: Chess, needNum: boolean): void => {
    let node = parent, p = posAt, num = needNum;
    for (;;) {
      const main = tree.firstChild[node];
      if (main === NONE) return;
      writeMove(main, p, num);
      num = false;
      const after = applyNode(tree, main, p);

      for (let s = tree.nextSibling[main]; s !== NONE; s = tree.nextSibling[s]) {
        tokens.push('(');
        writeMove(s, p, true);
        writeLine(s, applyNode(tree, s, p), false);
        tokens.push(')');
        num = true;
      }
      node = main;
      p = after;
    }
  };

  writeLine(0, root, true);
  tokens.push(tree.headers.Result ?? '*');
  return wrap(tokens);
}

export function writeGame(tree: GameTree, comment: (n: number) => string): string {
  let out = '';
  const h = tree.headers;
  for (const k of TAG_ORDER) out += tag(k, h[k] ?? (k === 'Result' ? '*' : '?'));
  if (h.FEN) { out += tag('SetUp', '1'); out += tag('FEN', h.FEN); }
  const root = rootPosition(tree.startFen);
  return `${out}\n${movetext(tree, root, comment)}\n\n`;
}

export function download(name: string, body: Blob | string): void {
  const blob = typeof body === 'string' ? new Blob([body], { type: 'application/x-chess-pgn' }) : body;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export const safeName = (s: string): string =>
  (s.replace(/[^\w\-. ]+/g, '').trim() || 'chapter').slice(0, 60);
