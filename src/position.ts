import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { opposite } from 'chessops/util';
import { type NormalMove } from 'chessops/types';
import { GameTree, NONE, PROMO_ROLES, moveFrom, moveTo, movePromo } from './store.js';
import { FLAG_NULL } from './parser.js';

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

export class Navigator {
  path: number[] = [0];
  positions: Chess[];
  readonly preferred = new Map<number, number>();

  constructor(readonly tree: GameTree, readonly root: Chess) {
    this.positions = [root];
  }

  get node(): number { return this.path[this.path.length - 1]; }
  get position(): Chess { return this.positions[this.positions.length - 1]; }
  get positionBefore(): Chess | undefined { return this.positions[this.positions.length - 2]; }

  goTo(node: number): void {
    const path = this.tree.pathTo(node);
    const positions: Chess[] = [this.root];
    for (let i = 1; i < path.length; i++) {
      positions.push(applyNode(this.tree, path[i], positions[i - 1]));
    }
    for (let i = 1; i < path.length; i++) this.preferred.set(path[i - 1], path[i]);
    this.path = path;
    this.positions = positions;
  }

  forward(): boolean {
    const n = this.node;
    const first = this.tree.firstChild[n];
    if (first === NONE) return false;
    const next = this.choiceAt(n);
    this.path.push(next);
    this.positions.push(applyNode(this.tree, next, this.position));
    return true;
  }

  back(): boolean {
    if (this.path.length <= 1) return false;
    this.path.pop();
    this.positions.pop();
    return true;
  }

  siblings(): number[] {
    const p = this.tree.parent[this.node];
    return p === NONE ? [] : this.tree.childrenOf(p);
  }

  choiceAt(node: number): number {
    const first = this.tree.firstChild[node];
    if (first === NONE) return NONE;
    const want = this.preferred.get(node);
    return want !== undefined && this.tree.parent[want] === node ? want : first;
  }

  cycle(delta: number): boolean {
    if (this.sibling(delta)) return true;
    const kids = this.tree.childrenOf(this.node);
    if (kids.length < 2) return false;
    const i = kids.indexOf(this.choiceAt(this.node));
    this.preferred.set(this.node, kids[(i + delta + kids.length) % kids.length]);
    return true;
  }

  sibling(delta: number): boolean {
    const sibs = this.siblings();
    if (sibs.length < 2) return false;
    const i = sibs.indexOf(this.node);
    const next = sibs[(i + delta + sibs.length) % sibs.length];
    if (next === this.node) return false;
    this.path.pop();
    this.positions.pop();
    this.path.push(next);
    this.positions.push(applyNode(this.tree, next, this.position));
    this.preferred.set(this.tree.parent[next], next);
    return true;
  }

  toStart(): void { this.path = [0]; this.positions = [this.root]; }

  toEnd(): void { while (this.forward()); }
}

export const moveLabel = (ply: number, forceBlack: boolean): string => {
  const no = Math.floor((ply - 1) / 2) + 1;
  if (ply % 2 === 1) return `${no}.`;
  return forceBlack ? `${no}\u2026` : '';
};

export const isWhitePly = (ply: number): boolean => ply % 2 === 1;
