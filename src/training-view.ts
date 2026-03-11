import type { Api } from 'chessground/api';
import { makeSquare } from 'chessops/util';

import { treeOf, type Chapter } from './library.js';
import { parseGame, type Annotation } from './parser.js';
import type { GameTree } from './store.js';
import {
  matchesMode, moveSquares, trainingCards, type Question, type Review, type TrainingCard, type TrainingSide,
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
  loadReviews: () => Promise<Map<string, Review>>;
  toast: (message: string) => void;
}

type ScopeId = 'selected' | 'entry' | 'group' | 'file' | 'all';
interface Scope { id: ScopeId; label: string; entries: Chapter[] }
interface Session {}

const mk = (tag: string, cls = '', text?: string): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function whenDue(due: number): string {
  const hours = Math.max(1, Math.round((due - Date.now()) / 3_600_000));
  return hours < 24 ? `in ${hours} ${hours === 1 ? 'hour' : 'hours'}` : hours < 36 ? 'tomorrow' : `in ${Math.round(hours / 24)} days`;
}

export function createTrainer(deps: Deps) {
  const { board, panel, strip } = deps;
  let visible = false;
  let held = false;
  let session: Session | null = null;
  let turn = 0;
  let scopeId: ScopeId = 'entry';
  let summary: HTMLElement | null = null;
  let asking: (Question & { hinted: boolean }) | null = null;
  let reviews: Map<string, Review> | null = null;
  const owner = new WeakMap<GameTree, Chapter>();

  function scopes(): Scope[] {
    const all = deps.chapters(), current = deps.current(), picked = deps.selected();
    const out: Scope[] = [];
    if (picked.length > 1) out.push({ id: 'selected', label: `Selected (${picked.length})`, entries: picked });
    if (current) out.push({ id: 'entry', label: 'This entry', entries: [current] });
    if (current?.group) out.push({ id: 'group', label: current.group, entries: all.filter((c) => c.group === current.group) });
    const file = current?.sourceId ? all.filter((c) => c.sourceId === current.sourceId) : [];
    if (file.length > 1 && file.length < all.length) out.push({ id: 'file', label: 'This PGN', entries: file });
    if (all.length > 1) out.push({ id: 'all', label: 'Collection', entries: all });
    return out;
  }

  function* cardsIn(entries: Chapter[]): Generator<TrainingCard> {
    for (const chapter of entries) {
      const tree = chapter.tree ?? (chapter.source && chapter.entry ? parseGame(chapter.source, chapter.entry).tree : treeOf(chapter));
      owner.set(tree, chapter);
      yield* trainingCards(tree, chapter.title, deps.side(chapter), (node) => deps.note(tree, node));
    }
  }

  function segmented(label: string, options: [string, string][], chosen: string, pick: (value: string) => void): HTMLElement {
    const group = mk('div', 'train-segment');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const [value, text] of options) {
      const option = mk('button', '', text) as HTMLButtonElement;
      option.type = 'button';
      option.title = text;
      option.setAttribute('aria-pressed', String(value === chosen));
      option.addEventListener('click', () => pick(value));
      group.append(option);
    }
    return group;
  }

  async function setup(): Promise<void> {
    const mine = ++turn;
    const available = scopes();
    const scope = available.find((s) => s.id === scopeId) ?? available[0];
    if (!scope) {
      panel.replaceChildren(mk('p', 'train-empty', 'Add an entry to train its moves.'));
      return;
    }
    const sides = new Set(scope.entries.map(deps.side));
    const body = mk('div', 'train-body');
    if (summary) body.append(summary);
    if (available.length > 1) body.append(segmented('What to train', available.map((s) => [s.id, s.label]), scope.id, (id) => {
      scopeId = id as ScopeId; summary = null; void setup();
    }));
    const playing = mk('p', 'train-side', sides.size > 1 ? 'You play each entry from its own side' : `You play ${sides.has('white') ? 'White' : 'Black'}`);
    body.append(playing);

    const counts = { review: 0, learn: 0, practice: 0 };
    let counted = false;
    let nextDue = Infinity;
    const choices = ([
      ['learn', 'Learn', 'See each new move, then play it'],
      ['review', 'Review', 'Moves due again'],
      ['practice', 'Practice', 'Every move from memory'],
    ] as const).map(([mode, name, about]) => {
      const choice = mk('button', 'train-choice') as HTMLButtonElement;
      choice.type = 'button';
      const text = mk('span');
      text.append(mk('strong', '', name), mk('small', '', about));
      const number = mk('b', '', '…');
      choice.append(text, number);
      choice.disabled = true;
      return { mode, choice, number };
    });
    const list = mk('div', 'train-choices');
    list.append(...choices.map(({ choice }) => choice));
    const empty = mk('p', 'train-empty');
    body.append(list, empty);
    panel.replaceChildren(body);

    const paint = () => {
      const lead = (['review', 'learn', 'practice'] as const).map((mode) => choices.find((c) => c.mode === mode)!).find(({ mode }) => counts[mode]);
      for (const { mode, choice, number } of choices) {
        number.textContent = counts[mode] ? `${counts[mode].toLocaleString()}${counted ? '' : '+'}` : counted ? '0' : '…';
        choice.disabled = !counts[mode];
        choice.classList.toggle('lead', counted && !session && choice === lead?.choice);
      }
      empty.textContent = counted && !counts.practice ? 'No moves to train here.'
        : counted && !counts.learn && !counts.review ? `All learned. Next review ${whenDue(nextDue)}.` : '';
    };
    reviews ??= await deps.loadReviews().catch(() => {
      deps.toast('Saved review dates could not be loaded.');
      return new Map<string, Review>();
    });
    if (mine !== turn) return;
    const seen = new Set<string>();
    let slice = performance.now();
    try {
      for (const card of cardsIn(scope.entries)) {
        if (!seen.has(card.key)) {
          seen.add(card.key);
          counts.practice++;
          const review = reviews.get(card.key);
          if (matchesMode('learn', review)) counts.learn++;
          else if (matchesMode('review', review)) counts.review++;
          else if (review) nextDue = Math.min(nextDue, review.due);
        }
        if (performance.now() - slice > 12) {
          paint();
          await pause(0);
          if (mine !== turn) return;
          slice = performance.now();
        }
      }
    } catch { deps.toast('One entry could not be read for training.'); }
    counted = true;
    paint();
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
      if (scope) { scopeId = scope; summary = null; void setup(); return; }
      if (held) return;
    },
    refresh(): void { if (visible && !held) { summary = null; void setup(); } },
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
