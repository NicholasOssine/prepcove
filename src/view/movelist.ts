import { VirtualList } from './virtual-list.js';
import { moveLabel, type Row } from '../tree/walk.js';

const ROW_HEIGHT = 26;

export class MoveList {
  private rows: Row[] = [];
  private readonly rowOfNode = new Map<number, number>();
  private selected = -1;
  private readonly vlist: VirtualList;

  onSelect: (node: number) => void = () => {};

  constructor(scroller: HTMLElement, content: HTMLElement) {
    this.vlist = new VirtualList(scroller, content, {
      rowHeight: ROW_HEIGHT,
      renderRow: (i) => this.renderRow(i),
    });
    content.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-node]');
      if (el) this.onSelect(Number(el.dataset.node));
    });
  }

  setRows(rows: Row[]): void {
    this.rows = rows;
    this.rowOfNode.clear();
    rows.forEach((r, i) => this.rowOfNode.set(r.node, i));
    this.selected = -1;
    this.vlist.setCount(rows.length);
  }

  selectNode(node: number): void {
    const i = this.rowOfNode.get(node);
    this.selected = i ?? -1;
    this.vlist.refresh();
    if (i !== undefined) this.vlist.scrollToIndex(i);
  }

  private renderRow(i: number): HTMLElement {
    const r = this.rows[i];
    const el = document.createElement('div');
    el.className = 'mrow' + (r.depth > 0 ? ' variation' : '') + (i === this.selected ? ' sel' : '');
    el.style.height = `${ROW_HEIGHT}px`;
    el.style.paddingLeft = `${8 + r.depth * 14}px`;
    el.dataset.node = String(r.node);

    const prev = this.rows[i - 1];
    const detached = r.opensVariation || !prev || prev.depth !== r.depth;
    const label = moveLabel(r.ply, detached);
    if (label) {
      const n = document.createElement('span');
      n.className = 'mno';
      n.textContent = label;
      el.appendChild(n);
    }

    const san = document.createElement('span');
    san.className = 'msan';
    san.textContent = r.san;
    el.appendChild(san);

    if (r.hasComment) {
      const dot = document.createElement('span');
      dot.className = 'mdot';
      dot.textContent = '●';
      el.appendChild(dot);
    }
    return el;
  }
}
