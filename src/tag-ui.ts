import { cleanTags, tagGroup, tagLabel } from '../server/tags.mjs';

export type CardSide = 'white' | 'black' | 'both' | undefined;

const sideText = (side: CardSide): string => side === 'white' ? 'White' : side === 'black' ? 'Black' : side === 'both' ? 'Both sides' : '';

export function shortOpening(name: string): string {
  const [family, rest] = name.split(': ');
  if (!rest) return family;
  const variation = rest.split(',')[0].replace(/ (Variation|Line|System)$/, '');
  return `${family.replace(/ (Defence|Opening|Game)$/, '')} ${variation}`;
}

export const linesText = (lines: number): string => `${lines.toLocaleString()} ${lines === 1 ? 'line' : 'lines'}`;

function chip(label: string, group: string, tag: 'span' | 'button' = 'span'): HTMLElement {
  const element = document.createElement(tag);
  element.className = 'tag-chip';
  element.dataset.group = group;
  element.textContent = label;
  return element;
}

export function cardTags(side: CardSide, tags: string[] = [], openings: string[] = [], max = 3): HTMLElement | null {
  const known = cleanTags(tags);
  const chips: [string, string, string][] = [
    ...(side ? [[sideText(side), sideText(side), 'side'] as [string, string, string]] : []),
    ...openings.slice(0, 1).map((name): [string, string, string] => [shortOpening(name), name, 'opening']),
    ...known.map((id): [string, string, string] => [tagLabel(id), tagLabel(id), tagGroup(id)]),
    ...openings.slice(1).map((name): [string, string, string] => [shortOpening(name), name, 'opening']),
  ];
  if (!chips.length) return null;
  const row = document.createElement('span');
  row.className = 'card-tags';
  for (const [label, , group] of chips.slice(0, max)) row.append(chip(label, group));
  if (chips.length > max) {
    const more = chip(`+${chips.length - max}`, 'more');
    row.append(more);
  }
  row.title = chips.map(([, full]) => full).join(' · ');
  return row;
}
