import { describe, expect, it } from 'vitest';
import { mergeTrees, writeGame } from './export.js';
import { chaptersFrom, splitBranchesAt, treeOf } from './library.js';
import { scanGames } from './parser.js';
import { FLAG_FORCE_VARIATION } from './store.js';

const encode = (value: string): Uint8Array => new TextEncoder().encode(value);

describe('split and merge', () => {
  it('splits immediate continuations while retaining their common path and root', () => {
    const source = encode('[White "Line"]\n[Black "Test"]\n[Result "*"]\n\n1. e4 e5 (1... c5) 2. Nf3 *');
    const chapter = chaptersFrom(scanGames(source), source)[0];
    const tree = treeOf(chapter);
    const e4 = tree.firstChild[0];
    const split = splitBranchesAt(chapter, e4);
    expect(split.map((branch) => branch.label).sort()).toEqual(['c5', 'e5']);
    for (const branch of split) {
      const made = treeOf(branch.chapter);
      expect(made.startFen).toBe(tree.startFen);
      expect(made.childCount(0)).toBe(1);
      expect(made.childCount(made.firstChild[0])).toBe(1);
    }
  });

  it('combines compatible roots without deleting either source tree', () => {
    const aSource = encode('[Result "*"]\n\n1. e4 e5 *');
    const bSource = encode('[Result "*"]\n\n1. d4 d5 *');
    const a = treeOf(chaptersFrom(scanGames(aSource), aSource)[0]);
    const b = treeOf(chaptersFrom(scanGames(bSource), bSource)[0]);
    const before = [a.size, b.size];
    const result = mergeTrees([{ tree: a, comment: () => '' }, { tree: b, comment: () => '' }], 'Merged', 'Two lines');
    expect(result.tree.childCount(0)).toBe(2);
    expect([a.size, b.size]).toEqual(before);
  });

  it('preserves a forced variation through PGN export and reload', () => {
    const source = encode('[Result "*"]\n\n1. e4 e5 *');
    const tree = treeOf(chaptersFrom(scanGames(source), source)[0]);
    const e5 = tree.firstChild[tree.firstChild[0]];
    tree.forceVariation(e5);
    const pgn = new TextEncoder().encode(writeGame(tree, () => ''));
    const loaded = treeOf(chaptersFrom(scanGames(pgn), pgn)[0]);
    const loadedE5 = loaded.firstChild[loaded.firstChild[0]];
    expect(loaded.flags[loadedE5] & FLAG_FORCE_VARIATION).not.toBe(0);
  });
});
