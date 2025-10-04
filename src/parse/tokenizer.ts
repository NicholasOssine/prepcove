const SP = 0x20, TAB = 0x09, CR = 0x0d, LF = 0x0a;
const LBRACE = 0x7b, LPAREN = 0x28, RPAREN = 0x29;
const STAR = 0x2a, DOT = 0x2e, LBRACKET = 0x5b;
const isSpace = (c: number) => c === SP || c === TAB || c === CR || c === LF;
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;

const isSanChar = (c: number) =>
  (c >= 0x41 && c <= 0x5a) ||
  (c >= 0x61 && c <= 0x7a) ||
  (c >= 0x30 && c <= 0x39) ||
  c === 0x2d || c === 0x3d || c === 0x2b || c === 0x23 ||
  c === 0x21 || c === 0x3f || c === 0x40;
