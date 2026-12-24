import { MAX_OPENINGS, TAG_GROUPS, cleanTags, openingMatches, openingNamed, tagGroup, tagHint, tagLabel } from '../server/tags.mjs';

export type CardSide = 'white' | 'black' | 'both' | undefined;

const sideText = (side: CardSide): string => side === 'white' ? 'White' : side === 'black' ? 'Black' : side === 'both' ? 'Both sides' : '';

export function shortOpening(name: string): string {
  const [family, rest] = name.split(': ');
  if (!rest) return family;
  const variation = rest.split(',')[0].replace(/ (Variation|Line|System)$/, '');
  return `${family.replace(/ (Defence|Opening|Game)$/, '')} ${variation}`;
}

export const factsText = (side: CardSide, lines: number | undefined, ...more: string[]): string =>
  [sideText(side), lines ? linesText(lines) : '', ...more].filter(Boolean).join(' · ');

export const linesText = (lines: number): string => `${lines.toLocaleString()} ${lines === 1 ? 'line' : 'lines'}`;

function chip(label: string, group: string, tag: 'span' | 'button' = 'span'): HTMLElement {
  const element = document.createElement(tag);
  element.className = 'tag-chip';
  element.dataset.group = group;
  element.textContent = label;
  return element;
}

export function cardTagLine(tags: string[] = [], openings: string[] = []): HTMLElement | null {
  const chips: [string, string, string][] = [
    ...openings.map((name): [string, string, string] => [shortOpening(name), name, 'opening']),
    ...cleanTags(tags).map((id): [string, string, string] => [tagLabel(id), tagLabel(id), tagGroup(id)]),
  ];
  if (!chips.length) return null;
  const row = document.createElement('span');
  row.className = 'card-tag-line';
  row.title = chips.map(([, full]) => full).join(' · ');
  const all = chips.map(([label, , group]) => chip(label, group));
  const more = chip('', 'more');
  const GAP = 4;
  const fit = () => {
    row.replaceChildren(...all);
    if (row.scrollWidth <= row.clientWidth + 1) return;
    more.textContent = `+${all.length}`;
    row.append(more);
    const room = row.clientWidth - more.offsetWidth - GAP;
    const widths = all.map((item) => item.offsetWidth);
    let used = 0;
    const kept = all.filter((_, n) => {
      if (used + widths[n] > room) return false;
      used += widths[n] + GAP;
      return true;
    });
    const shown = kept.length ? kept : all.slice(0, 1);
    more.textContent = `+${all.length - shown.length}`;
    row.replaceChildren(...shown, more);
  };
  let width = -1;
  new ResizeObserver(() => { if (row.clientWidth !== width) { width = row.clientWidth; fit(); } }).observe(row);
  row.append(...all);
  return row;
}

export function tagFilter(initial: string[], change: () => void): { button: HTMLButtonElement; panel: HTMLElement; value: () => string[]; clear: () => void } {
  let chosen = cleanChoice(initial);
  let open = false;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn tag-filter-button';
  button.setAttribute('aria-controls', 'discover-tags');
  const panel = document.createElement('div');
  panel.className = 'tag-filter';
  panel.id = 'discover-tags';
  const paint = () => {
    button.innerHTML = '<span></span><svg class="i" viewBox="0 0 20 20" aria-hidden="true"><path d="M6 8.5 10 12.5 14 8.5"/></svg>';
    button.firstElementChild!.textContent = chosen.length ? `Tags (${chosen.length})` : 'Tags';
    button.setAttribute('aria-expanded', String(open));
    panel.hidden = !open && !chosen.length;
    panel.classList.toggle('open', open);
    panel.replaceChildren(...(open ? TAG_GROUPS.map((group) => {
      const row = document.createElement('div');
      row.className = 'tag-row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', group.label);
      const label = document.createElement('span');
      label.className = 'tag-filter-label';
      label.textContent = group.label;
      row.append(label, ...group.tags.map(([id]) => {
        const item = chip(tagLabel(id), group.key, 'button') as HTMLButtonElement;
        item.type = 'button';
        item.dataset.tag = id;
        item.title = tagHint(id);
        item.setAttribute('aria-pressed', String(chosen.includes(id)));
        item.addEventListener('click', () => toggle(id));
        return item;
      }));
      return row;
    }) : chosen.map((id) => {
      const item = chip(tagLabel(id), tagGroup(id));
      item.classList.add('chosen');
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.textContent = '×';
      drop.setAttribute('aria-label', `Remove ${tagLabel(id)}`);
      drop.addEventListener('click', () => { toggle(id); (panel.querySelector('button') ?? button).focus(); });
      item.append(drop);
      return item;
    })));
  };
  const toggle = (id: string) => {
    chosen = chosen.includes(id) ? chosen.filter((other) => other !== id) : cleanChoice([...chosen, id]);
    paint();
    if (open) panel.querySelector<HTMLElement>(`[data-tag="${id}"]`)?.focus();
    change();
  };
  button.addEventListener('click', () => { open = !open; paint(); });
  paint();
  return { button, panel, value: () => [...chosen], clear: () => { chosen = []; paint(); } };
}
const cleanChoice = (ids: string[]): string[] => TAG_GROUPS.flatMap((group) => group.tags.map(([id]) => id)).filter((id) => ids.includes(id));

