const PUA = /[\uE000-\uF8FF\uFFFD]/g;

type Kind = 'Bracket' | 'BlockQuote' | 'Square' | 'Header' | 'Link';

const TOKENS: Record<string, { kind: Kind; open: boolean }> = {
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
         'StartBlockQuote', 'EndBlockQuote',
         'StartBracket', 'EndBracket', 'StartSquare', 'EndSquare'].join('|') + ')',
  'g',
);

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

  for (const part of text.split(TAG)) {
    if (!part) continue;

    const tok = TOKENS[part];
    if (tok) {
      if (tok.open) {
        const el = elementFor(tok.kind);
        top().appendChild(el);
        stack.push(el);
      } else if (stack.length) {
        stack.pop();
      }
      continue;
    }

    top().appendChild(document.createTextNode(part.replace(PUA, '')));
  }

  return frag;
}
