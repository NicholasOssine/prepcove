export interface VirtualListOpts {
  rowHeight: number;
  overscan?: number;
  renderRow: (index: number) => HTMLElement;
}

export class VirtualList {
  private count = 0;
  private first = -1;
  private last = -1;
  private readonly overscan: number;
  private raf = 0;
  private selfScrolling = false;

  constructor(
    private readonly scroller: HTMLElement,
    private readonly content: HTMLElement,
    private readonly opts: VirtualListOpts,
  ) {
    this.overscan = opts.overscan ?? 8;
    this.scroller.addEventListener('scroll', this.onScroll, { passive: true });
  }

  private onScroll = (): void => {
    if (this.selfScrolling) return;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  };

  setCount(n: number): void {
    this.count = n;
    this.first = this.last = -1;
    this.scroller.scrollTop = 0;
    this.render();
  }

  refresh(): void {
    this.first = this.last = -1;
    this.render();
  }

  scrollToIndex(i: number): void {
    if (i < 0 || i >= this.count) return;
    const { rowHeight } = this.opts;
    const top = i * rowHeight;
    const viewTop = this.scroller.scrollTop;
    const viewH = this.scroller.clientHeight;
    if (top >= viewTop && top + rowHeight <= viewTop + viewH) return;
    this.selfScrolling = true;
    this.scroller.scrollTop = top - viewH / 2 + rowHeight / 2;
    this.selfScrolling = false;
    this.render();
  }

  private render(): void {
    const { rowHeight } = this.opts;
    const viewH = this.scroller.clientHeight || 400;
    const start = Math.max(0, Math.floor(this.scroller.scrollTop / rowHeight) - this.overscan);
    const visible = Math.ceil(viewH / rowHeight) + this.overscan * 2;
    const stop = Math.min(this.count, start + visible);

    if (start === this.first && stop === this.last) return;
    this.first = start;
    this.last = stop;

    const frag = document.createDocumentFragment();
    for (let i = start; i < stop; i++) frag.appendChild(this.opts.renderRow(i));

    this.content.replaceChildren(frag);
    this.content.style.paddingTop = `${start * rowHeight}px`;
    this.content.style.paddingBottom = `${Math.max(0, (this.count - stop) * rowHeight)}px`;
  }

  destroy(): void {
    this.scroller.removeEventListener('scroll', this.onScroll);
  }
}
