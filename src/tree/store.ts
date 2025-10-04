import { NONE } from './encode.js';

export type ByteRange = readonly [number, number];

export class GameTree {
  parent!: Int32Array;
  firstChild!: Int32Array;
  nextSibling!: Int32Array;
  move!: Uint16Array;
  ply!: Uint16Array;
  flags!: Uint8Array;

  size = 0;
  private cap = 0;

  readonly comments = new Map<number, ByteRange[]>();
  readonly nags = new Map<number, number[]>();

  headers: Record<string, string> = {};
  startFen: string | undefined;

  constructor(initialCapacity = 1024) {
    this.reserve(initialCapacity);
    this.size = 1;
    this.parent[0] = NONE;
    this.firstChild[0] = NONE;
    this.nextSibling[0] = NONE;
    this.move[0] = 0;
    this.ply[0] = 0;
    this.flags[0] = 0;
  }

  private reserve(n: number): void {
    if (n <= this.cap) return;
    const grow = <T extends Int32Array | Uint16Array | Uint8Array>(
      old: T | undefined,
      make: (len: number) => T,
    ): T => {
      const next = make(n);
      if (old) next.set(old);
      return next;
    };
    this.parent = grow(this.parent, (l) => new Int32Array(l));
    this.firstChild = grow(this.firstChild, (l) => new Int32Array(l));
    this.nextSibling = grow(this.nextSibling, (l) => new Int32Array(l));
    this.move = grow(this.move, (l) => new Uint16Array(l));
    this.ply = grow(this.ply, (l) => new Uint16Array(l));
    this.flags = grow(this.flags, (l) => new Uint8Array(l));
    this.cap = n;
  }
}
