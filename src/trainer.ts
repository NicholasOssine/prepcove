import { normalizeMove, type Chess } from 'chessops/chess';
import type { NormalMove } from 'chessops/types';
import { makeUci, parseUci, squareFile } from 'chessops/util';
import { applyNode, isNullMove, nodeMove, rootPosition } from './position.js';
import { NONE, type GameTree } from './store.js';
import type { Annotation } from './parser.js';

export type TrainingSide = 'white' | 'black';
export type TrainingReply = {
  uci: string;
};
export interface TrainingCard {
  position: Chess;
  replies: TrainingReply[];
}

function makeCard(tree: GameTree, title: string, position: Chess, node: number, note: (node: number) => Annotation, before?: Chess): TrainingCard | undefined {
  const replies: TrainingReply[] = [];
  for (let child = tree.firstChild[node]; child !== NONE; child = tree.nextSibling[child]) {
    if (isNullMove(tree, child)) continue;
    const played = child;
    replies.push({
      uci: makeUci(nodeMove(tree, played)),
    });
  }
  if (!replies.length) return;
  return {
    position, replies,
  };
}

export function* trainingCards(tree: GameTree, title: string, side: TrainingSide, note: (node: number) => Annotation): Generator<TrainingCard> {
  const stack: { node: number; position: Chess; before?: Chess }[] = [{ node: 0, position: rootPosition(tree.startFen) }];
  while (stack.length) {
    const { node, position, before } = stack.pop()!;
    const children: number[] = [];
    for (let child = tree.firstChild[node]; child !== NONE; child = tree.nextSibling[child]) children.push(child);
    const card = position.turn === side ? makeCard(tree, title, position, node, note, before) : undefined;
    if (card) yield card;
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ node: children[i], position: applyNode(tree, children[i], position), before: position });
    }
  }
}

export interface Review { due: number; interval: number }

const HOUR = 1 / 24;
export const LEVELS = [4 * HOUR, 1, 3, 7, 14, 30, 90, 180];

export function scheduleReview(previous: Review | undefined, now = Date.now()): Review {
  const interval = LEVELS.find((days) => days > (previous?.interval ?? 0) + 1e-6) ?? LEVELS.at(-1)!;
  return { interval, due: now + interval * 86_400_000 };
}

export function matchingReplies(card: TrainingCard, from: number, to: number): TrainingReply[] {
  const played = normalizeMove(card.position, { from, to }) as NormalMove;
  return card.replies.filter((reply) => {
    const move = normalizeMove(card.position, parseUci(reply.uci)!) as NormalMove;
    return move.from === played.from && move.to === played.to;
  });
}

export function moveSquares(position: Chess, uci: string): { from: number; to: number } {
  const move = normalizeMove(position, parseUci(uci)!) as NormalMove;
  const castles = position.board.get(move.from)?.role === 'king' && position.board[position.turn].has(move.to);
  if (!castles) return { from: move.from, to: move.to };
  const rank = move.from - squareFile(move.from);
  return { from: move.from, to: rank + (move.to > move.from ? 6 : 2) };
}

export type TrainingMode = 'learn' | 'review' | 'practice';

export const matchesMode = (mode: TrainingMode, review: Review | undefined, now = Date.now()): boolean =>
  mode === 'practice' || (mode === 'learn' ? !review : Boolean(review && review.due <= now));
