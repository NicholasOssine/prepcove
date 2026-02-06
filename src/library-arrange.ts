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

  return { refresh, hold, release, paste, holding: () => Boolean(held) };
}
