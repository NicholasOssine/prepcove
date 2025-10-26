export interface GameIndexEntry {}

const TAG_RE = /\[\s*(\w+)\s*"((?:[^"\\]|\\.)*)"\s*\]/g;

const EVENT = [0x5b, 0x45, 0x76, 0x65, 0x6e, 0x74];

const isEventTagAt = (b: Uint8Array, i: number): boolean => {
  for (let k = 0; k < EVENT.length; k++) if (b[i + k] !== EVENT[k]) return false;
  const after = b[i + EVENT.length];
  return after === 0x20 || after === 0x09;
};

export function scanGames(bytes: Uint8Array): GameIndexEntry[] {
  const starts: number[] = [];
  const n = bytes.length;

  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const contentStart = i;
  let inBrace = false, inSemi = false, inQuote = false, escaped = false;
  for (; i < n; i++) {
    const c = bytes[i];
    if (inBrace) { if (c === 0x7d) inBrace = false; continue; }
    if (inSemi) { if (c === 0x0a) inSemi = false; continue; }
    if (inQuote) {
      if (escaped) escaped = false;
      else if (c === 0x5c) escaped = true;
      else if (c === 0x22) inQuote = false;
      continue;
    }
    if (c === 0x7b) { inBrace = true; continue; }
    if (c === 0x3b) { inSemi = true; continue; }
    if (c === 0x22) { inQuote = true; continue; }
    if (c === 0x5b && isEventTagAt(bytes, i)) starts.push(i);
  }

  if (!starts.length && n > contentStart) starts.push(contentStart);

  const dec = new TextDecoder('utf-8', { fatal: false });
  const out: GameIndexEntry[] = [];

  for (let g = 0; g < starts.length; g++) {
    const start = starts[g];
    const end = g + 1 < starts.length ? starts[g + 1] : n;
    const head = dec.decode(bytes.subarray(start, Math.min(end, start + 2048)));
    const headers: Record<string, string> = {};
    TAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TAG_RE.exec(head)) !== null) {
      headers[m[1]] = m[2].replace(/\\(.)/g, '$1').replace(/[\uE000-\uF8FF\uFFFD]/g, '').trim();
    }

    out.push({});
  }
  return out;
}

const SP = 0x20, TAB = 0x09, CR = 0x0d, LF = 0x0a;

const isSpace = (c: number) => c === SP || c === TAB || c === CR || c === LF;
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;

const isSanChar = (c: number) =>
  (c >= 0x41 && c <= 0x5a) ||
  (c >= 0x61 && c <= 0x7a) ||
  (c >= 0x30 && c <= 0x39) ||
  c === 0x2d || c === 0x3d || c === 0x2b || c === 0x23 ||
  c === 0x21 || c === 0x3f || c === 0x40;

const cleanSan = (s: string): string => s.replace(/[!?+#]+$/, '');
