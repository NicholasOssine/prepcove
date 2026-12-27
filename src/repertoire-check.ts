import { normalizeMove, type Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSan, parseSan } from 'chessops/san';
import type { Move } from 'chessops/types';
import { makeUci } from 'chessops/util';
import { applyNode, isNullMove, nodeMove, rootPosition } from './position.js';
import { NONE, type GameTree } from './store.js';

export type Side = 'white' | 'black';
export interface Spot<T> { ref: T; tree: GameTree; node: number }
export interface BookPosition<T> {
  moves: Map<string, string>;
  spot: Spot<T>;
  ply: number;
  turn: Side;
}
export type Book<T> = Map<string, BookPosition<T>>;

export const positionKey = (position: Chess): string => makeFen(position.toSetup()).split(' ').slice(0, 4).join(' ');
const moveKey = (position: Chess, move: Move): string => makeUci(normalizeMove(position, move));

export function buildBook<T>(entries: { tree: GameTree; ref: T }[], maxPly = 60): Book<T> {
  const book: Book<T> = new Map();
  for (const { tree, ref } of entries) {
    const stack: { node: number; position: Chess }[] = [{ node: 0, position: rootPosition(tree.startFen) }];
    while (stack.length) {
      const { node, position } = stack.pop()!;
      const key = positionKey(position);
      let here = book.get(key);
      if (!here) {
        here = { moves: new Map(), spot: { ref, tree, node }, ply: tree.ply[node], turn: position.turn };
        book.set(key, here);
      }
      if (tree.ply[node] >= maxPly) continue;
      for (let child = tree.firstChild[node]; child !== NONE; child = tree.nextSibling[child]) {
        if (isNullMove(tree, child)) continue;
        const move = nodeMove(tree, child);
        here.moves.set(moveKey(position, move), makeSan(position, move));
        stack.push({ node: child, position: applyNode(tree, child, position) });
      }
    }
  }
  return book;
}

export type Outcome<T> =
  | { kind: 'followed'; plies: number; spot?: Spot<T> }
  | { kind: 'outside' }
  | { kind: 'deviated'; ply: number; played: string; expected: string[]; key: string; spot: Spot<T>; fen: string }
  | { kind: 'surprised'; ply: number; played: string; expected: string[]; key: string; spot: Spot<T>; fen: string };

export function checkGame<T>(book: Book<T>, sans: string[], side: Side, start?: Chess): Outcome<T> {
  let position = start?.clone() ?? rootPosition(undefined);
  let last: Spot<T> | undefined;
  for (let ply = 0; ply < sans.length; ply++) {
    const key = positionKey(position);
    const here = book.get(key);
    const move = parseSan(position, sans[ply]);
    if (!here) {
      if (last) return { kind: 'followed', plies: ply, spot: last };
      if (!move) return { kind: 'outside' };
      position.play(move);
      continue;
    }
    last = here.spot;
    if (!move) return { kind: 'followed', plies: ply, spot: last };
    if (!here.moves.size) return { kind: 'followed', plies: ply, spot: last };
    if (!here.moves.has(moveKey(position, move))) {
      return {
        kind: position.turn === side ? 'deviated' : 'surprised',
        ply, played: makeSan(position, move), expected: [...here.moves.values()], key, spot: here.spot,
        fen: makeFen(position.toSetup()),
      };
    }
    position.play(move);
  }
  if (!last && !book.has(positionKey(position))) return { kind: 'outside' };
  return { kind: 'followed', plies: sans.length, spot: last ?? book.get(positionKey(position))!.spot };
}

export function opponentPositions<T>(book: Book<T>, side: Side, limit: number): { key: string; here: BookPosition<T> }[] {
  return [...book].filter(([, here]) => here.turn !== side && here.moves.size > 0)
    .sort((a, b) => a[1].ply - b[1].ply)
    .slice(0, limit)
    .map(([key, here]) => ({ key, here }));
}

export function missingReplies(here: BookPosition<unknown>, position: Chess, explorer: { uci: string; san: string; white: number; draws: number; black: number }[], minShare = 0.05, minGames = 20): { san: string; share: number; games: number }[] {
  const total = explorer.reduce((sum, move) => sum + move.white + move.draws + move.black, 0);
  if (!total) return [];
  const out: { san: string; share: number; games: number }[] = [];
  for (const move of explorer) {
    const games = move.white + move.draws + move.black;
    if (games < minGames || games / total < minShare) continue;
    const parsed = parseSan(position, move.san);
    if (!parsed || here.moves.has(moveKey(position, parsed))) continue;
    out.push({ san: move.san, share: games / total, games });
  }
  return out;
}

export function movesOfPgn(pgn: string): string[] {
  const text = pgn.replace(/^\s*\[[^\]]*\]\s*$/gm, ' ').replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
  let flat = text, before = '';
  while (flat !== before) { before = flat; flat = flat.replace(/\([^()]*\)/g, ' '); }
  return flat.split(/\s+/).map((token) => token.replace(/^\d+\.+/, '').replace(/[?!]+$/, ''))
    .filter((token) => token && !/^(1-0|0-1|1\/2-1\/2|\*|\$\d+)$/.test(token));
}