export function openingAutocomplete(input: HTMLInputElement, pick: (name: string) => void): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'opening-box';
  const list = document.createElement('ul');
  list.className = 'opening-suggest';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.autocomplete = 'off';
  input.setAttribute('autocorrect', 'off');
  let matches: string[] = [], active = 0;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const paint = () => {
    list.replaceChildren(...matches.map((name, n) => {
      const item = document.createElement('li');
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(n === active));
      const [family, rest] = name.split(': ');
      item.innerHTML = rest ? '<strong></strong><span></span>' : '<strong></strong>';
      item.querySelector('strong')!.textContent = rest ? `${family}: ` : family;
      if (rest) item.querySelector('span')!.textContent = rest;
      item.addEventListener('mousedown', (event) => { event.preventDefault(); choose(name); });
      return item;
    }));
    list.hidden = !matches.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  };
  const choose = (name: string) => { close(); pick(name); };
  input.addEventListener('input', () => {
    matches = input.value.trim() ? openingMatches(input.value, 8) : [];
    active = 0;
    paint();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!matches.length) return;
      event.preventDefault();
      active = (active + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
      paint();
    } else if (event.key === 'Enter' && !list.hidden && matches[active]) {
      event.preventDefault();
      choose(matches[active]);
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault(); event.stopPropagation();
      close();
    }
  });
  input.addEventListener('blur', close);
  input.replaceWith(wrap);
  wrap.append(input, list);
  return wrap;
}

export function pickOpening(): Promise<string> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'sharing-dialog opening-dialog';
    dialog.setAttribute('aria-label', 'Add an opening');
    const head = document.createElement('header');
    head.className = 'sharing-dialog-head';
    head.innerHTML = '<h2>Add an opening</h2>';
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'icon-btn';
    closeButton.setAttribute('aria-label', 'Close');
    closeButton.innerHTML = '<svg class="i" viewBox="0 0 20 20" aria-hidden="true"><path d="m5.8 5.8 8.4 8.4M14.2 5.8l-8.4 8.4"/></svg>';
    head.append(closeButton);
    const input = document.createElement('input');
    input.className = 'opening-input';
    input.placeholder = 'Add an opening, such as Najdorf';
    input.setAttribute('aria-label', 'Opening');
    const note = document.createElement('small');
    note.className = 'tag-note';
    let picked = '';
    const done = (name: string) => { picked = name; dialog.close(); };
    const box = openingAutocomplete(input, done);
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.defaultPrevented) return;
      event.preventDefault();
      const name = openingNamed(input.value) || openingMatches(input.value, 1)[0];
      if (name) done(name);
      else if (input.value.trim()) note.textContent = 'No opening by that name. Try another spelling.';
    });
    input.addEventListener('input', () => { note.textContent = ''; });
    closeButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { dialog.remove(); resolve(picked); });
    dialog.append(head, box, note);
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
  });
}

export function tagEditor(initial: { tags?: string[]; openings?: string[] }, suggested: Promise<string[]>): {
  element: HTMLElement; value: () => { tags: string[]; openings: string[] }; suggest: (names: string[]) => void;
} {
  let tags = cleanTags(initial.tags ?? []);
  let openings = [...initial.openings ?? []];
  let suggestions: string[] = [];
  const element = document.createElement('div');
  element.className = 'tag-editor';

  for (const group of TAG_GROUPS) {
    const row = document.createElement('div');
    row.className = 'tag-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', group.label);
    const paint = () => row.querySelectorAll<HTMLButtonElement>('button').forEach((button) => button.setAttribute('aria-pressed', String(tags.includes(button.dataset.tag!))));
    for (const [id] of group.tags) {
      const button = chip(tagLabel(id), group.key, 'button') as HTMLButtonElement;
      button.type = 'button';
      button.classList.add('option');
      button.dataset.tag = id;
      if (tagHint(id)) button.title = tagHint(id);
      button.addEventListener('click', () => {
        tags = tags.includes(id) ? tags.filter((other) => other !== id) : cleanTags([...tags, id]);
        paint();
      });
      row.append(button);
    }
    paint();
    element.append(row);
  }

  const openingRow = document.createElement('div');
  openingRow.className = 'tag-row';
  openingRow.setAttribute('role', 'group');
  openingRow.setAttribute('aria-label', 'Openings');
  const other = chip('Other opening…', 'opening', 'button') as HTMLButtonElement;
  other.type = 'button';
  other.classList.add('other');
  other.addEventListener('click', async () => {
    const name = await pickOpening();
    if (name && !openings.includes(name) && openings.length < MAX_OPENINGS) openings.push(name);
    paintOpenings();
    other.focus();
  });
  const paintOpenings = () => {
    const shown = [...openings, ...suggestions.filter((name) => !openings.includes(name))];
    openingRow.replaceChildren(...shown.map((name) => {
      const button = chip(name, 'opening', 'button') as HTMLButtonElement;
      button.type = 'button';
      button.classList.add('option');
      button.setAttribute('aria-pressed', String(openings.includes(name)));
      if (suggestions.includes(name)) button.title = 'Spotted in its moves';
      button.addEventListener('click', () => {
        if (openings.includes(name)) openings = openings.filter((one) => one !== name);
        else if (openings.length < MAX_OPENINGS) openings.push(name);
        paintOpenings();
      });
      return button;
    }), other);
    other.disabled = openings.length >= MAX_OPENINGS;
    other.title = other.disabled ? `Up to ${MAX_OPENINGS} openings` : 'Find an opening by name';
  };
  const suggest = (names: string[]) => { suggestions = names; paintOpenings(); };
  void suggested.then(suggest).catch(() => undefined);
  element.append(openingRow);
  paintOpenings();
  return { element, value: () => ({ tags: [...tags], openings: [...openings] }), suggest };
}
