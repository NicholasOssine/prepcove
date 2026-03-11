import type { Api } from 'chessground/api';
import { makeSquare } from 'chessops/util';

import { moveSquares, type Question, type Review } from './trainer.js';

interface Deps {
  board: Api;
  panel: HTMLElement;
  strip: HTMLElement;
}

type ScopeId = 'selected' | 'entry' | 'group' | 'file' | 'all';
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
