const BOARD_FIELD = /[pnbrqkPNBRQK1-8]+(?:\/[pnbrqkPNBRQK1-8]+){7}/;

const PUA = /[\uE000-\uF8FF\uFFFD]/g;

type Kind = 'FEN' | 'Bracket' | 'BlockQuote' | 'Square' | 'Header' | 'Link';

const TOKENS: Record<string, { kind: Kind; open: boolean }> = {
  StartFEN: { kind: 'FEN', open: true },
  EndFEN: { kind: 'FEN', open: false },
  StartBracket: { kind: 'Bracket', open: true },
  EndBracket: { kind: 'Bracket', open: false },
  StartBlockQuote: { kind: 'BlockQuote', open: true },
  EndBlockQuote: { kind: 'BlockQuote', open: false },
  StartSquare: { kind: 'Square', open: true },
  EndSquare: { kind: 'Square', open: false },
  HeaderStart: { kind: 'Header', open: true },
  HeaderEnd: { kind: 'Header', open: false },
  LinkStart: { kind: 'Link', open: true },
  LinkEnd: { kind: 'Link', open: false },
};

const TAG = new RegExp(
  '(' + ['HeaderStart', 'HeaderEnd', 'LinkStart', 'LinkEnd',
         'StartFEN', 'EndFEN', 'StartBlockQuote', 'EndBlockQuote',
         'StartBracket', 'EndBracket', 'StartSquare', 'EndSquare'].join('|') + ')',
  'g',
);

const PIECES: Record<string, string> = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
};

const square = (rank: number, file: number, glyph: string): HTMLElement => {
  const sq = document.createElement('span');
  sq.className = (rank + file) % 2 === 0 ? 'sq light' : 'sq dark';
  if (glyph) sq.textContent = glyph;
  return sq;
};

export function miniBoard(fen: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'mini-board';

  const boardPart = BOARD_FIELD.exec(fen)?.[0] ?? '';
  if (!boardPart) return wrap;

  const ranks = boardPart.split('/');
  for (let r = 0; r < 8; r++) {
    const row = ranks[r] ?? '8';
    let file = 0;
    for (const ch of row) {
      if (file >= 8) break;
      if (ch >= '1' && ch <= '8') {
        for (let k = 0; k < Number(ch) && file < 8; k++) wrap.appendChild(square(r, file++, ''));
      } else {
        wrap.appendChild(square(r, file++, PIECES[ch] ?? ''));
      }
    }
    while (file < 8) wrap.appendChild(square(r, file++, ''));
  }
  return wrap;
}

const elementFor = (kind: Kind): HTMLElement => {
  if (kind === 'BlockQuote') return document.createElement('blockquote');
  if (kind === 'Header') {
    const h = document.createElement('h4');
    h.className = 'ch-header';
    return h;
  }
  const el = document.createElement('span');
  el.className = `ch-${kind.toLowerCase()}`;
  return el;
};

export function renderComment(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const stack: HTMLElement[] = [];
  const top = (): Node => stack[stack.length - 1] ?? frag;

  let pendingFen: string[] | null = null;

  for (const part of text.split(TAG)) {
    if (!part) continue;

    const tok = TOKENS[part];
    if (tok) {
      if (tok.kind === 'FEN') {
        if (tok.open) { pendingFen = []; continue; }
        const fen = (pendingFen ?? []).join('');
        pendingFen = null;
        if (fen.trim()) top().appendChild(miniBoard(fen));
        continue;
      }
      if (tok.open) {
        const el = elementFor(tok.kind);
        top().appendChild(el);
        stack.push(el);
      } else if (stack.length) {
        stack.pop();
      }
      continue;
    }

    if (pendingFen) { pendingFen.push(part); continue; }
    top().appendChild(document.createTextNode(part.replace(PUA, '')));
  }

  return frag;
}
