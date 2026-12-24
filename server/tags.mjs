import { OPENINGS } from './openings.mjs';

export const TAG_GROUPS = [
  { key: 'type', label: 'Type', one: true, tags: [
    ['repertoire', 'Repertoire'], ['games', 'Game collection'], ['endgames', 'Endgames'], ['puzzles', 'Puzzles'],
  ] },
  { key: 'focus', label: 'Focus', one: false, tags: [
    ['refutation', 'Refutation', 'How to punish a dubious opening'], ['novelties', 'Novelties', 'New or rarely played ideas'],
  ] },
  { key: 'level', label: 'Level', one: true, tags: [
    ['beginner', 'Beginner', 'About 0–1200'], ['intermediate', 'Intermediate', 'About 1200–1800'],
    ['advanced', 'Advanced', 'About 1800–2200'], ['master', 'Master', 'About 2200 and up'],
  ] },
  { key: 'style', label: 'Style', one: false, tags: [
    ['solid', 'Solid'], ['sharp', 'Sharp', 'Risky, tactical positions'], ['main-lines', 'Main lines'],
    ['low-theory', 'Low theory', 'Little to memorise'], ['gambits', 'Gambits'], ['traps', 'Traps'], ['offbeat', 'Offbeat'],
  ] },
  { key: 'time', label: 'Time control', one: false, tags: [
    ['blitz', 'Blitz/bullet'], ['rapid', 'Rapid'], ['classical', 'Classical'],
  ] },
  { key: 'status', label: 'Status', one: true, tags: [
    ['in-progress', 'In progress'], ['complete', 'Complete'],
  ] },
];

const RENAMED = { tricky: 'traps' };

const byId = new Map(TAG_GROUPS.flatMap((group) => group.tags.map(([id, label, hint]) => [id, { id, label, hint, group }])));
export const tagLabel = (id) => byId.get(id)?.label ?? '';
export const tagHint = (id) => byId.get(id)?.hint ?? '';
export const tagGroup = (id) => byId.get(id)?.group.key ?? '';
export const MAX_OPENINGS = 6;

export function cleanTags(value) {
  if (!Array.isArray(value)) return [];
  const chosen = new Map();
  for (const given of value) {
    const id = Object.hasOwn(RENAMED, given) ? RENAMED[given] : given;
    const tag = typeof id === 'string' ? byId.get(id) : undefined;
    if (!tag) continue;
    if (tag.group.one) for (const [other] of tag.group.tags) chosen.delete(other);
    chosen.set(id, true);
  }
  return [...byId.keys()].filter((id) => chosen.has(id));
}

export function tagsMatch(tags, wanted) {
  const known = wanted.filter((id) => byId.has(id));
  const has = cleanTags(tags);
  return [...new Set(known.map(tagGroup))].every((group) => known.some((id) => tagGroup(id) === group && has.includes(id)));
}

const comparable = (text) => String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f'’`]/g, '').toLowerCase()
  .replace(/defence/g, 'defense').replace(/centre/g, 'center').replace(/[^a-z0-9]+/g, ' ').trim();
const shown = (name) => name.replace(/Defense/g, 'Defence').replace(/'/g, '’');

export const OPENING_NAMES = (() => {
  const names = new Map();
  for (const { name, also } of OPENINGS) {
    const label = shown(name);
    const known = names.get(label) ?? new Set();
    for (const other of String(also).split(',').map((text) => text.trim()).filter(Boolean)) known.add(other);
    names.set(label, known);
  }
  return [...names].map(([name, also]) => ({ name, also: [...also] })).sort((a, b) => a.name.localeCompare(b.name));
})();
const openingLookup = new Map();
for (const { name, also } of OPENING_NAMES) {
  for (const spelling of [name, ...also]) if (!openingLookup.has(comparable(spelling))) openingLookup.set(comparable(spelling), name);
}

export const openingNamed = (text) => openingLookup.get(comparable(text)) ?? '';

export function cleanOpenings(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(openingNamed).filter(Boolean))].slice(0, MAX_OPENINGS);
}

export function linesIn(pgn) {
  let lines = 0, moves = false, depth = 0;
  const text = String(pgn ?? '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{') { const end = text.indexOf('}', i); i = end < 0 ? text.length : end; continue; }
    if (c === ';') { const end = text.indexOf('\n', i); i = end < 0 ? text.length : end; continue; }
    if (c === '[' && depth === 0 && (i === 0 || text[i - 1] === '\n')) {
      if (moves && text.startsWith('[Event ', i)) { lines++; moves = false; }
      const end = text.indexOf('\n', i); i = end < 0 ? text.length : end; continue;
    }
    if (c === '(') { depth++; if (moves) lines++; continue; }
    if (c === ')') { depth = Math.max(0, depth - 1); continue; }
    if (!moves && /[a-hKQRBNO]/.test(c) && /^(?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]|O-O)/.test(text.slice(i, i + 7))) moves = true;
  }
  return lines + (moves ? 1 : 0);
}

export const tagWords = (tags, openings) => [...cleanTags(tags).map(tagLabel), ...cleanOpenings(openings)].join('\n');

export function suggestedOpenings(index, limit = 4) {
  const shares = new Map();
  for (const [id, share] of Object.entries(index?.openings ?? {})) {
    const name = openingNamed(OPENINGS[Number(id)]?.name ?? '');
    if (name && share >= .25) shares.set(name, Math.max(shares.get(name) ?? 0, share));
  }
  return [...shares].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, limit).map(([name]) => name);
}

export function openingMatches(text, limit = 8) {
  const words = comparable(text).split(' ').filter(Boolean);
  if (!words.length) return [];
  return OPENING_NAMES
    .filter(({ name, also }) => { const all = comparable([name, ...also].join(' ')).split(' '); return words.every((word) => all.some((part) => part.startsWith(word))); })
    .sort((a, b) => a.name.length - b.name.length).slice(0, limit).map(({ name }) => name);
}
