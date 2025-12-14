const sources = import.meta.glob('./styles/skin-*.css', {
  query: '?inline', import: 'default', eager: true,
}) as Record<string, string>;

export interface Skin {
  id: string;
  name: string;
  note: string;
  swatch: [string, string, string];
}

export const SKINS: Skin[] = [
  {
    id: 'pebble',
    name: 'Pebble',
    note: 'Black and white, nothing square.',
    swatch: ['#ffffff', '#000000', '#c3cfe7'],
  },
  {
    id: 'blueprint',
    name: 'Blueprint',
    note: 'Cyanotype at night, whiteprint by day. All line, no fill.',
    swatch: ['#0d2840', '#5e9cc9', '#f0b429'],
  },
  {
    id: 'informator',
    name: 'Informator',
    note: 'Cobalt on white, ruled like a reference volume.',
    swatch: ['#ffffff', '#1035a6', '#101014'],
  },
  {
    id: 'riso',
    name: 'Riso',
    note: 'Two-colour poster print: blue, fluorescent pink, no greys.',
    swatch: ['#f2f0e6', '#0b4fa2', '#ff4b8b'],
  },
];

const KEY = 'prepcove-skin';
const DEFAULT = 'pebble';

const cssFor = (id: string): string | undefined => sources[`./styles/skin-${id}.css`];

const isKnown = (id: string | null): id is string => !!id && SKINS.some((s) => s.id === id);

let active = DEFAULT;

const tag = document.createElement('style');
tag.id = 'skin';
document.head.appendChild(tag);

export const currentSkin = (): string => active;

export function applySkin(id: string, remember = true): void {
  active = id;
  tag.textContent = cssFor(id) ?? '';
  document.documentElement.dataset.skin = id;
  if (!remember) return;
  try { localStorage.setItem(KEY, id); } catch { }
}

export function restoreSkin(): void {
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { }
  applySkin(isKnown(saved) ? saved : DEFAULT, false);
}
