import { VirtualList } from './virtual-list.js';
import type { GameIndexEntry } from '../parse/scan.js';

const ROW_HEIGHT = 44;

export class ChapterList {
  private all: GameIndexEntry[] = [];
  private shown: GameIndexEntry[] = [];
  private selected = -1;
  private readonly vlist: VirtualList;

  onSelect: (entry: GameIndexEntry) => void = () => {};

  constructor(scroller: HTMLElement, content: HTMLElement) {
    this.vlist = new VirtualList(scroller, content, {
      rowHeight: ROW_HEIGHT,
      renderRow: (i) => this.renderRow(i),
    });
    content.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-idx]');
      if (!el) return;
      const entry = this.all[Number(el.dataset.idx)];
      if (entry) { this.selected = entry.index; this.vlist.refresh(); this.onSelect(entry); }
    });
  }

  setGames(games: GameIndexEntry[]): void {
    this.all = games;
    this.shown = games;
    this.selected = -1;
    this.vlist.setCount(games.length);
  }

  filter(query: string): void {
    const q = query.trim().toLowerCase();
    this.shown = q
      ? this.all.filter((g) => `${g.title} ${g.subtitle}`.toLowerCase().includes(q))
      : this.all;
    this.vlist.setCount(this.shown.length);
  }

  private renderRow(i: number): HTMLElement {
    const g = this.shown[i];
    const el = document.createElement('div');
    el.className = 'crow' + (g.index === this.selected ? ' sel' : '');
    el.style.height = `${ROW_HEIGHT}px`;
    el.dataset.idx = String(g.index);

    const t = document.createElement('div');
    t.className = 'ctitle';
    t.textContent = g.title;
    el.appendChild(t);

    if (g.subtitle) {
      const s = document.createElement('div');
      s.className = 'csub';
      s.textContent = g.subtitle;
      el.appendChild(s);
    }
    return el;
  }
}
