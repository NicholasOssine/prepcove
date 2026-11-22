import { describe, expect, test } from 'vitest';
import { orderSig, planMerge, type SyncBase } from './sync-sig.js';

const base = (chapters: Record<string, string>, order: string[], meta = 'm'): SyncBase => ({ chapters, order: orderSig(order), meta });
const local = (order: string[], sigs: Record<string, string>, meta = 'm') => ({ order, sigs: new Map(Object.entries(sigs)), meta });
const remote = (order: string[], chapters: Record<string, string>, meta = 'm') =>
  ({ order, chapters: Object.entries(chapters).map(([uid, sig]) => ({ uid, sig })), meta });

describe('live merge', () => {
  test('takes what changed online when nothing changed here', () => {
    const plan = planMerge(local(['a', 'b'], { a: '1', b: '1' }), base({ a: '1', b: '1' }, ['a', 'b']), remote(['a', 'b'], { b: '2' }));
    expect(plan.replace).toEqual(['b']);
    expect(plan.merge).toEqual([]);
    expect(plan.base.chapters).toEqual({ a: '1', b: '2' });
  });
  test('keeps an edit made here, and merges when both sides edited one entry', () => {
    const plan = planMerge(local(['a', 'b'], { a: 'mine', b: 'mine' }), base({ a: '1', b: '1' }, ['a', 'b']), remote(['a', 'b'], { b: 'theirs' }));
    expect(plan.replace).toEqual([]);
    expect(plan.merge).toEqual(['b']);
  });
  test('ignores an echo of its own change', () => {
    const plan = planMerge(local(['a'], { a: 'newer' }), base({ a: 'sent' }, ['a']), remote(['a'], { a: 'sent' }));
    expect(plan.replace).toEqual([]);
    expect(plan.merge).toEqual([]);
  });
  test('adds new entries where they were placed, and keeps entries only made here', () => {
    const plan = planMerge(local(['a', 'mine', 'b'], { a: '1', mine: 'x', b: '1' }), base({ a: '1', b: '1' }, ['a', 'b']),
      remote(['a', 'new', 'b'], { new: 'n' }));
    expect(plan.add).toEqual(['new']);
    expect(plan.order).toEqual(['a', 'new', 'mine', 'b']);
  });
  test('removes what was removed online, unless it was edited here', () => {
    const plan = planMerge(local(['a', 'b', 'c'], { a: '1', b: '1', c: 'edited' }), base({ a: '1', b: '1', c: '1' }, ['a', 'b', 'c']),
      remote(['a'], {}));
    expect(plan.remove).toEqual(['b']);
    expect(plan.order).toEqual(['a', 'c']);
    expect(plan.base.chapters).toEqual({ a: '1' });
  });
  test('an entry removed here stays removed, unless someone changed it since', () => {
    const untouched = planMerge(local(['a'], { a: '1' }), base({ a: '1', b: '1' }, ['a', 'b']), remote(['a', 'b'], { b: '1' }));
    expect(untouched.add).toEqual([]);
    const edited = planMerge(local(['a'], { a: '1' }), base({ a: '1', b: '1' }, ['a', 'b']), remote(['a', 'b'], { b: '2' }));
    expect(edited.add).toEqual(['b']);
  });
  test('a reorder online is followed, a reorder here is kept', () => {
    expect(planMerge(local(['a', 'b'], { a: '1', b: '1' }), base({ a: '1', b: '1' }, ['a', 'b']), remote(['b', 'a'], {})).order).toEqual(['b', 'a']);
    expect(planMerge(local(['b', 'a'], { a: '1', b: '1' }), base({ a: '1', b: '1' }, ['a', 'b']), remote(['a', 'b'], {})).order).toEqual(['b', 'a']);
  });
  test('the name follows whoever changed it', () => {
    expect(planMerge(local([], {}), base({}, [], 'm'), remote([], {}, 'renamed')).takeMeta).toBe(true);
    expect(planMerge(local([], {}, 'mine'), base({}, [], 'm'), remote([], {}, 'renamed')).takeMeta).toBe(false);
  });
});
