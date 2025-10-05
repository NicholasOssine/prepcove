import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { opposite } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import { GameTree } from '../tree/store.js';
import { PROMO_ROLES, moveFrom, moveTo, movePromo } from '../tree/encode.js';
import { FLAG_NULL } from '../parse/tokenizer.js';

export const rootPosition = (fen: string | undefined): Chess => {
  if (!fen) return Chess.default();
  const setup = parseFen(fen);
  if (!setup.isOk) return Chess.default();
  return Chess.fromSetup(setup.value).unwrap(
    (p) => p,
    () => Chess.default(),
  );
};

export const nodeMove = (tree: GameTree, node: number): NormalMove => {
  const m = tree.move[node];
  return { from: moveFrom(m), to: moveTo(m), promotion: PROMO_ROLES[movePromo(m)] };
};

export const isNullMove = (tree: GameTree, node: number): boolean =>
  (tree.flags[node] & FLAG_NULL) !== 0;

export function applyNode(tree: GameTree, node: number, before: Chess): Chess {
  const after = before.clone();
  if (isNullMove(tree, node)) {
    after.turn = opposite(after.turn);
    after.epSquare = undefined;
    return after;
  }
  after.play(nodeMove(tree, node));
  return after;
}

export const sanOf = (tree: GameTree, node: number, before: Chess): string =>
  isNullMove(tree, node) ? '--' : makeSan(before, nodeMove(tree, node));
