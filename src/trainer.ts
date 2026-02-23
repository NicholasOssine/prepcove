import type { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeUci } from 'chessops/util';
import { applyNode, isNullMove, nodeMove, rootPosition, sanOf } from './position.js';
import { NONE, type GameTree } from './store.js';
import type { Annotation } from './parser.js';

export type TrainingSide = 'white' | 'black';
export interface TrainingCard {
  key: string;
  title: string;
  position: Chess;
  lastMove?: ReturnType<typeof nodeMove>;
  replies: { uci: string; san: string; note: () => string }[];
}

export function* trainingCards(tree: GameTree, title: string, side: TrainingSide, note: (node: number) => Annotation): Generator<TrainingCard> {
  const stack: { node: number; position: Chess }[] = [{ node: 0, position: rootPosition(tree.startFen) }];
  while (stack.length) {
    const { node, position } = stack.pop()!;
    const children: number[] = [];
    for (let child = tree.firstChild[node]; child !== NONE; child = tree.nextSibling[child]) children.push(child);
    const replies = children.filter((child) => !isNullMove(tree, child)).map((child) => ({
      uci: makeUci(nodeMove(tree, child)), san: sanOf(tree, child, position), note: () => note(child).prose,
    }));
    if (position.turn === side && replies.length) {
      const key = makeFen(position.toSetup()).split(' ').slice(0, 4).join(' ') + '|' + replies.map((reply) => reply.uci).sort().join(',');
      yield { key, title, position, replies, lastMove: node && !isNullMove(tree, node) ? nodeMove(tree, node) : undefined };
    }
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({ node: children[i], position: applyNode(tree, children[i], position) });
    }
  }
}

export interface Review { due: number; interval: number }
export const reviewKey = 'prepcove-training-reviews';

export function trainingReviews(): Record<string, Review> {
  try { return JSON.parse(localStorage.getItem(reviewKey) ?? '{}') ?? {}; }
  catch { return {}; }
}

export function scheduleReview(previous: Review | undefined, remembered: boolean, now = Date.now()): Review {
  const interval = remembered ? Math.min(120, previous?.interval ? Math.ceil(previous.interval * 2) : 1) : 0;
  return { interval, due: now + (remembered ? interval * 86_400_000 : 600_000) };
}
