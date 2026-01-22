import { isWhitePly, rootPosition } from './position.js';
import { NONE, type GameTree } from './store.js';

export type Side = 'white' | 'black';

export interface SideVote {
  side?: Side;
}

export function voteOf(tree: GameTree): SideVote {
  const declared = tree.headers.Orientation?.trim().toLowerCase();
  if (declared === 'white' || declared === 'black') return { side: declared };
  const whiteFirst = rootPosition(tree.startFen).turn === 'white';
  let white = 0, black = 0;
  for (const stack = [tree.firstChild[0]]; stack.length;) {
    const node = stack.pop()!;
    if (node === NONE) continue;
    stack.push(tree.nextSibling[node]);
    if (tree.firstChild[node] !== NONE) stack.push(tree.firstChild[node]);
    else if (isWhitePly(tree.ply[node]) === whiteFirst) white++;
    else black++;
  }
  return { side: white > black ? 'white' : black > white ? 'black' : undefined };
}

export function agreedSide(votes: Iterable<SideVote>): Side | undefined {
  let white = 0, black = 0;
  for (const { side } of votes) {
    if (side === 'white') white++;
    else if (side === 'black') black++;
  }
  const total = white + black;
  if (!total) return undefined;
  return white / total >= 0.8 ? 'white' : black / total >= 0.8 ? 'black' : undefined;
}
