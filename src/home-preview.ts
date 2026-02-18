import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Chess } from 'chessops/chess';
import { chessgroundDests, chessgroundMove } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import { parseSquare, parseUci } from 'chessops/util';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

interface PreviewEntry {
  title: string;
  group: string;
  opening: string;
  uci: string[];
  evaluation: number;
}

const PREVIEW_ENTRIES: PreviewEntry[] = [
  {
    title: 'Najdorf · Main line', group: 'Open Sicilian', opening: 'Sicilian Defense: Najdorf Variation',
    uci: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6'], evaluation: .34,
  },
  {
    title: 'Classical', group: 'Open Sicilian', opening: 'Sicilian Defense: Classical Variation',
    uci: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'b8c6'], evaluation: .27,
  },
  {
    title: 'Alapin', group: 'Anti-Sicilians', opening: 'Sicilian Defense: Alapin Variation',
    uci: ['e2e4', 'c7c5', 'c2c3', 'g8f6', 'e4e5', 'f6d5', 'd2d4', 'c5d4', 'g1f3'], evaluation: .12,
  },
];

let previewEntryIndex = 0;
let previewMoves: { uci: string; san: string }[] = [];
let previewPly = 0;
let productPreviewBoard: Api | null = null;

function seedPreview(): void {
  if (previewMoves.length) return;
  const position = Chess.default();
  for (const uci of PREVIEW_ENTRIES[previewEntryIndex].uci) {
    const move = parseUci(uci);
    if (!move || !position.isLegal(move)) break;
    previewMoves.push({ uci, san: makeSanAndPlay(position, move) });
  }
}

function loadPreviewEntry(index: number): void {
  previewEntryIndex = index;
  previewMoves = [];
  seedPreview();
  previewPly = previewMoves.length;
  document.querySelectorAll<HTMLElement>('[data-preview-entry]').forEach((entry) => entry.classList.toggle('active', Number(entry.dataset.previewEntry) === index));
  $('preview-group-title').textContent = PREVIEW_ENTRIES[index].group;
  $('preview-entry-title').textContent = PREVIEW_ENTRIES[index].title;
  renderPreviewBoard();
}

function previewPosition(ply = previewPly): Chess {
  const position = Chess.default();
  for (const item of previewMoves.slice(0, ply)) {
    const move = parseUci(item.uci);
    if (move && position.isLegal(move)) position.play(move);
  }
  return position;
}

function renderPreviewMoves(): void {
  const container = document.getElementById('preview-moves');
  if (!container) return;
  const rows: string[] = [];
  for (let index = 0; index < previewMoves.length; index += 2) {
    const white = previewMoves[index];
    const black = previewMoves[index + 1];
    rows.push(`<p><i>${index / 2 + 1}.</i><button type="button" data-preview-ply="${index + 1}" class="${previewPly === index + 1 ? 'current' : ''}">${escapeHtml(white.san)}</button>${black ? `<button type="button" data-preview-ply="${index + 2}" class="${previewPly === index + 2 ? 'current' : ''}">${escapeHtml(black.san)}</button>` : '<span></span>'}</p>`);
  }
  if (previewEntryIndex === 0 && previewPly >= PREVIEW_ENTRIES[0].uci.length) {
    rows.push('<div class="preview-variation"><i>↳</i><button type="button" data-preview-uci="c1g5">6. Bg5</button><button type="button" data-preview-uci="c1e3">6. Be3</button></div>');
  }
  container.innerHTML = rows.join('');
}

function formatPreviewEval(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
}

function setPreviewEvaluation(value: number): void {
  const label = Math.abs(value) >= 99 ? (value > 0 ? '#+' : '#−') : formatPreviewEval(value);
  $('preview-eval-value').textContent = label;
  $('preview-eval').title = label;
  $('preview-eval').querySelector<HTMLElement>('span')!.style.height = `${Math.max(8, Math.min(92, 50 + value * 10))}%`;
}

