import { GameTree, NONE, moveFrom, moveTo, movePromo } from './store.js';
import { parseGame, type GameIndexEntry } from './parser.js';
import { rootPosition, applyNode, sanOf } from './position.js';

export interface Chapter {
  id: number;
  uid?: string;
  title: string;
  subtitle: string;
  group: string;
  side?: 'white' | 'black';
  entry?: GameIndexEntry;
  tree?: GameTree;
  sourceId?: string;
  source?: Uint8Array;
}

let nextId = 1;

export const newUid = (): string => crypto.randomUUID();

export const makeChapter = (title: string, subtitle: string, tree?: GameTree, group = ''): Chapter =>
  ({ id: nextId++, uid: newUid(), title, subtitle, group, tree });

export const chaptersFrom = (games: GameIndexEntry[], source: Uint8Array, sourceId?: string, group = ''): Chapter[] =>
  games.map((entry) => ({ id: nextId++, uid: newUid(), title: entry.title, subtitle: entry.subtitle, group, entry, source, sourceId }));

export function treeOf(ch: Chapter): GameTree {
  if (!ch.tree) ch.tree = parseGame(ch.source!, ch.entry!).tree;
  return ch.tree;
}

function copySubtree(src: GameTree, s: number, dst: GameTree, d: number): void {
  const packed = src.move[s];
  const n = dst.addChild(d, moveFrom(packed), moveTo(packed), movePromo(packed));
  dst.flags[n] = src.flags[s];
  const c = src.comments.get(s);
  if (c) dst.comments.set(n, c);
  const text = src.textComments.get(s);
  if (text) dst.textComments.set(n, [...text]);
  const g = src.nags.get(s);
  if (g) dst.nags.set(n, g);
  for (let k = src.firstChild[s]; k !== NONE; k = src.nextSibling[k]) copySubtree(src, k, dst, n);
}

function copyNodeData(src: GameTree, sourceNode: number, dst: GameTree, targetNode: number): void {
  dst.flags[targetNode] = src.flags[sourceNode];
  const comments = src.comments.get(sourceNode);
  if (comments) dst.comments.set(targetNode, [...comments]);
  const text = src.textComments.get(sourceNode);
  if (text) dst.textComments.set(targetNode, [...text]);
  const nags = src.nags.get(sourceNode);
  if (nags) dst.nags.set(targetNode, [...nags]);
}

function copySingleNode(src: GameTree, sourceNode: number, dst: GameTree, parent: number): number {
  const packed = src.move[sourceNode];
  const made = dst.addChild(parent, moveFrom(packed), moveTo(packed), movePromo(packed));
  copyNodeData(src, sourceNode, dst, made);
  return made;
}

export interface SplitBranch {
  chapter: Chapter;
  label: string;
}

export function splitBranchesAt(ch: Chapter, node: number): SplitBranch[] {
  const src = treeOf(ch);
  const continuations = src.childrenOf(node);
  if (continuations.length < 2) return [];

  const path = src.pathTo(node);
  let position = rootPosition(src.startFen);
  for (let index = 1; index < path.length; index++) position = applyNode(src, path[index], position);

  return continuations.map((continuation) => {
    const label = sanOf(src, continuation, position);
    const out = new GameTree(Math.max(256, Math.ceil(src.size / continuations.length)));
    out.source = src.source;
    out.startFen = src.startFen;
    out.headers = { ...src.headers };
    out.parseErrors = [...src.parseErrors];
    copyNodeData(src, 0, out, 0);

    let parent = 0;
    for (let index = 1; index < path.length; index++) parent = copySingleNode(src, path[index], out, parent);
    copySubtree(src, continuation, out, parent);

    return {
      label,
      chapter: makeChapter(`${ch.title} — ${label}`, ch.subtitle, out, ch.group),
    };
  });
}
