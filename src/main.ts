import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './styles.css';

import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import { parseSquare } from 'chessops/util';

import type { GameIndexEntry } from './parse/scan.js';
import { parseGame } from './parse/tokenizer.js';
import { buildRows, type Row } from './tree/walk.js';
import { NONE, moveFrom, moveTo } from './tree/encode.js';
import { GameTree } from './tree/store.js';
import { Navigator, rootPosition, nodeMove, isNullMove, sanOf } from './engine/position.js';
import { createBoard, syncBoard } from './view/board.js';
import { MoveList } from './view/movelist.js';
import { ChapterList } from './view/chapters.js';
import { renderComment } from './markup/chessable.js';
import { putFile, lastFile } from './store/idb.js';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const els = {
  fileInput: $<HTMLInputElement>('file-input'),
  fileLabel: $('file-label'),
  filter: $<HTMLInputElement>('chapter-filter'),
  chaptersScroll: $('chapters-scroll'),
  chaptersContent: $('chapters-content'),
  movesScroll: $('moves-scroll'),
  movesContent: $('moves-content'),
  board: $('board'),
  branches: $('branches'),
  comment: $('comment'),
  gameTitle: $('game-title'),
  stats: $('corpus-stats'),
  overlay: $('overlay'),
  overlayMsg: $('overlay-msg'),
};

const decoder = new TextDecoder('utf-8', { fatal: false });

let bytes: Uint8Array | null = null;
let games: GameIndexEntry[] = [];
let tree: GameTree | null = null;
let nav: Navigator | null = null;
let rows: Row[] = [];

const board: Api = createBoard(els.board, onBoardMove);
const moveList = new MoveList(els.movesScroll, els.movesContent);
const chapterList = new ChapterList(els.chaptersScroll, els.chaptersContent);

const busy = (msg: string | null): void => {
  els.overlay.hidden = msg === null;
  if (msg) els.overlayMsg.textContent = msg;
};

async function loadBuffer(name: string, buffer: ArrayBuffer, cache: boolean): Promise<void> {
  busy(`Scanning ${name}…`);
  const t0 = performance.now();

  const worker = new Worker(new URL('./parse/worker.ts', import.meta.url), { type: 'module' });
  const result = await new Promise<{ games: GameIndexEntry[]; ms: number; buffer: ArrayBuffer }>((resolve) => {
    worker.onmessage = (e) => resolve(e.data);
    worker.postMessage({ buffer }, [buffer]);
  });
  worker.terminate();

  bytes = new Uint8Array(result.buffer);
  games = result.games;
  chapterList.setGames(games);
  els.filter.value = '';

  const total = performance.now() - t0;
  els.stats.textContent =
    `${games.length.toLocaleString()} chapters · ${(bytes.length / 1048576).toFixed(1)} MB · scanned in ${result.ms.toFixed(0)} ms (${total.toFixed(0)} ms total)`;

  if (cache) void putFile(name, bytes.slice().buffer);
  busy(null);
  if (games.length) openChapter(games[0]);
}

els.fileInput.addEventListener('change', async () => {
  const file = els.fileInput.files?.[0];
  if (!file) return;
  await loadBuffer(file.name, await file.arrayBuffer(), true);
});
els.fileLabel.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
});

document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) await loadBuffer(file.name, await file.arrayBuffer(), true);
});

els.filter.addEventListener('input', () => chapterList.filter(els.filter.value));

function openChapter(entry: GameIndexEntry): void {
  if (!bytes) return;
  const { tree: t } = parseGame(bytes, entry);
  tree = t;
  const root = rootPosition(t.startFen);
  nav = new Navigator(t, root);
  rows = buildRows(t, root);
  moveList.setRows(rows);
  els.gameTitle.textContent = entry.subtitle ? `${entry.title} — ${entry.subtitle}` : entry.title;
  board.set({ orientation: root.turn });
  render();
}

chapterList.onSelect = openChapter;
moveList.onSelect = (node) => { nav?.goTo(node); render(); };

function render(): void {
  if (!nav || !tree) return;
  const node = nav.node;
  const last = node === 0 || isNullMove(tree, node) ? undefined : nodeMove(tree, node);
  syncBoard(board, nav.position, last);
  moveList.selectNode(node);
  renderBranches();
  renderCommentPane();
}

function renderBranches(): void {
  els.branches.replaceChildren();
  if (!nav || !tree) return;
  const kids = tree.childrenOf(nav.node);
  if (kids.length < 2) return;

  const label = document.createElement('span');
  label.className = 'blabel';
  label.textContent = `${kids.length} moves`;
  els.branches.appendChild(label);

  const aimed = nav.choiceAt(nav.node);
  for (const k of kids) {
    const chip = document.createElement('button');
    chip.className = 'chip' + (k === aimed ? ' main' : '');
    chip.textContent = sanOf(tree, k, nav.position);
    chip.addEventListener('click', () => { nav?.goTo(k); render(); });
    els.branches.appendChild(chip);
  }
}

function renderCommentPane(): void {
  els.comment.replaceChildren();
  if (!nav || !tree || !bytes) return;
  const ranges = tree.comments.get(nav.node);
  if (!ranges) return;
  for (const [from, to] of ranges) {
    const p = document.createElement('div');
    p.className = 'cmt';
    p.appendChild(renderComment(decoder.decode(bytes.subarray(from, to))));
    els.comment.appendChild(p);
  }
}

function onBoardMove(from: Key, to: Key): void {
  if (!nav || !tree) { render(); return; }
  const f = parseSquare(from);
  const t = parseSquare(to);
  for (let c = tree.firstChild[nav.node]; c !== NONE; c = tree.nextSibling[c]) {
    if (moveFrom(tree.move[c]) === f && moveTo(tree.move[c]) === t) {
      nav.goTo(c);
      render();
      return;
    }
  }
  render();
}

document.addEventListener('keydown', (e) => {
  if (!nav) return;
  const target = e.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;

  let handled = true;
  switch (e.key) {
    case 'ArrowRight': case 'l': nav.forward(); break;
    case 'ArrowLeft':  case 'h': nav.back(); break;
    case 'ArrowDown':  nav.cycle(1); break;
    case 'ArrowUp':    nav.cycle(-1); break;
    case 'Home':       nav.toStart(); break;
    case 'End':        nav.toEnd(); break;
    case 'f':          board.toggleOrientation(); handled = true; break;
    default:           handled = false;
  }
  if (handled) { e.preventDefault(); render(); }
});

void (async () => {
  const cached = await lastFile();
  if (cached) {
    els.stats.textContent = `Reopening ${cached.name}…`;
    await loadBuffer(cached.name, cached.bytes, false);
  } else {
    els.stats.textContent = 'Drop a .pgn file anywhere, or use Open.';
  }
})();
