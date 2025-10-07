import type { Chess } from 'chessops/chess';
import { GameTree } from './store.js';
import { NONE } from './encode.js';
import { applyNode, sanOf } from '../engine/position.js';

export interface Row {
  node: number;
  depth: number;
  san: string;
  ply: number;
  opensVariation: boolean;
  hasComment: boolean;
}

export function buildRows(tree: GameTree, root: Chess): Row[] {
  const out: Row[] = [];

  const emit = (node: number, before: Chess, depth: number, opensVariation: boolean) => {
    out.push({
      node,
      depth,
      san: sanOf(tree, node, before),
      ply: tree.ply[node],
      opensVariation,
      hasComment: tree.comments.has(node),
    });
  };

  const line = (from: number, posAt: Chess, depth: number): void => {
    let n = from;
    let p = posAt;
    for (;;) {
      const first = tree.firstChild[n];
      if (first === NONE) return;

      emit(first, p, depth, false);
      const after = applyNode(tree, first, p);

      for (let s = tree.nextSibling[first]; s !== NONE; s = tree.nextSibling[s]) {
        emit(s, p, depth + 1, true);
        line(s, applyNode(tree, s, p), depth + 1);
      }

      n = first;
      p = after;
    }
  };

  line(0, root, 0);
  return out;
}

export const moveLabel = (ply: number, forceBlack: boolean): string => {
  const no = Math.floor((ply - 1) / 2) + 1;
  const white = ply % 2 === 1;
  if (white) return `${no}.`;
  return forceBlack ? `${no}...` : '';
};
