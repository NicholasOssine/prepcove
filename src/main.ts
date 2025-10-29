import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import '@fontsource-variable/hanken-grotesk/wght.css';
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/noto-sans/wght.css';
import './styles.css';

import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const el = {
  boardWrap: $('board-wrap'), board: $('board'), evalBar: $('eval-bar'),
};

const mk = (tag: string, cls?: string, text?: string): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

const board: Api = Chessground(el.board, {
  coordinates: true,
  animation: { enabled: true, duration: 130 },
  highlight: { lastMove: true, check: true },
  movable: { free: false, color: 'both', showDests: true, events: {} },
  drawable: { enabled: true },
});

function sizeBoard(): void {
  const r = el.boardWrap.getBoundingClientRect();
  const evalWidth = el.evalBar.hidden ? 0 : 44;
  const side = Math.max(160, Math.floor(Math.min(r.width - evalWidth, r.height)));
  el.board.style.width = `${side}px`;
  el.board.style.height = `${side}px`;
  el.evalBar.style.height = `${side}px`;
  board.redrawAll();
}
new ResizeObserver(sizeBoard).observe(el.boardWrap);
window.addEventListener('orientationchange', () => setTimeout(sizeBoard, 60));

sizeBoard();
