import { normalizeMove, type Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import type { NormalMove } from 'chessops/types';
import { makeUci, parseUci, squareFile } from 'chessops/util';
import { applyNode, isNullMove, nodeMove, rootPosition } from './position.js';
import { NONE, type GameTree } from './store.js';
import type { Annotation } from './parser.js';

export type TrainingSide = 'white' | 'black';
export type TrainingReply = {
  node: number;
  uci: string;
  continuation: () => { position: Chess; move?: ReturnType<typeof nodeMove>; card?: TrainingCard };
};
export interface TrainingCard {
  key: string;
  position: Chess;
  replies: TrainingReply[];
  path: () => Question[];
}
export interface Question { card: TrainingCard; reply: TrainingReply }

function makeCard(tree: GameTree, title: string, position: Chess, node: number, note: (node: number) => Annotation, before?: Chess): TrainingCard | undefined {
  const replies: TrainingReply[] = [];
  for (let child = tree.firstChild[node]; child !== NONE; child = tree.nextSibling[child]) {
    if (isNullMove(tree, child)) continue;
    const played = child;
    replies.push({
      node: played,
      uci: makeUci(nodeMove(tree, played)),
      continuation: () => {
        const after = applyNode(tree, played, position);
        const opponent = tree.childrenOf(played).find((next) => !isNullMove(tree, next));
        if (opponent === undefined) return { position: after };
        const next = applyNode(tree, opponent, after);
        return { position: next, move: nodeMove(tree, opponent), card: makeCard(tree, title, next, opponent, note, after) };
      },
    });
  }
  if (!replies.length) return;
  const key = makeFen(position.toSetup()).split(' ').slice(0, 4).join(' ') + '|' + replies.map((reply) => reply.uci).sort().join(',');
  return {
    key, position, replies, path: () => {
      const nodes = tree.pathTo(node), out: Question[] = [];
      let at = rootPosition(tree.startFen), earlier: Chess | undefined;
      for (let i = 0; i < nodes.length - 1; i++) {
        const card = at.turn === position.turn ? makeCard(tree, title, at, nodes[i], note, earlier) : undefined;
        const reply = card?.replies.find((candidate) => candidate.node === nodes[i + 1]);
        if (card && reply) out.push({ card, reply });
        earlier = at;
        at = applyNode(tree, nodes[i + 1], at);
      }
      return out;
    },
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

interface RunOptions {
  cards: Iterator<TrainingCard>;
  reviews: Map<string, Review>;
  mode: TrainingMode;
  breathe?: () => Promise<void>;
}

interface Item extends Question {}

export class TrainingRun {
  readonly mode: TrainingMode;
  private readonly seen = new Set<string>();

  constructor(private readonly options: RunOptions) {
    this.mode = options.mode;
  }

  private item(card: TrainingCard, reply: TrainingReply, counts: boolean): Item {
    return { card, reply };
  }

  private line(first: TrainingCard): Item[] {
    const questions = this.mode === 'review' ? first.path() : [];
    for (let card: TrainingCard | undefined = first; card; card = card.replies[0].continuation().card) {
      questions.push({ card, reply: card.replies[0] });
    }
    const items: Item[] = [];
    for (const { card, reply } of questions) {
      const due = this.accepts(card);
      if (!due && (this.mode !== 'review' || this.seen.has(card.key) || !this.options.reviews.has(card.key))) continue;
      this.seen.add(card.key);
      items.push(this.item(card, reply, due));
    }
    return items;
  }

  private accepts(card: TrainingCard): boolean {
    return !this.seen.has(card.key) && matchesMode(this.mode, this.options.reviews.get(card.key));
  }

  private async search(): Promise<TrainingCard | undefined> {
    for (let i = 1; ; i++) {
      const item = this.options.cards.next();
      if (item.done) return undefined;
      if (this.accepts(item.value)) return item.value;
      if (i % 100 === 0) await this.options.breathe?.();
    }
  }
}
