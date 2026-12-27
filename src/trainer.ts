import { normalizeMove, type Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import type { NormalMove } from 'chessops/types';
import { makeUci, parseUci, squareFile } from 'chessops/util';
import { applyNode, isNullMove, nodeMove, rootPosition, sanOf } from './position.js';
import { NONE, type GameTree } from './store.js';
import type { Annotation } from './parser.js';

export type TrainingSide = 'white' | 'black';
export type TrainingReply = {
  node: number;
  uci: string;
  san: string;
  note: () => string;
  shapes: () => Annotation['shapes'];
  continuation: () => { position: Chess; move?: ReturnType<typeof nodeMove>; card?: TrainingCard };
};
export interface TrainingCard {
  key: string;
  title: string;
  position: Chess;
  beforeOpponentMove?: Chess;
  lastMove?: ReturnType<typeof nodeMove>;
  replies: TrainingReply[];
  tree: GameTree;
  node: number;
  note: () => string;
  intro: () => string;
  path: () => Question[];
}
export interface Question { card: TrainingCard; reply: TrainingReply }

function makeCard(tree: GameTree, title: string, position: Chess, node: number, note: (node: number) => Annotation, before?: Chess): TrainingCard | undefined {
  const replies: TrainingReply[] = [];
  for (let child = tree.firstChild[node]; child !== NONE; child = tree.nextSibling[child]) {
    if (isNullMove(tree, child) || note(child).notrain) continue;
    const played = child;
    replies.push({
      node: played,
      uci: makeUci(nodeMove(tree, played)),
      san: sanOf(tree, played, position),
      note: () => note(played).prose,
      shapes: () => note(played).shapes,
      continuation: () => {
        const after = applyNode(tree, played, position);
        const opponent = tree.childrenOf(played).find((next) => !isNullMove(tree, next) && !note(next).notrain);
        if (opponent === undefined) return { position: after };
        const next = applyNode(tree, opponent, after);
        return { position: next, move: nodeMove(tree, opponent), card: makeCard(tree, title, next, opponent, note, after) };
      },
    });
  }
  if (!replies.length) return;
  const key = makeFen(position.toSetup()).split(' ').slice(0, 4).join(' ') + '|' + replies.map((reply) => reply.uci).sort().join(',');
  const lastMove = node && !isNullMove(tree, node) ? nodeMove(tree, node) : undefined;
  return {
    key, title, position, replies, lastMove, beforeOpponentMove: lastMove ? before : undefined,
    tree, node, note: () => note(node).prose,
    intro: () => node === 0 || tree.parent[node] === 0 ? note(0).prose : '',
    path: () => {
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
    for (let child = tree.firstChild[node]; child !== NONE; child = tree.nextSibling[child]) if (!note(child).notrain) children.push(child);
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
  save?: (key: string, review: Review) => void;
}

export const REPS = 3;
export const MOST_ASKED = 8;

export type Step =
  | (Question & { kind: 'study'; missed: boolean })
  | (Question & { kind: 'quiz'; rep: number; of: number; again: boolean })
  | { kind: 'line'; moves: number; missed: Question[] };
export type Outcome = 'right' | 'wrong' | 'skip' | 'next' | 'repeat';

interface Item extends Question {
  fresh: boolean;
  counts: boolean;
  need: number;
  streak: number;
  asked: number;
  missed: boolean;
  seen: boolean;
  done: boolean;
}

export class TrainingRun {
  readonly mode: TrainingMode;
  readonly missed = new Map<string, TrainingCard>();
  settled = 0;
  skipped = 0;
  private readonly seen = new Set<string>();
  private readonly script: AsyncGenerator<Step, void, Outcome>;

  constructor(private readonly options: RunOptions) {
    this.mode = options.mode;
    this.script = this.play();
  }

  async next(outcome: Outcome = 'next'): Promise<Step | undefined> {
    const step = await this.script.next(outcome);
    return step.done ? undefined : step.value;
  }

  private async *play(): AsyncGenerator<Step, void, Outcome> {
    for (let first = await this.search(); first; first = await this.search()) {
      let items = this.line(first);
      for (;;) {
        if (!(yield* this.drill(items))) {
          this.skipped += items.filter((item) => item.counts && !item.done).length;
          break;
        }
        const outcome: Outcome = yield {
          kind: 'line', moves: items.filter((item) => item.counts).length, missed: items.filter((item) => item.missed),
        };
        if (outcome !== 'repeat') break;
        items = items.map(({ card, reply }) => this.item(card, reply, false));
      }
    }
  }

  private async *drill(items: Item[]): AsyncGenerator<Step, boolean, Outcome> {
    while (items.some((item) => !item.done)) {
      for (const item of items) {
        if (item.done) continue;
        const { card, reply } = item;
        if (item.fresh && !item.seen) {
          if ((yield { kind: 'study', card, reply, missed: false }) === 'skip') return false;
          item.seen = true;
        }
        const left = Math.min(item.need - item.streak, MOST_ASKED - item.asked);
        const outcome: Outcome = yield { kind: 'quiz', card, reply, rep: item.need - left + 1, of: item.need, again: item.seen };
        if (outcome === 'skip') return false;
        item.seen = true;
        item.asked++;
        if (outcome === 'right') item.streak++;
        else {
          item.streak = 0;
          item.need = REPS;
          item.missed = true;
          this.missed.set(card.key, card);
          if (this.options.reviews.has(card.key)) this.save(card, scheduleReview(undefined));
          if ((yield { kind: 'study', card, reply, missed: true }) === 'skip') return false;
        }
        if (item.streak >= item.need || item.asked >= MOST_ASKED) this.finish(item);
      }
    }
    return true;
  }

  private item(card: TrainingCard, reply: TrainingReply, counts: boolean): Item {
    const fresh = this.mode === 'learn' && !this.options.reviews.has(card.key);
    return { card, reply, fresh, counts, need: fresh ? REPS : 1, streak: 0, asked: 0, missed: false, seen: false, done: false };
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

  private finish(item: Item): void {
    item.done = true;
    if (item.counts) this.settled++;
    const previous = this.options.reviews.get(item.card.key);
    if (!previous && !item.streak) return;
    if (item.missed) { this.save(item.card, scheduleReview(undefined)); return; }
    if (previous && previous.due > Date.now()) return;
    this.save(item.card, scheduleReview(previous));
  }

  private save(card: TrainingCard, review: Review): void {
    this.options.reviews.set(card.key, review);
    this.options.save?.(card.key, review);
  }
}
