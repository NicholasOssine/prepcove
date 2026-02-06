interface Options {
  grid: HTMLElement;
  bar: HTMLElement;
  active: () => boolean;
  move: (id: string, target: string | null, after: boolean) => Promise<void>;
  copy: (id: string, target: string | null) => Promise<void>;
}

const CARD = '.collection-card';

export function createArranger({ grid, bar, active, move, copy }: Options) {
  let held: { id: string; name: string; cut: boolean } | null = null;
  let pointed: string | null = null;
  let drag: { pointer: number; grip: HTMLElement; card: HTMLElement; x: number; y: number; on: boolean; drop: { id: string; after: boolean } | null } | null = null;

  const cards = (): HTMLElement[] => [...grid.querySelectorAll<HTMLElement>(CARD)];
  const cardOf = (node: EventTarget | null): HTMLElement | null => node instanceof Element ? node.closest<HTMLElement>(CARD) : null;

  function refresh(): void {
    for (const card of cards()) card.classList.toggle('cut', Boolean(held?.cut) && card.dataset.id === held?.id);
    bar.hidden = !held;
    if (held) bar.querySelector('span')!.textContent = `“${held.name}” ${held.cut ? 'cut' : 'copied'}. Paste it after another collection with Ctrl+V or the ••• menu.`;
  }

  function hold(id: string, name: string, cut: boolean): void { held = { id, name, cut }; refresh(); }
  function release(): void { if (held) { held = null; refresh(); } }

  async function paste(target: string | null): Promise<void> {
    if (!held) return;
    const { id, cut } = held;
    if (cut) { release(); await move(id, target, true); } else await copy(id, target);
  }

  bar.querySelector('button')!.addEventListener('click', release);
  for (const type of ['pointerover', 'focusin']) grid.addEventListener(type, (event) => { pointed = cardOf(event.target)?.dataset.id ?? pointed; });
  grid.addEventListener('pointerleave', () => { pointed = cardOf(document.activeElement)?.dataset.id ?? null; });

  document.addEventListener('keydown', (event) => {
    if (!active()) return;
    if (event.key === 'Escape') {
      if (drag) endDrag(true); else release();
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if ((event.target as HTMLElement).closest?.('input, textarea, select, dialog')) return;
    const key = event.key.toLowerCase();
    if (key === 'v' && held) { event.preventDefault(); void paste(pointed); return; }
    if ((key !== 'x' && key !== 'c') || !getSelection()?.isCollapsed) return;
    const card = cards().find((item) => item.dataset.id === pointed);
    if (!card) return;
    event.preventDefault();
    hold(card.dataset.id!, card.dataset.name!, key === 'x');
  });

  const clearMarks = (): void => { for (const card of cards()) card.classList.remove('drop-before', 'drop-after'); };

  function endDrag(cancelled: boolean): void {
    if (!drag) return;
    const { card, grip, pointer, drop, on } = drag;
    drag = null;
    clearMarks();
    card.classList.remove('dragging');
    document.body.classList.remove('card-dragging');
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
    if (on && drop && !cancelled) void move(card.dataset.id!, drop.id, drop.after);
  }

  grid.addEventListener('pointerdown', (event) => {
    const grip = (event.target as HTMLElement).closest<HTMLElement>('.card-grip');
    const card = cardOf(grip);
    if (!grip || !card || event.button !== 0) return;
    event.preventDefault();
    drag = { pointer: event.pointerId, grip, card, x: event.clientX, y: event.clientY, on: false, drop: null };
    grip.setPointerCapture(event.pointerId);
  });

  grid.addEventListener('pointermove', (event) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    if (!drag.on && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
    event.preventDefault();
    drag.on = true;
    drag.card.classList.add('dragging');
    document.body.classList.add('card-dragging');
    if (event.clientY < 90) scrollBy(0, -18);
    else if (event.clientY > innerHeight - 60) scrollBy(0, 18);

    const under = document.elementFromPoint(event.clientX, event.clientY);
    if (under === grid) return;
    clearMarks();
    drag.drop = null;
    const over = cardOf(under);
    if (!over || over === drag.card || !grid.contains(over) || over.dataset.pinned !== drag.card.dataset.pinned) return;
    const box = over.getBoundingClientRect();
    const stacked = getComputedStyle(grid).gridTemplateColumns.split(' ').length === 1;
    grid.classList.toggle('stacked', stacked);
    const after = stacked ? event.clientY > box.top + box.height / 2 : event.clientX > box.left + box.width / 2;
    over.classList.add(after ? 'drop-after' : 'drop-before');
    drag.drop = { id: over.dataset.id!, after };
  });
  grid.addEventListener('pointerup', (event) => { if (drag?.pointer === event.pointerId) endDrag(false); });
  grid.addEventListener('pointercancel', (event) => { if (drag?.pointer === event.pointerId) endDrag(true); });

  return { refresh, hold, release, paste, holding: () => Boolean(held) };
}
