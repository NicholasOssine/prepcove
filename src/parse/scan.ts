export interface GameIndexEntry {
  index: number;
  start: number;
  end: number;
  headers: Record<string, string>;
  title: string;
  subtitle: string;
  hasSetup: boolean;
}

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
  if (isEventTagAt(bytes, i)) starts.push(i);

  for (; i < n; i++) {
    if (bytes[i] !== 0x0a) continue;
    const j = i + 1;
    if (j < n && bytes[j] === 0x5b && isEventTagAt(bytes, j)) starts.push(j);
  }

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

    const white = headers.White ?? '';
    const black = headers.Black ?? '';
    const title = white && white !== '?' ? white : headers.Event && headers.Event !== '?' ? headers.Event : `Game ${g + 1}`;
    const subtitle = black && black !== '?' ? black : '';

    out.push({
      index: g,
      start,
      end,
      headers,
      title,
      subtitle,
      hasSetup: headers.SetUp === '1' || !!headers.FEN,
    });
  }
  return out;
}
