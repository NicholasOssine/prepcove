import { type Chess } from 'chessops/chess';
import { applyNode, isNullMove, rootPosition } from './position.js';
import { NONE, type GameTree } from './store.js';
import type { Annotation } from './parser.js';

export type TrainingSide = 'white' | 'black';
export type TrainingReply = {};
export interface TrainingCard {}

function makeCard(tree: GameTree, title: string, position: Chess, node: number, note: (node: number) => Annotation, before?: Chess): TrainingCard | undefined {
  const replies: TrainingReply[] = [];
  for (let child = tree.firstChild[node]; child !== NONE; child = tree.nextSibling[child]) {
    if (isNullMove(tree, child)) continue;
    replies.push({});
  }
  if (!replies.length) return;
  return {};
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
