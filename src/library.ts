import { GameTree } from './store.js';
import { parseGame, type GameIndexEntry } from './parser.js';

export interface Chapter {
  id: number;
  title: string;
  subtitle: string;
  group: string;
  side?: 'white' | 'black';
  entry?: GameIndexEntry;
  tree?: GameTree;
  source?: Uint8Array;
}

let nextId = 1;

export const newUid = (): string => crypto.randomUUID();

export const makeChapter = (title: string, subtitle: string, tree?: GameTree, group = ''): Chapter =>
  ({ id: nextId++, title, subtitle, group, tree });

export const chaptersFrom = (games: GameIndexEntry[], source: Uint8Array, sourceId?: string, group = ''): Chapter[] =>
  games.map((entry) => ({ id: nextId++, uid: newUid(), title: entry.title, subtitle: entry.subtitle, group, entry, source, sourceId }));

export function treeOf(ch: Chapter): GameTree {
  if (!ch.tree) ch.tree = parseGame(ch.source!, ch.entry!).tree;
  return ch.tree;
}