function renderPreviewBoard(): void {
  if (!productPreviewBoard) return;
  const position = previewPosition();
  const last = previewPly ? parseUci(previewMoves[previewPly - 1]?.uci ?? '') : undefined;
  productPreviewBoard.set({
    fen: makeFen(position.toSetup()), turnColor: position.turn,
    lastMove: last ? (chessgroundMove(last) as Key[]) : undefined,
    movable: { color: position.turn, dests: chessgroundDests(position) },
  });
  const base = PREVIEW_ENTRIES[previewEntryIndex].evaluation;
  const evaluation = Math.max(-1.4, Math.min(1.4, base + (previewPly - PREVIEW_ENTRIES[previewEntryIndex].uci.length) * .06));
  setPreviewEvaluation(evaluation);
  document.querySelector('.preview-fork')!.textContent = previewMoves[previewPly]?.san ?? 'End of line';
  renderPreviewMoves();
}

function onPreviewMove(from: Key, to: Key): void {
  const position = previewPosition();
  const f = parseSquare(from), t = parseSquare(to);
  if (f === undefined || t === undefined) return renderPreviewBoard();
  const piece = position.board.get(f);
  const promotion = piece?.role === 'pawn' && (t < 8 || t >= 56) ? 'queen' as const : undefined;
  const move = { from: f, to: t, promotion };
  if (!position.isLegal(move)) return renderPreviewBoard();
  previewMoves.splice(previewPly);
  const san = makeSanAndPlay(position, move);
  previewMoves.push({ uci: `${from}${to}${promotion ? 'q' : ''}`, san });
  previewPly += 1;
  renderPreviewBoard();
}

function mountPreviewBoard(id: string, current: Api | null): Api {
  if (current) { current.redrawAll(); return current; }
  seedPreview();
  const position = previewPosition();
  return Chessground($(id), {
    fen: makeFen(position.toSetup()),
    coordinates: false,
    animation: { enabled: false },
    drawable: { enabled: false },
    draggable: { enabled: true },
    selectable: { enabled: true },
    movable: { free: false, color: position.turn, showDests: true, dests: chessgroundDests(position), events: { after: onPreviewMove } },
  });
}

function playPreviewUci(uci: string): void {
  const move = parseUci(uci);
  const position = previewPosition();
  if (!move || !position.isLegal(move)) return;
  previewMoves.splice(previewPly);
  previewMoves.push({ uci, san: makeSanAndPlay(position, move) });
  previewPly += 1;
  renderPreviewBoard();
}

export function showHomePreview(): void {
  productPreviewBoard = mountPreviewBoard('product-preview-board', productPreviewBoard);
  if (!previewPly) previewPly = previewMoves.length;
  renderPreviewBoard();
  requestAnimationFrame(() => productPreviewBoard?.redrawAll());
}

$('preview-flip').addEventListener('click', () => productPreviewBoard?.toggleOrientation());
$('preview-moves').addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-preview-ply]');
  if (!button) return;
  previewPly = Number(button.dataset.previewPly);
  renderPreviewBoard();
});
document.querySelector('.preview-analysis')!.addEventListener('click', (event) => {
  const uci = (event.target as HTMLElement).closest<HTMLElement>('[data-preview-uci]')?.dataset.previewUci;
  if (uci) playPreviewUci(uci);
});
document.querySelector('.preview-fork')!.addEventListener('click', () => {
  const next = previewMoves[previewPly]?.uci;
  if (next) playPreviewUci(next);
});
$('preview-entries-toggle').addEventListener('click', () => {
  document.querySelector('.preview-pebble')!.classList.toggle('entries-closed');
  window.setTimeout(() => productPreviewBoard?.redrawAll(), 220);
});
document.querySelectorAll<HTMLButtonElement>('[data-preview-entry]').forEach((entry) => {
  entry.addEventListener('click', () => loadPreviewEntry(Number(entry.dataset.previewEntry)));
});
document.querySelectorAll<HTMLButtonElement>('[data-preview-group]').forEach((group) => group.addEventListener('click', () => {
  const collapsed = group.classList.toggle('collapsed');
  const indices = group.dataset.previewGroup === 'open' ? [0, 1] : [2];
  for (const index of indices) document.querySelector<HTMLElement>(`[data-preview-entry="${index}"]`)!.hidden = collapsed;
}));
