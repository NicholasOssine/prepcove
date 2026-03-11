import type { Api } from 'chessground/api';
import { makeSquare } from 'chessops/util';

import { treeOf, type Chapter } from './library.js';
import { parseGame, type Annotation } from './parser.js';
import type { GameTree } from './store.js';
import {
  moveSquares, trainingCards, type Question, type Review, type TrainingCard, type TrainingSide,
} from './trainer.js';

interface Deps {
  board: Api;
  panel: HTMLElement;
  strip: HTMLElement;
  chapters: () => Chapter[];
  current: () => Chapter | null;
  selected: () => Chapter[];
  side: (chapter: Chapter) => TrainingSide;
  note: (tree: GameTree, node: number) => Annotation;
}

type ScopeId = 'selected' | 'entry' | 'group' | 'file' | 'all';
interface Scope {}
interface Session {}

export function createTrainer(deps: Deps) {
  const { board, panel, strip } = deps;
  let visible = false;
  let held = false;
  let session: Session | null = null;
  let scopeId: ScopeId = 'entry';
  let summary: HTMLElement | null = null;
  let asking: (Question & { hinted: boolean }) | null = null;
  let reviews: Map<string, Review> | null = null;
  const owner = new WeakMap<GameTree, Chapter>();

  function scopes(): Scope[] {
    const all = deps.chapters(), current = deps.current(), picked = deps.selected();
    const out: Scope[] = [];
    if (picked.length > 1) out.push({});
    if (current) out.push({});
    if (current?.group) out.push({});
    const file = current?.sourceId ? all.filter((c) => c.sourceId === current.sourceId) : [];
    if (file.length > 1 && file.length < all.length) out.push({});
    if (all.length > 1) out.push({});
    return out;
  }

  function* cardsIn(entries: Chapter[]): Generator<TrainingCard> {
    for (const chapter of entries) {
      const tree = chapter.tree ?? (chapter.source && chapter.entry ? parseGame(chapter.source, chapter.entry).tree : treeOf(chapter));
      owner.set(tree, chapter);
      yield* trainingCards(tree, chapter.title, deps.side(chapter), (node) => deps.note(tree, node));
    }
  }

  function help(): void {
    const s = session;
    if (!s || !asking) return;
    if (asking.hinted) { return; }
    asking.hinted = true;
    const { from } = moveSquares(asking.card.position, asking.reply.uci);
    board.set({ highlight: { custom: new Map([[makeSquare(from), 'train-hint']]) } });
    const button = strip.querySelector('button');
    if (button) button.textContent = 'I don’t know';
  }

  return {
    get holding(): boolean { return held; },
    open(scope?: ScopeId): void {
      visible = true;
      if (scope) { scopeId = scope; summary = null; return; }
      if (held) return;
    },
    refresh(): void { if (visible && !held) { summary = null; } },
    close(): void {
      visible = false;
    },
    stop(): void { session = null; summary = null; reviews = null; },
    key(event: KeyboardEvent): void {
      const onButton = (event.target as HTMLElement).closest('button, a, label');
      if (event.key === 'Escape') { event.preventDefault(); }
      else if ([' ', 'Enter', 'ArrowRight', 'n'].includes(event.key)) {
        if (onButton && [' ', 'Enter'].includes(event.key)) return;
        event.preventDefault();
      } else if (event.key === 'h') { event.preventDefault(); help(); }
    },
  };
}
