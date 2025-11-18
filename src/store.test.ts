import { describe, expect, it } from 'vitest';
import { FLAG_FORCE_VARIATION, GameTree, NONE } from './store.js';

describe('move-tree editing', () => {
  it('counts and detaches a complete continuation while promoting the next variation', () => {
    const tree = new GameTree();
    const main = tree.addChild(0, 12, 28, 0);
    tree.addChild(main, 52, 36, 0);
    const side = tree.addChild(0, 11, 27, 0);

    expect(tree.isMainline(main)).toBe(true);
    expect(tree.subtreeSize(main)).toBe(2);
    expect(tree.detachSubtree(main)).toBe(true);
    expect(tree.firstChild[0]).toBe(side);
    expect(tree.parent[main]).toBe(NONE);
    expect(tree.isMainline(side)).toBe(true);
  });

  it('forces a lone mainline continuation into a persistent sideline', () => {
    const tree = new GameTree();
    const main = tree.addChild(0, 12, 28, 0);
    tree.addChild(main, 52, 36, 0);
    expect(tree.forceVariation(main)).toBe(true);
    expect(tree.flags[main] & FLAG_FORCE_VARIATION).not.toBe(0);
    expect(tree.isDisplayedMainline(main)).toBe(false);
    expect(tree.promoteVariation(main)).toBe(true);
    expect(tree.isDisplayedMainline(main)).toBe(true);
  });

  it('promotes one variation level or the complete selected path', () => {
    const tree = new GameTree();
    const a = tree.addChild(0, 12, 28, 0);
    const b = tree.addChild(a, 52, 36, 0);
    const c = tree.addChild(a, 50, 34, 0);
    const d = tree.addChild(c, 6, 21, 0);
    const e = tree.addChild(c, 1, 18, 0);

    expect(tree.promoteVariation(e)).toBe(true);
    expect(tree.firstChild[c]).toBe(e);
    expect(tree.firstChild[a]).toBe(b);
    expect(tree.makeMainline(e)).toBe(true);
    expect(tree.firstChild[a]).toBe(c);
    expect(tree.firstChild[c]).toBe(e);
    expect(tree.isDisplayedMainline(e)).toBe(true);
    expect(d).not.toBe(NONE);
  });
});
