export interface SyncChapter {
  uid: string;
  title: string;
  subtitle: string;
  group?: string;
  side?: 'white' | 'black';
  pgn: string;
}

export interface SyncMeta {
  name: string;
  groups?: string[];
  side?: 'white' | 'black';
  coverColour?: number;
  tags?: string[];
  openings?: string[];
}

export function fingerprint(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export const chapterSig = (chapter: Omit<SyncChapter, 'uid'>): string =>
  fingerprint([chapter.title, chapter.subtitle, chapter.group ?? '', chapter.side ?? '', chapter.pgn.trim()].join('\u0001'));

export const orderSig = (uids: string[]): string => fingerprint(uids.join(','));

export const metaSig = (meta: SyncMeta): string =>
  fingerprint(JSON.stringify([meta.name, meta.groups ?? [], meta.side ?? '', meta.coverColour ?? 0,
    ...(meta.tags?.length || meta.openings?.length ? [meta.tags ?? [], meta.openings ?? []] : [])]));

export interface SyncBase { chapters: Record<string, string>; order: string; meta: string }

export interface MergePlan {
  replace: string[];
  merge: string[];
  add: string[];
  remove: string[];
  order: string[];
  takeMeta: boolean;
  base: SyncBase;
}

function weave(primary: string[], extra: string[], keep: Set<string>): string[] {
  const result = primary.filter((uid) => keep.has(uid));
  const placed = new Set(result);
  extra.forEach((uid, index) => {
    if (placed.has(uid) || !keep.has(uid)) return;
    let at = 0;
    for (let k = index - 1; k >= 0; k--) {
      const found = result.indexOf(extra[k]);
      if (found >= 0) { at = found + 1; break; }
    }
    result.splice(at, 0, uid);
    placed.add(uid);
  });
  for (const uid of keep) if (!placed.has(uid)) result.push(uid);
  return result;
}

export function planMerge(
  local: { order: string[]; sigs: Map<string, string>; meta: string },
  base: SyncBase,
  remote: { order: string[]; chapters: { uid: string; sig: string }[]; meta: string },
): MergePlan {
  const plan: MergePlan = { replace: [], merge: [], add: [], remove: [], order: [], takeMeta: false, base: { chapters: { ...base.chapters }, order: '', meta: remote.meta } };
  for (const { uid, sig: theirs } of remote.chapters) {
    const was = base.chapters[uid];
    const mine = local.sigs.get(uid);
    if (mine === undefined) {
      if (was === undefined || theirs !== was) plan.add.push(uid);
    } else if (theirs !== was && mine !== theirs) {
      (mine === was ? plan.replace : plan.merge).push(uid);
    }
    plan.base.chapters[uid] = theirs;
  }
  const online = new Set(remote.order);
  for (const uid of local.order) {
    if (!online.has(uid) && base.chapters[uid] !== undefined && local.sigs.get(uid) === base.chapters[uid]) plan.remove.push(uid);
  }
  for (const uid of Object.keys(plan.base.chapters)) if (!online.has(uid)) delete plan.base.chapters[uid];
  const gone = new Set(plan.remove);
  const keep = new Set([...local.order.filter((uid) => !gone.has(uid)), ...plan.add]);
  const theirsMoved = orderSig(remote.order) !== base.order;
  const mineMoved = orderSig(local.order) !== base.order;
  plan.order = theirsMoved && !mineMoved ? weave(remote.order, local.order, keep) : weave(local.order, remote.order, keep);
  plan.base.order = orderSig(remote.order);
  plan.takeMeta = remote.meta !== base.meta && local.meta === base.meta;
  return plan;
}
