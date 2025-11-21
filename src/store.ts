export const NONE = -1;
export const FLAG_FORCE_VARIATION = 1 << 1;

export const PROMO_ROLES = [undefined, 'knight', 'bishop', 'rook', 'queen'] as const;
export type PromoRole = (typeof PROMO_ROLES)[number];

export const encodeMove = (from: number, to: number, promo = 0): number =>
  (from | (to << 6) | (promo << 12)) & 0xffff;

export const moveFrom = (m: number): number => m & 63;
export const moveTo = (m: number): number => (m >> 6) & 63;
export const movePromo = (m: number): number => (m >> 12) & 7;

export const promoCode = (role: string | undefined): number => {
  const i = PROMO_ROLES.indexOf(role as PromoRole);
  return i > 0 ? i : 0;
};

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
  readonly textComments = new Map<number, string[]>();
  readonly nags = new Map<number, number[]>();

  source: Uint8Array | undefined;
  parseErrors: string[] = [];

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

  addChild(parent: number, from: number, to: number, promo: number): number {
    if (this.size === this.cap) this.reserve(this.cap * 2);
    const n = this.size++;
    this.parent[n] = parent;
    this.firstChild[n] = NONE;
    this.nextSibling[n] = NONE;
    this.move[n] = encodeMove(from, to, promo);
    this.ply[n] = this.ply[parent] + 1;
    this.flags[n] = 0;

    const first = this.firstChild[parent];
    if (first === NONE) {
      this.firstChild[parent] = n;
    } else {
      let s = first;
      while (this.nextSibling[s] !== NONE) s = this.nextSibling[s];
      this.nextSibling[s] = n;
    }
    return n;
  }

  childrenOf(n: number): number[] {
    const out: number[] = [];
    for (let c = this.firstChild[n]; c !== NONE; c = this.nextSibling[c]) out.push(c);
    return out;
  }

  childCount(n: number): number {
    let k = 0;
    for (let c = this.firstChild[n]; c !== NONE; c = this.nextSibling[c]) k++;
    return k;
  }

  isMainline(n: number): boolean {
    const p = this.parent[n];
    return p !== NONE && this.firstChild[p] === n;
  }

  subtreeSize(n: number): number {
    return this.subtreeNodes(n).length;
  }

  subtreeNodes(n: number): number[] {
    if (n <= 0 || n >= this.size) return [];
    const nodes: number[] = [];
    const pending = [n];
    while (pending.length) {
      const at = pending.pop()!;
      nodes.push(at);
      for (let c = this.firstChild[at]; c !== NONE; c = this.nextSibling[c]) pending.push(c);
    }
    return nodes;
  }

  detachSubtree(n: number): boolean {
    const p = n > 0 && n < this.size ? this.parent[n] : NONE;
    if (p === NONE) return false;
    if (this.firstChild[p] === n) {
      this.firstChild[p] = this.nextSibling[n];
    } else {
      let previous = this.firstChild[p];
      while (previous !== NONE && this.nextSibling[previous] !== n) previous = this.nextSibling[previous];
      if (previous === NONE) return false;
      this.nextSibling[previous] = this.nextSibling[n];
    }
    this.parent[n] = NONE;
    this.nextSibling[n] = NONE;
    return true;
  }

  promoteChild(n: number): boolean {
    const p = n > 0 && n < this.size ? this.parent[n] : NONE;
    if (p === NONE || this.firstChild[p] === n) return false;
    let previous = this.firstChild[p];
    while (previous !== NONE && this.nextSibling[previous] !== n) previous = this.nextSibling[previous];
    if (previous === NONE) return false;
    this.nextSibling[previous] = this.nextSibling[n];
    this.nextSibling[n] = this.firstChild[p];
    this.firstChild[p] = n;
    return true;
  }

  isDisplayedMainline(n: number): boolean {
    if (n <= 0 || n >= this.size) return false;
    for (let at = n; this.parent[at] !== NONE; at = this.parent[at]) {
      if (!this.isMainline(at) || (this.flags[at] & FLAG_FORCE_VARIATION) !== 0) return false;
    }
    return true;
  }

  variationRoot(n: number): number {
    for (let at = n; at > 0 && at < this.size; at = this.parent[at]) {
      if (!this.isMainline(at) || (this.flags[at] & FLAG_FORCE_VARIATION) !== 0) return at;
    }
    return NONE;
  }

  forceVariation(n: number): boolean {
    if (!this.isDisplayedMainline(n)) return false;
    const alternative = this.nextSibling[n];
    if (alternative !== NONE) return this.promoteChild(alternative);
    this.flags[n] |= FLAG_FORCE_VARIATION;
    return true;
  }

  promoteVariation(n: number): boolean {
    const root = this.variationRoot(n);
    if (root === NONE) return false;
    if ((this.flags[root] & FLAG_FORCE_VARIATION) !== 0) {
      this.flags[root] &= ~FLAG_FORCE_VARIATION;
      return true;
    }
    return this.promoteChild(root);
  }

  makeMainline(n: number): boolean {
    if (n <= 0 || n >= this.size) return false;
    let changed = false;
    for (const at of this.pathTo(n).slice(1)) {
      if ((this.flags[at] & FLAG_FORCE_VARIATION) !== 0) {
        this.flags[at] &= ~FLAG_FORCE_VARIATION;
        changed = true;
      }
      changed = this.promoteChild(at) || changed;
    }
    return changed;
  }

  duplicateAsVariation(n: number): number {
    if (!this.isMainline(n)) return NONE;
    const made = this.addChild(this.parent[n], moveFrom(this.move[n]), moveTo(this.move[n]), movePromo(this.move[n]));
    this.flags[made] = this.flags[n];
    return made;
  }

  pathTo(n: number): number[] {
    const out: number[] = [];
    for (let c = n; c !== NONE; c = this.parent[c]) out.push(c);
    return out.reverse();
  }

  clone(): GameTree {
    const copy = new GameTree(Math.max(1, this.size));
    copy.size = this.size;
    copy.parent.set(this.parent.subarray(0, this.size));
    copy.firstChild.set(this.firstChild.subarray(0, this.size));
    copy.nextSibling.set(this.nextSibling.subarray(0, this.size));
    copy.move.set(this.move.subarray(0, this.size));
    copy.ply.set(this.ply.subarray(0, this.size));
    copy.flags.set(this.flags.subarray(0, this.size));
    copy.source = this.source;
    copy.parseErrors = [...this.parseErrors];
    copy.headers = { ...this.headers };
    copy.startFen = this.startFen;
    for (const [node, ranges] of this.comments) copy.comments.set(node, ranges.map(([from, to]) => [from, to]));
    for (const [node, comments] of this.textComments) copy.textComments.set(node, [...comments]);
    for (const [node, nags] of this.nags) copy.nags.set(node, [...nags]);
    return copy;
  }

  get byteLength(): number {
    return this.size * 17;
  }
}
