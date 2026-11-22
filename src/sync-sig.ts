export interface SyncChapter {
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
  fingerprint(JSON.stringify([meta.name, meta.groups ?? [], meta.side ?? '', meta.coverColour ?? 0]));
