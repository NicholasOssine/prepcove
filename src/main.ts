import { COVER_COUNT, coverColourVar } from './cover.js';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import './pieces.css';
import '@fontsource-variable/hanken-grotesk/wght.css';
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/noto-sans/wght.css';
import './styles.css';

import { infoTip } from './tip.js';
import './required.js';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import { connectLichess, forgetLichess, lichessLanding, lichessToken } from './lichess.js';
import { chessgroundDests, chessgroundMove } from 'chessops/compat';
import { makeFen, parseFen } from 'chessops/fen';
import { makeUci, parseSquare, parseUci } from 'chessops/util';
import { makeSanAndPlay } from 'chessops/san';
import { Chess } from 'chessops/chess';

import { FLAG_FORCE_VARIATION, GameTree, NONE, moveFrom, moveTo, movePromo, promoCode } from './store.js';
import { scanGames, parseGame, parseComment, formatCp, type Annotation } from './parser.js';
import { Navigator, rootPosition, nodeMove, isNullMove, sanOf, applyNode, moveLabel, isWhitePly } from './position.js';
import { buildBook, checkGame, missingReplies, movesOfPgn, opponentPositions, type Book, type Outcome, type Spot } from './repertoire-check.js';
import { VirtualList } from './virtual-list.js';
import { chaptersFrom, makeChapter, newUid, treeOf, splitBranchesAt, type Chapter } from './library.js';
import { chapterSig, metaSig, type MergePlan, type SyncChapter, type SyncMeta } from './sync-sig.js';
import { download, safeName, writeGame, mergeTrees } from './export.js';
import { LocalEngine, type EngineLine, type EngineScore, type EngineUpdate } from './engine.js';
import type { CollectionChanges, CollectionSnapshot, LiveState, SharedPosition } from './sharing-types.js';
import { createTrainer } from './training-view.js';
import { moveSound, warmSounds } from './sounds.js';
import { agreedSide, voteOf, type Side, type SideVote } from './side.js';
import { advanceSelection, draggedIds, moveEntriesBeside, moveEntriesToGroup, moveGroup } from './entry-actions.js';
import {
  getSource, listSources, listWorkspaces, loadWorkspace, removeSource, trashWorkspace,
  markWorkspaceOpened,
  loadTrainingReviews, storeTrainingReview,
  storeSource, storeWorkspace,
  type OnlineLink,
  type StoredChapter,
  type StoredWorkspace,
} from './storage.js';
import { tagEditor } from './tag-ui.js';
import { readCollection } from './library-search.js';
import { MAX_OPENINGS, openingNamed, suggestedOpenings } from '../server/tags.mjs';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const el = {
  fileInput: $<HTMLInputElement>('file-input'),
  collectionBrowser: $('collection-browser'), collectionName: $('collection-name'),
  collectionMenu: $('collection-menu'), collectionCrumb: $('workspace-collection'),
  filter: $<HTMLInputElement>('chapter-filter'),
  addEntry: $('add-entry'),
  listBar: $('list-bar'), sectionName: $('section-name'), listed: $('listed'),
  groupDock: $('group-dock'),
  chapScroll: $('chapters-scroll'), chapContent: $('chapters-content'),
  chapToggle: $('chapters-toggle'), chapClose: $('chapters-close'),
  boardWrap: $('board-wrap'), board: $('board'), flip: $('flip'), themeToggle: $('theme-toggle'),
  evalBar: $('eval-bar'), evalWhite: $('eval-white'), evalValue: $('eval-value'),
  forks: $('forks'),
  movesTab: $('moves-tab'), trainTab: $('train-tab'),
  movesView: $('moves-view'), explorerView: $('explorer-view'), engineView: $('engine-view'), trainView: $('training-panel'),
  moveScroll: $('moves-scroll'), moves: $('moves'),
  commentComposer: $<HTMLFormElement>('comment-composer'), commentMove: $('comment-move'),
  commentText: $<HTMLTextAreaElement>('comment-text'), commentClose: $('comment-close'),
  commentCancel: $('comment-cancel'), commentRemove: $('comment-remove'),
  groupTitle: $('group-title'), entryTitle: $('entry-title'),
  explorerTabs: $('explorer-tabs'), explorerFilters: $('explorer-filters'),
  openingName: $('opening-name'), explorerResults: $('explorer-results'),
  engineToggle: $('engine-toggle'), engineStatus: $('engine-status'),
  engineLines: $<HTMLSelectElement>('engine-lines'), engineDepth: $<HTMLSelectElement>('engine-depth'),
  engineLinesList: $('engine-lines-list'),
  welcome: $('welcome'), welcomePaste: $('welcome-paste'), welcomeNew: $('welcome-new'),
  menu: $('menu'), scrim: $('scrim'), toast: $('toast'),
  modal: $('modal'), modalTitle: $('modal-title'),
  modalBody: $('modal-body'), modalClose: $('modal-close'),
};

const CHAPTER_ROW = 56;
const INLINE_BUDGET = 3000;
const LINE_BUDGET = 24;
const decoder = new TextDecoder('utf-8', { fatal: false });

let chapters: Chapter[] = [];
let shown: Chapter[] = [];
let matchedChapters: Chapter[] = [];
type EntryListRow = { kind: 'group'; group: string; count: number } | { kind: 'chapter'; chapter: Chapter };
let entryListRows: EntryListRow[] = [];
const collapsedGroups = new Set<string>();
let collectionGroups: string[] = [];
let collectionId = 'current';
let collectionName = 'My collection';
let collectionCreatedAt = Date.now();
let collectionPinned = false;
let collectionSide: Side | undefined;
let sharedReadOnly = false;
let collectionAttribution: StoredWorkspace['attribution'];
let collectionOnline: StoredWorkspace['online'];
let collectionCoverColour = 0;
let collectionTags: string[] = [];
let collectionOpenings: string[] = [];
const defaultCoverColour = (id: string): number => [...id].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 6;
document.addEventListener('prepcove:cover-colour', (event) => {
  const detail = (event as CustomEvent<{ id: string; colour: number }>).detail;
  if (detail.id === collectionId) collectionCoverColour = detail.colour;
});
const selected = new Set<number>();
let selectionAnchor: number | null = null;
let current: Chapter | null = null;
let tree: GameTree | null = null;
let nav: Navigator | null = null;
let elOfNode = new Map<number, HTMLElement>();
let currentEl: HTMLElement | null = null;
const folded = new WeakMap<HTMLElement, { node: number; pos: Chess; depth: number; tail?: boolean }>();
let revealedPath = new Set<number>();

interface UndoChapterState {
  chapter: Chapter;
  title: string;
  subtitle: string;
  group: string;
  side: Chapter['side'];
  entry: Chapter['entry'];
  tree: GameTree | undefined;
  headers: Record<string, string> | undefined;
}

interface UndoState {
  label: string;
  chapters: UndoChapterState[];
  groups: string[];
  colours: Record<string, string>;
  collapsed: string[];
  collectionName: string;
  coverColour: number;
  side: Side | undefined;
  tags: string[];
  openings: string[];
  selected: number[];
  anchor: number | null;
  current: Chapter | null;
  navNode: number;
  editedTree?: GameTree;
}

const undoStack: UndoState[] = [];
const UNDO_LIMIT = 30;

function captureUndo(label: string, includeTree = false): UndoState {
  return {
    label,
    chapters: chapters.map((chapter) => ({
      chapter, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group,
      side: chapter.side, entry: chapter.entry, tree: chapter.tree, headers: chapter.tree ? { ...chapter.tree.headers } : undefined,
    })),
    groups: [...collectionGroups],
    colours: { ...groupColours },
    collapsed: [...collapsedGroups],
    collectionName,
    coverColour: collectionCoverColour,
    side: collectionSide,
    tags: [...collectionTags],
    openings: [...collectionOpenings],
    selected: [...selected],
    anchor: selectionAnchor,
    current,
    navNode: nav?.node ?? 0,
    editedTree: includeTree && tree ? tree.clone() : undefined,
  };
}

function commitUndo(state: UndoState): void {
  undoStack.push(state);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
}

function rememberUndo(label: string, includeTree = false): void {
  commitUndo(captureUndo(label, includeTree));
}

function undoLastAction(): void {
  const state = undoStack.pop();
  if (!state) { toast('Nothing to undo'); return; }
  closeMenu(); closeModal(); closeCommentComposer(false);
  chapters = state.chapters.map(({ chapter }) => chapter);
  for (const saved of state.chapters) {
    saved.chapter.title = saved.title;
    saved.chapter.subtitle = saved.subtitle;
    saved.chapter.group = saved.group;
    saved.chapter.side = saved.side;
    saved.chapter.entry = saved.entry;
    saved.chapter.tree = saved.tree;
    if (saved.chapter.tree && saved.headers) saved.chapter.tree.headers = { ...saved.headers };
  }
  if (state.editedTree && state.current) state.current.tree = state.editedTree;
  collectionGroups = [...state.groups];
  groupColours = { ...state.colours };
  collapsedGroups.clear();
  for (const group of state.collapsed) collapsedGroups.add(group);
  collectionName = state.collectionName;
  collectionCoverColour = state.coverColour;
  collectionSide = state.side;
  collectionTags = [...state.tags];
  collectionOpenings = [...state.openings];
  selected.clear();
  for (const id of state.selected) selected.add(id);
  selectionAnchor = state.anchor;
  saveGroupColours(); saveCollapsedGroups();
  void refreshCollectionPicker();
  applyFilter();
  if (state.current && chapters.includes(state.current)) {
    openChapter(state.current);
    if (nav && state.navNode > 0 && tree?.pathTo(state.navNode)[0] === 0) nav.goTo(state.navNode);
    render();
  } else clearViewer();
  schedulePersist();
  toast(`Undid ${state.label}`);
}

const mk = (tag: string, cls?: string, text?: string): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function toast(msg: string): void {
  el.toast.textContent = msg;
  el.toast.hidden = true;
  void el.toast.offsetWidth;
  el.toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.toast.hidden = true; }, 3600);
}
let toastTimer = 0;

const PATHS = {
  side: '<circle cx="10" cy="10" r="6.6"/><path d="M10 3.4v13.2a6.6 6.6 0 0 0 0-13.2Z" fill="currentColor"/>',
  train: '<path d="M16.2 8.2A6.6 6.6 0 1 0 16.6 11M16.6 4.4v3.9h-3.9"/>',
  share: '<path d="M10 12.6V3.4M6.8 6.4 10 3.2l3.2 3.2M4.6 11v4.4a1.4 1.4 0 0 0 1.4 1.4h8a1.4 1.4 0 0 0 1.4-1.4V11"/>',
  plus: '<path d="M10 4.8v10.4M4.8 10h10.4"/>',
  gear: '<path d="M9 2.4h2l.5 2 1.5.6 1.8-1 1.4 1.4-1 1.8.6 1.5 2 .5v2l-2 .5-.6 1.5 1 1.8-1.4 1.4-1.8-1-1.5.6-.5 2H9l-.5-2-1.5-.6-1.8 1-1.4-1.4 1-1.8-.6-1.5-2-.5v-2l2-.5.6-1.5-1-1.8L5.2 4l1.8 1 1.5-.6.5-2Z"/><circle cx="10" cy="10" r="2.7"/>',
  file: '<path d="M11.5 2.9H6.2a1.8 1.8 0 0 0-1.8 1.8v10.6a1.8 1.8 0 0 0 1.8 1.8h7.6a1.8 1.8 0 0 0 1.8-1.8V6.9zM11.4 2.9v4h4.2"/>',
  clipboard: '<path d="M7.6 4.1H6.2a1.6 1.6 0 0 0-1.6 1.6v9.6a1.6 1.6 0 0 0 1.6 1.6h7.6a1.6 1.6 0 0 0 1.6-1.6V5.7a1.6 1.6 0 0 0-1.6-1.6h-1.4"/><rect x="7.6" y="2.6" width="4.8" height="3" rx="1.1"/>',
  archive: '<rect x="3" y="4.2" width="14" height="3.4" rx="1.2"/><path d="M4.4 7.6v7a1.6 1.6 0 0 0 1.6 1.6h8a1.6 1.6 0 0 0 1.6-1.6v-7M8.2 10.6h3.6"/>',
  pencil: '<path d="m13.2 3.6 3.2 3.2M14.4 2.4a1.7 1.7 0 0 1 2.4 2.4L6.6 15h-2.6v-2.6z"/>',
  comment: '<path d="M4.2 4.1h11.6a1.7 1.7 0 0 1 1.7 1.7v6.5a1.7 1.7 0 0 1-1.7 1.7H9l-4.4 3v-3.2a1.7 1.7 0 0 1-1.4-1.7V5.8a1.7 1.7 0 0 1 1-1.7Z"/>',
  branch: '<path d="M5 3.5v3.2A3.3 3.3 0 0 0 8.3 10h6.2M10.8 6.4 14.5 10l-3.7 3.6M5 10v6.5"/>',
  download: '<path d="M10 2.8v9.3M6.5 8.8l3.5 3.5 3.5-3.5M3.5 15.2v1.6h13v-1.6"/>',
  merge: '<path d="M6.5 3.5v4.2c0 2 1.6 3.6 3.6 3.6h3.4M13.5 3.5v4.2c0 2-1.6 3.6-3.6 3.6M13.5 11.3v5.2"/>',
  group: '<path d="M3.2 6.2h5l1.5 1.7h7.1v7.2a1.7 1.7 0 0 1-1.7 1.7H4.9a1.7 1.7 0 0 1-1.7-1.7z"/><path d="M3.2 7.9V5a1.7 1.7 0 0 1 1.7-1.7h3.3l1.5 1.7h5.4a1.7 1.7 0 0 1 1.7 1.7v1.2"/>',
  scissors: '<circle cx="5.4" cy="14.6" r="2"/><circle cx="14.6" cy="14.6" r="2"/><path d="M13.4 13.1 5.6 3.4M6.6 13.1 14.4 3.4"/>',
  trash: '<path d="M3.8 5.6h12.4M8.2 5.6V4.2a1.2 1.2 0 0 1 1.2-1.2h1.2a1.2 1.2 0 0 1 1.2 1.2v1.4M5.4 5.6l.7 9.4a1.6 1.6 0 0 0 1.6 1.5h4.6a1.6 1.6 0 0 0 1.6-1.5l.7-9.4"/>',
  keyboard: '<rect x="2.4" y="5.2" width="15.2" height="9.6" rx="2.2"/><path d="M6 8.4h.01M9 8.4h.01M12 8.4h.01M14.6 8.4h.01M6.4 11.6h7.2"/>',
  palette: '<path d="M10 2.8a7.2 7.2 0 0 0 0 14.4c1 0 1.6-.7 1.6-1.5 0-.4-.2-.8-.4-1-.3-.3-.4-.6-.4-1 0-.8.7-1.4 1.5-1.4h1.3a3.6 3.6 0 0 0 3.6-3.6c0-3.2-3.2-5.9-7.2-5.9Z"/><circle cx="6.8" cy="8.2" r="1"/><circle cx="10" cy="6.4" r="1"/><circle cx="13.4" cy="8.2" r="1"/>',
  chevron: '<path d="m6.6 8.1 3.4 3.5 3.4-3.5"/>',
  sun: '<circle cx="10" cy="10" r="3.5"/><path d="M10 2.4v1.7M10 15.9v1.7M2.4 10h1.7M15.9 10h1.7M4.6 4.6l1.2 1.2M14.2 14.2l1.2 1.2M15.4 4.6l-1.2 1.2M5.8 14.2l-1.2 1.2"/>',
  moon: '<path d="M16.1 11.7A6.7 6.7 0 0 1 8.3 3.9a6.7 6.7 0 1 0 7.8 7.8Z"/>',
  auto: '<rect x="2.6" y="4.2" width="14.8" height="9.6" rx="2"/><path d="M7.4 16.6h5.2M10 13.8v2.8"/>',
} as const;

const icon = (name: keyof typeof PATHS): string =>
  `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${PATHS[name]}</svg>`;

type Theme = 'system' | 'light' | 'dark';
const THEME_KEY = 'pgnreader-theme';
const THEME_ICON: Record<Theme, keyof typeof PATHS> = { system: 'auto', light: 'sun', dark: 'moon' };

const readTheme = (): Theme => {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch { return 'system'; }
};

let theme: Theme = readTheme();

function applyTheme(next: Theme): void {
  theme = next;
  if (next === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  try {
    if (next === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, next);
  } catch {}
  el.themeToggle.innerHTML = icon(THEME_ICON[next]);
  el.themeToggle.title = `Theme: ${next}`;
}

const THEME_ORDER: Theme[] = ['system', 'light', 'dark'];
el.themeToggle.addEventListener('click', () => {
  applyTheme(THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length]);
});
applyTheme(theme);
const LOOK_KEY = 'prepcove-look';
const LOOKS = ['pebble', 'informator', 'walnut', 'baize', 'lichess', 'chesscom', 'riso', 'tidepool', 'velvet'];
function applyLook(next: string | null): void {
  const look = next && LOOKS.includes(next) ? next : 'pebble';
  if (look === 'pebble') delete document.documentElement.dataset.look;
  else document.documentElement.dataset.look = look;
  try {
    if (look === 'pebble') localStorage.removeItem(LOOK_KEY);
    else localStorage.setItem(LOOK_KEY, look);
  } catch {}
}
try { applyLook(localStorage.getItem(LOOK_KEY)); } catch {}
const PIECES_KEY = 'prepcove-pieces';
function applyPieces(next: string | null): void {
  const set = next && ['merida', 'staunty', 'mpchess'].includes(next) ? next : null;
  if (set) document.documentElement.dataset.pieces = set; else delete document.documentElement.dataset.pieces;
  try { if (set) localStorage.setItem(PIECES_KEY, set); else localStorage.removeItem(PIECES_KEY); } catch {}
}
try { applyPieces(localStorage.getItem(PIECES_KEY)); } catch {}
document.addEventListener('prepcove:set-pieces', (event) => applyPieces((event as CustomEvent<{ pieces?: string }>).detail?.pieces ?? null));
document.addEventListener('prepcove:set-look', (event) => applyLook((event as CustomEvent<{ look?: string }>).detail?.look ?? null));
document.addEventListener('prepcove:set-theme', (event) => {
  const next = (event as CustomEvent<{ theme?: Theme }>).detail?.theme;
  if (next === 'system' || next === 'light' || next === 'dark') applyTheme(next);
});

let modalReturnFocus: HTMLElement | null = null;

function openModal(title: string, body: HTMLElement): void {
  closeMenu();
  modalReturnFocus = document.activeElement as HTMLElement | null;
  el.modalTitle.textContent = title;
  el.modalBody.replaceChildren(body);
  el.modal.hidden = false;
  requestAnimationFrame(() => el.modalBody.querySelector<HTMLElement>('input, textarea, select, button')?.focus());
}

function closeModal(): void {
  if (el.modal.hidden) return;
  el.modal.hidden = true;
  el.modalBody.replaceChildren();
  modalReturnFocus?.focus();
  modalReturnFocus = null;
}

el.modalClose.addEventListener('click', closeModal);
el.modal.addEventListener('click', (e) => { if (e.target === el.modal) closeModal(); });

const field = (label: string, control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): HTMLElement => {
  const wrap = mk('label', 'field');
  wrap.append(mk('span', 'field-label', label), control);
  return wrap;
};

const input = (value = '', placeholder = ''): HTMLInputElement => {
  const e = document.createElement('input');
  e.value = value;
  e.placeholder = placeholder;
  e.setAttribute('autocorrect', 'off');
  return e;
};

const actionButton = (label: string, cls = ''): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ${cls}`.trim();
  b.textContent = label;
  return b;
};

const rowButton = (cls: string): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  return b;
};

const board: Api = Chessground(el.board, {
  coordinates: true,
  animation: { enabled: true, duration: 130 },
  highlight: { lastMove: true, check: true },
  movable: { free: false, color: 'both', showDests: true, events: { after: onBoardMove } },
  drawable: { enabled: true, onChange: () => liveChanged() },
});

const BOARD_SIZE_KEY = 'prepcove-board-size';
const MIN_BOARD = 240;
let boardCap = Number(localStorage.getItem(BOARD_SIZE_KEY)) || 0;
const boardGrip = document.createElement('div');
boardGrip.className = 'board-grip';
boardGrip.title = 'Drag to resize the board. Double-click to fill the space.';
boardGrip.setAttribute('aria-hidden', 'true');
el.boardWrap.append(boardGrip);

function boardFit(): number {
  const r = el.boardWrap.getBoundingClientRect();
  const evalWidth = el.evalBar.hidden ? 0 : 44;
  return Math.max(160, Math.floor(Math.min(r.width - evalWidth, r.height)));
}

function sizeBoard(): void {
  const fit = boardFit();
  const stacked = window.matchMedia('(max-width: 720px), (max-width: 980px) and (orientation: portrait)').matches;
  const side = boardCap && !stacked ? Math.max(Math.min(MIN_BOARD, fit), Math.min(boardCap, fit)) : fit;
  el.boardWrap.classList.toggle('sized', side < fit);
  el.board.style.width = `${side}px`;
  el.board.style.height = `${side}px`;
  el.evalBar.style.height = `${side}px`;
  board.redrawAll();
  boardGrip.style.left = `${el.board.offsetLeft + side - 18}px`;
  boardGrip.style.top = `${el.board.offsetTop + side - 18}px`;
}
new ResizeObserver(sizeBoard).observe(el.boardWrap);
{
  let start: { x: number; y: number; side: number } | null = null;
  boardGrip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    start = { x: event.clientX, y: event.clientY, side: el.board.offsetWidth };
    boardGrip.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing-board');
  });
  boardGrip.addEventListener('pointermove', (event) => {
    if (!start || !boardGrip.hasPointerCapture(event.pointerId)) return;
    const grow = Math.max(event.clientX - start.x, event.clientY - start.y);
    const fit = boardFit();
    const side = Math.round(start.side + grow);
    boardCap = side >= fit ? 0 : Math.max(MIN_BOARD, side);
    sizeBoard();
  });
  const end = (event: PointerEvent) => {
    if (!start) return;
    start = null;
    if (boardGrip.hasPointerCapture(event.pointerId)) boardGrip.releasePointerCapture(event.pointerId);
    document.body.classList.remove('resizing-board');
    try { if (boardCap) localStorage.setItem(BOARD_SIZE_KEY, String(boardCap)); else localStorage.removeItem(BOARD_SIZE_KEY); } catch { }
  };
  boardGrip.addEventListener('pointerup', end);
  boardGrip.addEventListener('pointercancel', end);
  boardGrip.addEventListener('dblclick', () => {
    boardCap = 0;
    try { localStorage.removeItem(BOARD_SIZE_KEY); } catch { }
    sizeBoard();
  });
}

const MOVES_WIDTH_KEY = 'prepcove-moves-width';
const movesGrip = document.createElement('div');
movesGrip.className = 'moves-grip';
movesGrip.setAttribute('role', 'separator');
movesGrip.setAttribute('aria-orientation', 'vertical');
movesGrip.setAttribute('aria-label', 'Drag to widen the moves panel');
movesGrip.title = 'Drag to widen the moves panel. Double-click to reset.';
movesGrip.tabIndex = 0;
$('moves-pane').append(movesGrip);
const appGrid = $('app');
const movesDefault = (): number => Math.min(480, Math.max(372, window.innerWidth * 0.31));
const movesMost = (): number => Math.max(movesDefault(), Math.min(760, window.innerWidth * 0.5));
function sizeMoves(width: number | null, keep = false): void {
  if (width === null || width <= movesDefault() + 1) appGrid.style.removeProperty('--moves');
  else appGrid.style.setProperty('--moves', `${Math.round(Math.min(width, movesMost()))}px`);
  if (!keep) return;
  const kept = appGrid.style.getPropertyValue('--moves');
  try { if (kept) localStorage.setItem(MOVES_WIDTH_KEY, String(parseInt(kept))); else localStorage.removeItem(MOVES_WIDTH_KEY); } catch { }
}
{
  const kept = Number(localStorage.getItem(MOVES_WIDTH_KEY));
  if (kept) sizeMoves(kept);
  window.addEventListener('resize', () => { const width = Number(localStorage.getItem(MOVES_WIDTH_KEY)); if (width) sizeMoves(width); });
  let start: { x: number; width: number } | null = null;
  movesGrip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    start = { x: event.clientX, width: $('moves-pane').offsetWidth };
    movesGrip.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing-moves');
  });
  movesGrip.addEventListener('pointermove', (event) => {
    if (!start || !movesGrip.hasPointerCapture(event.pointerId)) return;
    sizeMoves(start.width - (event.clientX - start.x));
  });
  const end = (event: PointerEvent) => {
    if (!start) return;
    start = null;
    if (movesGrip.hasPointerCapture(event.pointerId)) movesGrip.releasePointerCapture(event.pointerId);
    document.body.classList.remove('resizing-moves');
    sizeMoves($('moves-pane').offsetWidth, true);
  };
  movesGrip.addEventListener('pointerup', end);
  movesGrip.addEventListener('pointercancel', end);
  movesGrip.addEventListener('dblclick', () => sizeMoves(null, true));
  movesGrip.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : 0;
    if (!step) return;
    event.preventDefault();
    sizeMoves($('moves-pane').offsetWidth + step, true);
  });
}
window.addEventListener('orientationchange', () => setTimeout(sizeBoard, 60));

function onBoardMove(from: Key, to: Key): void {
  if (trainer.holding) { trainer.move(from, to); return; }
  if (!nav || !tree) return render();
  const f = parseSquare(from), t = parseSquare(to);
  if (f === undefined || t === undefined) return render();
  const piece = nav.position.board.get(f);
  const promotion = piece?.role === 'pawn' && (t < 8 || t >= 56) ? 'queen' as const : undefined;
  playMove(f, t, promotion);
}

const kept = (key: string): boolean => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
const keep = (key: string, on: boolean): void => { try { localStorage.setItem(key, on ? '1' : '0'); } catch { } };
const KEEP_ENTRIES_KEY = 'prepcove-train-entries';
const keepEntries = (): boolean => kept(KEEP_ENTRIES_KEY);
const setKeepEntries = (on: boolean): void => keep(KEEP_ENTRIES_KEY, on);
let reopenEntries = false;
const TRAIN_STATS_KEY = 'prepcove-train-stats';
const trainStats = mk('section', 'train-stats waiting');
trainStats.setAttribute('aria-label', 'Opening statistics');
trainStats.hidden = !kept(TRAIN_STATS_KEY);
let trainStatsFor: { fen: string; white: boolean; marked: string[] } | null = null;
let trainStatsRequest: AbortController | null = null;

const trainer = createTrainer({
  board, panel: el.trainView, strip: $('train-strip'),
  chapters: () => chapters, current: () => current, selected: () => pickedChapters(),
  side: (chapter) => sideOf(chapter),
  sideHelp: () => sharedReadOnly ? '' : 'change the board side in Collection settings (⋮ next to the collection name).',
  sound: moveSound,
  note: (t, node) => {
    const annotation = parseComment(rawNoteFor(t, node));
    annotation.prose = stripVendorMarkup(annotation.prose);
    return annotation;
  },
  san: (san, white) => sanNode(san, white),
  button: actionButton,
  orient: (side) => { if (board.state.orientation !== side) flipBoard(); },
  loadReviews: loadTrainingReviews, saveReview: storeTrainingReview,
  toast, title: (chapter) => showEntryIdentity(chapter),
  hold: (held) => {
    document.body.classList.toggle('training-workspace', held);
    if (held) {
      closeCommentComposer(false);
      window.clearTimeout(engineTimer);
      window.clearTimeout(explorerTimer);
      explorerRequest?.abort();
      localEngine.stop();
      if (chaptersOpen && !narrow() && !keepEntries()) { setChaptersOpen(false); reopenEntries = true; }
    } else {
      trainStatsRequest?.abort();
      if (reopenEntries && !narrow()) setChaptersOpen(true);
      reopenEntries = false;
      showEntryIdentity(current);
      render();
    }
  },
  show: (chapter, path) => goToCollectionPosition({ entry: chapters.indexOf(chapter), path }),
  focus: {
    on: () => !keepEntries(),
    set: (on) => setKeepEntries(!on),
  },
  stats: {
    element: trainStats,
    on: () => kept(TRAIN_STATS_KEY),
    set: (on) => {
      keep(TRAIN_STATS_KEY, on);
      trainStats.hidden = !on;
      if (on && trainStatsFor) void showTrainStats(); else trainStatsRequest?.abort();
    },
    connected: () => Boolean(lichessToken()),
    connect: () => connectForExplorer('train'),
    database: () => {
      const box = mk('div', 'train-database');
      const more = mk('button', 'train-tip', 'i') as HTMLButtonElement;
      more.type = 'button';
      more.dataset.tip = 'Choose which speeds and ratings to include in the opening explorer.';
      more.setAttribute('aria-label', more.dataset.tip);
      const offer = () => { more.hidden = explorerSettings.source === 'masters'; };
      offer();
      box.append(databasePicker(offer), more);
      return box;
    },
    wait: () => { trainStatsRequest?.abort(); trainStatsFor = null; trainStats.classList.add('waiting'); },
    show: (position, marked) => {
      trainStatsFor = { fen: makeFen(position.toSetup()), white: position.turn === 'white', marked };
      if (!trainStats.hidden) void showTrainStats();
    },
  },
});

export function stopTraining(): void { trainer.stop(); }

interface PlayMoveOptions { recordUndo?: boolean; finalize?: boolean }

function playMove(
  f: number, t: number,
  promotion?: 'knight' | 'bishop' | 'rook' | 'queen',
  options: PlayMoveOptions = {},
): boolean {
  if (!nav || !tree) return false;
  const finalize = options.finalize !== false;
  const promo = promoCode(promotion);
  for (let c = tree.firstChild[nav.node]; c !== NONE; c = tree.nextSibling[c]) {
    if (moveFrom(tree.move[c]) === f && moveTo(tree.move[c]) === t && movePromo(tree.move[c]) === promo) {
      nav.goTo(c);
      if (finalize) render();
      return false;
    }
  }
  const move = { from: f, to: t, promotion };
  if (sharedReadOnly && !liveDriver) { if (finalize) render(); return false; }
  if (!nav.position.isLegal(move)) { if (finalize) render(); return false; }

  if (options.recordUndo !== false && !sharedReadOnly) rememberUndo('move', true);
  const made = tree.addChild(nav.node, f, t, promo);
  if (!current) {
    const title = `Entry ${chapters.length + 1}`;
    tree.headers = {
      Event: title, Site: '?', Date: '????.??.??', Round: '?',
      White: title, Black: '', Result: '*',
    };
    current = makeChapter(title, '', tree);
    chapters.push(current);
    selected.clear(); selected.add(current.id); selectionAnchor = current.id;
    setEmpty(false); applyFilter();
    showEntryIdentity(current);
  } else {
    delete current.entry;
  }
  nav.goTo(made);
  if (finalize) {
    revealedPath = new Set(nav.path);
    renderMoveList(nav.root);
    render();
    schedulePersist();
  }
  return true;
}

const annotationCache = new Map<number, Annotation>();

function annotationOf(node: number): Annotation {
  const hit = annotationCache.get(node);
  if (hit) return hit;
  let text = '';
  if (tree) {
    const parts: string[] = [];
    const source = tree.source;
    if (source) for (const [from, to] of tree.comments.get(node) ?? []) parts.push(decoder.decode(source.subarray(from, to)));
    parts.push(...(tree.textComments.get(node) ?? []));
    text = parts.join(' ');
  }
  const a = parseComment(text);
  a.prose = stripVendorMarkup(a.prose);
  annotationCache.set(node, a);
  return a;
}

const stripVendorMarkup = (s: string): string =>
  s.replace(/StartFEN[\s\S]*?EndFEN/g, ' ')
    .replace(/Header(?:Start|End)|Link(?:Start|End)|(?:Start|End)(?:BlockQuote|Bracket|Square)/g, ' ')
    .replace(/[\uE000-\uF8FF\uFFFD]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();

const FIGURINE: Record<string, [string, string]> = {
  K: ['♔', '♚'], Q: ['♕', '♛'], R: ['♖', '♜'], B: ['♗', '♝'], N: ['♘', '♞'],
};

function sanNode(san: string, white: boolean): HTMLElement {
  const e = mk('span', 'san');
  const fig = FIGURINE[san[0]];
  if (fig) {
    e.appendChild(mk('span', 'fig', fig[white ? 0 : 1]));
    e.appendChild(document.createTextNode(san.slice(1)));
  } else {
    e.textContent = san;
  }
  return e;
}

function moveEl(node: number, before: Chess, white: boolean): HTMLElement {
  const m = sanNode(sanOf(tree!, node, before), white);
  m.classList.add('mv');
  m.dataset.node = String(node);
  m.tabIndex = 0;
  m.setAttribute('role', 'button');
  m.setAttribute('aria-label', `Move ${m.textContent}`);
  const a = annotationOf(node);
  if (a.cp !== undefined) m.appendChild(mk('span', 'ev' + (a.cp > 30 ? ' up' : a.cp < -30 ? ' down' : ''), formatCp(a.cp)));
  else if (a.mate !== undefined) m.appendChild(mk('span', 'ev' + (a.mate > 0 ? ' up' : ' down'), `#${a.mate}`));
  const skipped = untrainedFrom(node);
  if (skipped !== NONE) {
    m.classList.add('no-train');
    if (skipped === node) m.classList.add('no-train-start');
    m.title = skipped === node ? 'Never trained from this move' : 'Not trained: an earlier move is set never to train';
  }
  elOfNode.set(node, m);
  return m;
}

function untrainedFrom(node: number): number {
  if (!tree) return NONE;
  for (let at = node; at > 0 && at !== NONE; at = tree.parent[at]) if (annotationOf(at).notrain) return at;
  return NONE;
}

function setNeverTrain(node: number, never: boolean): void {
  if (!tree || !nav) return;
  const raw = rawNoteFor(tree, node).replace(/\s*\[%notrain[^\]]*\]/g, '').trim();
  const text = never ? [raw, '[%notrain]'].filter(Boolean).join(' ') : raw;
  rememberUndo(never ? 'never train' : 'train again', true);
  tree.comments.delete(node);
  if (text) tree.textComments.set(node, [text]);
  else tree.textComments.delete(node);
  commitTreeEdit(never ? 'This line won’t come up in training' : 'This line is trained again');
}

function noteEl(text: string, cls: string): HTMLElement {
  const d = mk('div', cls);
  d.appendChild(mk('span', 'note-text', text));
  if (text.length > 260) {
    d.classList.add('clamped');
    const more = mk('button', 'note-more', 'more');
    more.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = d.classList.toggle('clamped');
      more.textContent = open ? 'more' : 'less';
    });
    d.appendChild(more);
  }
  return d;
}

const countLine = (node: number): number => {
  let k = 0;
  for (let n = node; n !== NONE; n = tree!.firstChild[n]) k++;
  return k;
};

function foldChip(node: number, posBefore: Chess, depth: number, tail = false): HTMLElement {
  const chip = mk('button', 'more', `+${countLine(node)}`);
  chip.title = tail ? 'Show the rest of this line' : 'Show this line';
  folded.set(chip, { node, pos: posBefore, depth, tail });
  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    const f = folded.get(chip);
    if (!f) return;
    const span = mk('span', 'unfolded');
    if (!f.tail) span.appendChild(mk('span', 'paren', '('));
    emitInline(f.node, f.pos, span, f.depth, f.tail);
    if (!f.tail) span.appendChild(mk('span', 'paren', ')'));
    chip.replaceWith(span);
  });
  return chip;
}

let maxInlineDepth = 6;

function inlineMove(node: number, before: Chess, needNum: boolean, out: HTMLElement): void {
  const ply = tree!.ply[node];
  const label = moveLabel(ply, needNum);
  if (label) out.appendChild(mk('span', 'num', label));
  out.appendChild(moveEl(node, before, isWhitePly(ply)));
}

function emitInline(first: number, posBefore: Chess, out: HTMLElement, depth: number, skipFirstNum = false): void {
  inlineMove(first, posBefore, !skipFirstNum, out);
  const note = annotationOf(first).prose;
  if (note) out.appendChild(mk('span', 'note-inline', note));
  continueLine(first, applyNode(tree!, first, posBefore), out, depth, !!note, 1);
}

function continueLine(parent: number, posAt: Chess, out: HTMLElement, depth: number, needNum: boolean, seen: number): void {
  const t = tree!;
  let node = parent, p = posAt, num = needNum, k = seen;
  for (;;) {
    const main = t.firstChild[node];
    if (main === NONE) return;

    if (k >= LINE_BUDGET && !revealedPath.has(main)) { out.appendChild(foldChip(main, p, depth, true)); return; }

    inlineMove(main, p, num, out);
    k++;
    num = false;
    const note = annotationOf(main).prose;
    if (note) { out.appendChild(mk('span', 'note-inline', note)); num = true; }
    const after = applyNode(t, main, p);

    for (let s = t.nextSibling[main]; s !== NONE; s = t.nextSibling[s]) {
      if (depth >= maxInlineDepth && !revealedPath.has(s)) {
        out.appendChild(foldChip(s, p, depth));
      } else {
        out.appendChild(mk('span', 'paren', '('));
        emitInline(s, p, out, depth + 1);
        out.appendChild(mk('span', 'paren', ')'));
      }
      num = true;
    }
    node = main;
    p = after;
  }
}

type MoveStyle = 'columns' | 'inline' | 'tree' | 'outline';
const MOVE_STYLE_KEY = 'prepcove-move-style';
const MOVE_STYLES: MoveStyle[] = ['columns', 'inline', 'tree', 'outline'];
let moveStyle: MoveStyle = (() => {
  const kept = localStorage.getItem(MOVE_STYLE_KEY) as MoveStyle | null;
  return kept && MOVE_STYLES.includes(kept) ? kept : 'columns';
})();
document.addEventListener('prepcove:set-move-style', (event) => {
  const style = (event as CustomEvent<{ style?: MoveStyle }>).detail?.style;
  if (!style || !MOVE_STYLES.includes(style) || style === moveStyle) return;
  moveStyle = style;
  try { localStorage.setItem(MOVE_STYLE_KEY, style); } catch { }
  if (tree && nav) { revealedPath = new Set(nav.path); renderMoveList(nav.root); render(); }
});

const childrenOfNode = (node: number): number[] => {
  const kids: number[] = [];
  for (let c = tree!.firstChild[node]; c !== NONE; c = tree!.nextSibling[c]) kids.push(c);
  return kids;
};

function linesBelow(node: number): number {
  let count = 0;
  const stack = [node];
  while (stack.length) {
    const n = stack.pop()!;
    const first = tree!.firstChild[n];
    if (first === NONE) { count++; continue; }
    for (let c = first; c !== NONE; c = tree!.nextSibling[c]) stack.push(c);
  }
  return count;
}

function writeSegment(first: number, before: Chess, out: HTMLElement): { after: Chess; kids: number[] } {
  let node = first, p = before, num = true;
  for (;;) {
    inlineMove(node, p, num, out);
    num = false;
    const note = annotationOf(node).prose;
    if (note) { out.appendChild(mk('span', 'note-inline', note)); num = true; }
    const after = applyNode(tree!, node, p);
    const kids = childrenOfNode(node);
    if (kids.length !== 1) return { after, kids };
    node = kids[0];
    p = after;
  }
}

function renderInlineList(root: Chess, frag: DocumentFragment): void {
  const t = tree!;
  let para = mk('div', 'inline-main');
  let n = 0, p = root, num = true;
  for (;;) {
    const main = t.firstChild[n];
    if (main === NONE) break;
    if ((t.flags[main] & FLAG_FORCE_VARIATION) !== 0) {
      const block = mk('div', 'var forced-var');
      emitInline(main, p, block, 1);
      if (para.childNodes.length) frag.appendChild(para);
      para = mk('div', 'inline-main');
      frag.appendChild(block);
      break;
    }
    inlineMove(main, p, num, para);
    num = false;
    const note = annotationOf(main).prose;
    if (note) { para.appendChild(mk('span', 'note-inline', note)); num = true; }
    const after = applyNode(t, main, p);
    if (t.nextSibling[main] !== NONE) {
      if (para.childNodes.length) frag.appendChild(para);
      for (let sib = t.nextSibling[main]; sib !== NONE; sib = t.nextSibling[sib]) {
        const block = mk('div', 'var');
        emitInline(sib, p, block, 1);
        frag.appendChild(block);
      }
      para = mk('div', 'inline-main');
      num = true;
    }
    n = main;
    p = after;
  }
  if (para.childNodes.length) frag.appendChild(para);
}

let treeDepth = 8;

function treeBranch(first: number, before: Chess, depth: number, main: boolean): HTMLElement {
  const item = mk('li', 'tree-item');
  if (depth > treeDepth && !revealedPath.has(first)) {
    const chip = mk('button', 'more', `+${linesBelow(first)} ${linesBelow(first) === 1 ? 'line' : 'lines'}`) as HTMLButtonElement;
    chip.type = 'button';
    chip.title = 'Show these lines';
    chip.addEventListener('click', (event) => {
      event.stopPropagation();
      const saved = treeDepth;
      treeDepth = Infinity;
      try { item.replaceWith(treeBranch(first, before, depth, main)); } finally { treeDepth = saved; }
    });
    item.append(chip);
    return item;
  }
  const seq = mk('div', 'tree-seq' + (main ? ' main' : ''));
  item.append(seq);
  const { after, kids } = writeSegment(first, before, seq);
  if (kids.length) {
    const list = mk('ul', 'tree-kids');
    kids.forEach((kid, i) => list.appendChild(treeBranch(kid, after, depth + 1, main && i === 0)));
    item.append(list);
  }
  return item;
}

function renderTreeList(root: Chess, frag: DocumentFragment): void {
  treeDepth = tree!.size > INLINE_BUDGET ? 3 : 8;
  const list = mk('ul', 'tree-list');
  childrenOfNode(0).forEach((kid, i) => list.appendChild(treeBranch(kid, root, 0, i === 0)));
  frag.appendChild(list);
}

const outlineToggles = new WeakMap<GameTree, Map<number, boolean>>();

function outlineRow(first: number, before: Chess, depth: number, main: boolean, onPath: Set<number>): HTMLElement {
  const t = tree!;
  const toggles = outlineToggles.get(t) ?? new Map<number, boolean>();
  outlineToggles.set(t, toggles);
  const box = mk('div', 'outline-branch');
  const row = mk('div', 'outline-row' + (main ? ' main' : ''));
  const seq = mk('div', 'outline-moves');
  const { after, kids } = writeSegment(first, before, seq);
  const lines = linesBelow(first);
  const caret = mk('button', 'outline-caret') as HTMLButtonElement;
  caret.type = 'button';
  row.append(caret, seq, mk('span', 'outline-count', lines > 1 ? String(lines) : ''));
  box.append(row);
  if (!kids.length) { caret.disabled = true; caret.setAttribute('aria-hidden', 'true'); return box; }
  const open = onPath.has(first) || (toggles.get(first) ?? depth === 0);
  caret.setAttribute('aria-expanded', String(open));
  caret.setAttribute('aria-label', open ? 'Fold these lines' : 'Show these lines');
  caret.addEventListener('click', (event) => {
    event.stopPropagation();
    toggles.set(first, !open);
    if (open && nav && onPath.has(first)) nav.goTo(t.parent[first]);
    if (nav) { revealedPath = new Set(nav.path); renderMoveList(nav.root); render(); }
  });
  if (open) {
    const children = mk('div', 'outline-kids');
    kids.forEach((kid, i) => children.appendChild(outlineRow(kid, after, depth + 1, main && i === 0, onPath)));
    box.append(children);
  }
  return box;
}

function renderOutlineList(root: Chess, frag: DocumentFragment): void {
  const onPath = new Set(nav?.path ?? []);
  const list = mk('div', 'outline-list');
  childrenOfNode(0).forEach((kid, i) => list.appendChild(outlineRow(kid, root, 0, i === 0, onPath)));
  frag.appendChild(list);
}

function renderMoveList(root: Chess): void {
  const t = tree!;
  elOfNode = new Map();
  currentEl = null;
  maxInlineDepth = t.size > INLINE_BUDGET ? 1 : 6;

  const frag = document.createDocumentFragment();
  const rootNote = annotationOf(0).prose;
  if (rootNote) frag.appendChild(noteEl(rootNote, 'note'));
  el.moves.dataset.style = moveStyle;
  if (moveStyle !== 'columns') {
    if (moveStyle === 'inline') renderInlineList(root, frag);
    else if (moveStyle === 'tree') renderTreeList(root, frag);
    else renderOutlineList(root, frag);
    el.moves.replaceChildren(frag);
    return;
  }

  let n = 0, p = root, pairIndex = 0;
  let row: HTMLElement | null = null;

  for (;;) {
    const main = t.firstChild[n];
    if (main === NONE) break;
    if ((t.flags[main] & FLAG_FORCE_VARIATION) !== 0) {
      const block = mk('div', 'var forced-var');
      emitInline(main, p, block, 1);
      frag.appendChild(block);
      break;
    }
    const ply = t.ply[main];
    const white = isWhitePly(ply);

    if (white || !row) {
      row = mk('div', 'row' + (pairIndex++ % 2 ? ' alt' : ''));
      row.appendChild(mk('span', 'num', moveLabel(ply, true)));
      if (!white) row.appendChild(mk('span', 'mv blank'));
      frag.appendChild(row);
    }
    row.appendChild(moveEl(main, p, white));
    const after = applyNode(t, main, p);

    for (let s = t.nextSibling[main]; s !== NONE; s = t.nextSibling[s]) {
      const block = mk('div', 'var');
      emitInline(s, p, block, 1);
      frag.appendChild(block);
      row = null;
    }

    const note = annotationOf(main).prose;
    if (note) { frag.appendChild(noteEl(note, 'note')); row = null; }

    n = main;
    p = after;
  }
  el.moves.replaceChildren(frag);
}

el.moves.addEventListener('click', (e) => {
  const hit = (e.target as HTMLElement).closest<HTMLElement>('.mv[data-node]');
  if (hit && nav) { nav.goTo(Number(hit.dataset.node)); render(); }
});

el.moves.addEventListener('keydown', (event) => {
  const hit = (event.target as HTMLElement).closest<HTMLElement>('.mv[data-node]');
  if (!hit) return;
  if ((event.key === 'Enter' || event.key === ' ') && nav) {
    event.preventDefault();
    nav.goTo(Number(hit.dataset.node));
    render();
    return;
  }
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    const rect = hit.getBoundingClientRect();
    openMoveMenu(rect.left, rect.bottom + 4, Number(hit.dataset.node));
  }
});

el.moves.addEventListener('contextmenu', (e) => {
  const hit = (e.target as HTMLElement).closest<HTMLElement>('.mv[data-node]');
  if (!hit || !tree || !current) return;
  e.preventDefault();
  const node = Number(hit.dataset.node);
  openMoveMenu(e.clientX, e.clientY, node);
});

function showMenuAt(x: number, y: number, items: HTMLElement[], align: 'left' | 'right' = 'left'): void {
  el.menu.replaceChildren(...items);
  el.menu.hidden = false;
  const r = el.menu.getBoundingClientRect();
  const left = align === 'right' ? x - r.width : x;
  el.menu.style.transformOrigin = align === 'right' ? 'top right' : 'top left';
  el.menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - r.width - 8))}px`;
  el.menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - r.height - 8))}px`;
}

interface MenuOpts {
  icon?: keyof typeof PATHS;
  danger?: boolean;
  disabled?: boolean;
  shortcut?: string;
  tooltip?: string;
}

function menuItem(label: string, run: () => void, opts: MenuOpts = {}): HTMLElement {
  const item = mk('button', `menu-item${opts.danger ? ' danger' : ''}`);
  if (opts.icon) item.innerHTML = icon(opts.icon);
  item.appendChild(mk('span', 'menu-label', label));
  if (opts.shortcut) item.appendChild(mk('span', 'menu-shortcut', opts.shortcut));
  item.setAttribute('role', 'menuitem');
  if (opts.disabled) item.setAttribute('disabled', '');
  if (opts.tooltip) item.title = opts.tooltip;
  item.addEventListener('click', () => { closeMenu(); run(); });
  return item;
}

function menuHint(label: string): HTMLElement {
  const item = mk('div', 'menu-hint', label);
  item.setAttribute('role', 'note');
  return item;
}

const menuSep = (): HTMLElement => mk('div', 'menu-sep');

function openMoveMenu(x: number, y: number, node: number): void {
  if (sharedReadOnly) {
    if (!nav) return;
    nav.goTo(node);
    render();
    showMenuAt(x, y, [
      menuItem('Copy link to this position', () => document.dispatchEvent(new Event('prepcove:copy-position'))),
      menuItem('Position feedback…', () => document.dispatchEvent(new Event('prepcove:position-feedback'))),
    ]);
    return;
  }
  const branches = tree!.childCount(node);
  const isMainline = tree!.isDisplayedMainline(node);
  showMenuAt(x, y, [
    menuItem(annotationOf(node).prose ? 'Edit comment…' : 'Add comment…', () => openCommentComposer(node), { icon: 'comment' }),
    ...(isMainline ? [
      menuItem('Force variation', () => forceVariation(node), { icon: 'branch' }),
    ] : [
      menuItem('Promote variation', () => promoteVariation(node), { icon: 'branch' }),
      menuItem('Make main line', () => makeMainline(node), { icon: 'branch' }),
    ]),
    menuItem(
      branches >= 2 ? `Split into ${branches} entries…` : 'Split at this move',
      () => openSplitDialog(node),
      { icon: 'scissors', disabled: branches < 2, tooltip: branches < 2 ? 'No branches to split' : undefined },
    ),
    neverTrainItem(node),
    menuSep(),
    menuItem('Delete from here…', () => requestMoveDeletion(node), { icon: 'trash', danger: true }),
  ]);
}

function neverTrainItem(node: number): HTMLElement {
  const skipped = untrainedFrom(node);
  if (skipped === node) return menuItem('Train this line again', () => setNeverTrain(node, false), { icon: 'train' });
  if (skipped !== NONE) {
    return menuItem('Train this line again', () => setNeverTrain(skipped, false), {
      icon: 'train', tooltip: 'An earlier move is set never to train: this brings back that whole line',
    });
  }
  return menuItem('Never train this line', () => setNeverTrain(node, true), { icon: 'train', tooltip: 'Leaves this move, and everything after it, out of training' });
}
const closeMenu = () => { el.menu.hidden = true; };
document.addEventListener('click', closeMenu);
document.addEventListener('scroll', closeMenu, true);

function commitTreeEdit(message: string): void {
  if (current) delete current.entry;
  annotationCache.clear();
  revealedPath = nav ? new Set(nav.path) : new Set();
  if (nav) renderMoveList(nav.root);
  render();
  schedulePersist();
  toast(message);
}

let commentNode = NONE;
let commentCommands = '';
let commentReturnFocus: HTMLElement | null = null;

function closeCommentComposer(restoreFocus = true): void {
  if (el.commentComposer.hidden) return;
  el.commentComposer.hidden = true;
  commentNode = NONE;
  commentCommands = '';
  if (restoreFocus && commentReturnFocus?.isConnected) commentReturnFocus.focus();
  commentReturnFocus = null;
}

function openCommentComposer(node: number): void {
  if (!tree || !nav) return;
  const raw = rawNoteFor(tree, node);
  commentNode = node;
  commentCommands = raw.match(/\[%[a-zA-Z_]+[^\]]*\]/g)?.join(' ') ?? '';
  commentReturnFocus = document.activeElement as HTMLElement | null;
  nav.goTo(node);
  render();
  const before = nav.positionBefore;
  el.commentMove.textContent = before
    ? `${moveLabel(tree.ply[node], true)} ${sanOf(tree, node, before)}`
    : `Move ${tree.ply[node]}`;
  el.commentText.value = annotationOf(node).prose;
  el.commentRemove.hidden = !el.commentText.value;
  el.commentComposer.hidden = false;
  requestAnimationFrame(() => { el.commentText.focus(); el.commentText.setSelectionRange(el.commentText.value.length, el.commentText.value.length); });
}

function saveCommentComposer(): void {
  if (!tree || commentNode === NONE) return;
  const node = commentNode;
  const prose = el.commentText.value.trim();
  const combined = [prose, commentCommands].filter(Boolean).join(' ');
  rememberUndo(prose ? 'comment edit' : 'comment removal', true);
  tree.comments.delete(node);
  if (combined) tree.textComments.set(node, [combined]);
  else tree.textComments.delete(node);
  closeCommentComposer(false);
  commitTreeEdit(prose ? 'Comment saved' : 'Comment removed');
}

el.commentComposer.addEventListener('submit', (event) => { event.preventDefault(); saveCommentComposer(); });
el.commentClose.addEventListener('click', () => closeCommentComposer());
el.commentCancel.addEventListener('click', () => closeCommentComposer());
el.commentRemove.addEventListener('click', () => { el.commentText.value = ''; saveCommentComposer(); });

function forceVariation(node: number): void {
  if (!tree || !nav) return;
  const undo = captureUndo('force variation', true);
  if (!tree.forceVariation(node)) return;
  commitUndo(undo);
  nav.goTo(node);
  commitTreeEdit('Continuation moved to a variation');
}

function promoteVariation(node: number): void {
  if (!tree || !nav) return;
  const undo = captureUndo('variation promotion', true);
  if (!tree.promoteVariation(node)) return;
  commitUndo(undo);
  nav.goTo(node);
  commitTreeEdit('Variation promoted');
}

function makeMainline(node: number): void {
  if (!tree || !nav) return;
  const undo = captureUndo('make main line', true);
  if (!tree.makeMainline(node)) return;
  commitUndo(undo);
  nav.goTo(node);
  commitTreeEdit('Variation is now the main line');
}

function deleteMoveSubtree(node: number): void {
  if (!tree || !nav) return;
  const parent = tree.parent[node];
  if (parent === NONE) return;
  const undo = captureUndo('continuation deletion', true);
  nav.goTo(parent);
  if (!tree.detachSubtree(node)) return;
  commitUndo(undo);
  commitTreeEdit('Continuation deleted');
}

function requestMoveDeletion(node: number): void {
  if (!tree) return;
  const nodes = tree.subtreeNodes(node);
  const count = nodes.length;
  const comments = nodes.reduce((total, at) => total + (annotationOf(at).prose ? 1 : 0), 0);
  const mainline = tree.isDisplayedMainline(node);
  if (!mainline && count <= 4 && comments === 0) { deleteMoveSubtree(node); return; }

  const wrap = mk('div', 'form-grid');
  const reason = mainline
    ? 'This move is on the mainline.'
    : comments
      ? 'This continuation contains comments.'
      : 'This removes more than two full moves.';
  const totals = `${count} move${count === 1 ? '' : 's'} and ${comments} comment${comments === 1 ? '' : 's'} will be removed.`;
  wrap.append(
    mk('p', 'dialog-text', 'Delete this move and everything after it?'),
    mk('p', 'form-hint', `${totals} ${reason} Every variation below it will also be removed.`),
  );
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const remove = actionButton(`Delete ${count} move${count === 1 ? '' : 's'}`, 'danger');
  cancel.addEventListener('click', closeModal);
  remove.addEventListener('click', () => { closeModal(); deleteMoveSubtree(node); });
  actions.append(cancel, remove);
  wrap.appendChild(actions);
  openModal('Delete continuation', wrap);
}

function openSplitDialog(node: number): void {
  if (!current || !tree) return;
  const source = current;
  const branches = splitBranchesAt(source, node);
  if (branches.length < 2) { toast('Choose a move with at least two continuations'); return; }
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const titles = branches.map(({ chapter, label }) => ({ label, input: input(chapter.title) }));
  const group = groupPicker(source.group);
  const fields = mk('div', 'split-fields');
  for (const title of titles) {
    title.input.required = true;
    fields.appendChild(field(`${title.label} entry`, title.input));
  }
  const hint = mk('p', 'form-hint', 'Each entry keeps the common path and one complete continuation. The combined entry will be replaced.');
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const extract = actionButton(`Create ${branches.length} entries`, 'primary');
  cancel.addEventListener('click', closeModal);
  extract.type = 'submit'; actions.append(cancel, extract);
  form.append(fields, group.element, hint, actions);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    rememberUndo('entry split');
    const chosenGroup = group.value() ? ensureGroup(group.value()) : '';
    const made = branches.map(({ chapter }, index) => {
      chapter.title = titles[index].input.value.trim() || chapter.title;
      chapter.group = chosenGroup;
      chapter.tree!.headers.White = chapter.title;
      chapter.tree!.headers.Black = chapter.subtitle;
      return chapter;
    });
    const at = chapters.indexOf(source);
    chapters.splice(at, 1, ...made);
    selected.clear();
    for (const chapter of made) selected.add(chapter.id);
    selectionAnchor = made[0].id;
    closeModal(); applyFilter(); openChapter(made[0]); schedulePersist();
    toast(`Split into ${made.length} entries`);
  });
  openModal('Split continuations', form);
}

const groupOrder = new Map<string, number>();
const groupSlot = (name: string): number => (groupOrder.get(name) ?? 0) % 6;

const GROUP_COLOUR_KEY = 'pgnreader-group-colours';
const HEX = /^#[0-9a-f]{6}$/i;

let groupColours: Record<string, string> = (() => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(GROUP_COLOUR_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(
      Object.entries(raw as Record<string, unknown>)
        .filter(([, v]) => typeof v === 'string' && HEX.test(v)) as [string, string][],
    );
  } catch { return {}; }
})();

function saveGroupColours(): void {
  try { localStorage.setItem(GROUP_COLOUR_KEY, JSON.stringify(groupColours)); }
  catch {}
}

function defaultGroupColour(group: string): string {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(`--g${groupSlot(group)}`).trim();
  return HEX.test(value) ? value : '#888888';
}

const GROUP_PALETTE = ['#2f6df6', '#e0484d', '#f0a020', '#1f9d63', '#8b5cf6', '#e5559b'];

function knownGroups(): string[] {
  const names = [...collectionGroups];
  for (const chapter of chapters) if (chapter.group && !names.includes(chapter.group)) names.push(chapter.group);
  return names;
}

function ensureGroup(name: string, colour?: string): string {
  const clean = name.trim();
  if (!clean) return '';
  const existing = knownGroups().find((candidate) => candidate.toLocaleLowerCase() === clean.toLocaleLowerCase());
  const chosen = existing ?? clean;
  if (!collectionGroups.includes(chosen)) collectionGroups.push(chosen);
  if (colour && HEX.test(colour)) {
    groupColours[chosen] = colour;
    saveGroupColours();
  }
  return chosen;
}

interface GroupPicker {
  element: HTMLElement;
  value: () => string;
}

function groupPicker(initial = ''): GroupPicker {
  let chosen = initial.trim();
  const wrap = mk('div', 'group-picker');
  wrap.appendChild(mk('span', 'group-picker-label', 'Group'));
  const pills = mk('div', 'group-pills');
  const custom = input('', 'Or create a new group');

  const choices = ['', ...knownGroups()];
  const buttons: HTMLButtonElement[] = [];
  const sync = (): void => {
    for (const button of buttons) button.classList.toggle('chosen', button.dataset.name === chosen);
  };
  for (const name of choices) {
    const button = actionButton(name || 'Ungrouped', 'group-pill');
    button.dataset.name = name;
    if (name) button.style.setProperty('--chip-color', groupColours[name] ?? defaultGroupColour(name));
    button.addEventListener('click', () => {
      chosen = name;
      custom.value = '';
      sync();
    });
    buttons.push(button);
    pills.appendChild(button);
  }
  custom.addEventListener('input', () => {
    chosen = custom.value.trim();
    sync();
  });
  if (chosen && !choices.includes(chosen)) custom.value = chosen;
  wrap.append(pills, custom);
  sync();
  return { element: wrap, value: () => chosen };
}

function colourChooser(initial: string): { element: HTMLElement; value: () => string } {
  let chosen = HEX.test(initial) ? initial : GROUP_PALETTE[0];
  const wrap = mk('div', 'colour-chooser');
  const swatches: HTMLButtonElement[] = [];
  const custom = document.createElement('input');
  custom.type = 'color';
  custom.value = chosen;
  custom.setAttribute('aria-label', 'Custom group colour');
  const sync = (): void => {
    for (const swatch of swatches) swatch.classList.toggle('chosen', swatch.dataset.colour === chosen);
    custom.value = chosen;
  };
  for (const colour of GROUP_PALETTE) {
    const swatch = actionButton('', 'colour-swatch');
    swatch.dataset.colour = colour;
    swatch.style.background = colour;
    swatch.setAttribute('aria-label', `Use ${colour}`);
    swatch.addEventListener('click', () => { chosen = colour; sync(); });
    swatches.push(swatch);
    wrap.appendChild(swatch);
  }
  custom.addEventListener('input', () => { chosen = custom.value; sync(); });
  wrap.appendChild(custom);
  sync();
  return { element: wrap, value: () => chosen };
}

function openCreateGroup(): void {
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const name = input('', 'e.g. Sicilian sidelines');
  name.required = true;
  const colours = colourChooser(GROUP_PALETTE[knownGroups().length % GROUP_PALETTE.length]);
  const colourField = mk('div', 'group-picker');
  colourField.append(mk('span', 'group-picker-label', 'Colour'), colours.element);
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const create = actionButton('Create group', 'primary');
  cancel.addEventListener('click', closeModal);
  create.type = 'submit';
  actions.append(cancel, create);
  form.append(field('Group name', name), colourField, actions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const undo = captureUndo('group creation');
    const made = ensureGroup(name.value, colours.value());
    if (!made) return;
    commitUndo(undo);
    closeModal();
    applyFilter();
    schedulePersist();
    toast(`Created “${made}”`);
  });
  openModal('Create group', form);
}

const chapterList = new VirtualList(el.chapScroll, el.chapContent, {
  rowHeight: CHAPTER_ROW,
  renderRow: (i) => {
    const listed = entryListRows[i];
    if (listed.kind === 'group') {
      const header = mk('button', `group-header${listed.group ? '' : ' ungrouped'}`);
      header.style.height = `${CHAPTER_ROW}px`;
      header.dataset.listGroup = listed.group || '__ungrouped__';
      header.dataset.groupName = listed.group;
      header.setAttribute('aria-expanded', String(!collapsedGroups.has(listed.group || '__ungrouped__')));
      header.setAttribute('aria-label', `${listed.group || 'Ungrouped'}, ${listed.count} ${listed.count === 1 ? 'entry' : 'entries'}`);
      const dot = mk('span', `group-header-dot${listed.group ? '' : ' neutral'}`);
      if (listed.group) dot.style.background = groupColours[listed.group] ?? defaultGroupColour(listed.group);
      header.appendChild(dot);
      const chevron = mk('span', 'group-header-chevron');
      chevron.innerHTML = icon('chevron');
      header.append(
        mk('span', 'group-header-name', listed.group || 'Ungrouped'),
        mk('span', 'group-header-count', listed.count.toLocaleString()),
        chevron,
      );
      return header;
    }
    const c = listed.chapter;
    const row = mk('div', 'crow' + (c === current ? ' current' : '') + (selected.has(c.id) ? ' selected' : ''));
    row.style.height = `${CHAPTER_ROW}px`;
    row.dataset.id = String(c.id);
    row.tabIndex = 0;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(selected.has(c.id)));
    row.setAttribute('aria-keyshortcuts', 'Space Control+A ArrowDown ArrowUp Shift+ArrowDown Shift+ArrowUp');

    const group = c.group || 'Ungrouped';
    if (c.group) {
      row.classList.add('grouped');
      row.dataset.group = String(groupSlot(group));
      row.style.setProperty('--group-color', groupColours[c.group] ?? defaultGroupColour(c.group));
    }

    const inner = mk('div', 'crow-inner');
    const grip = mk('span', 'drag-handle', '⠿');
    grip.title = 'Drag entry';
    grip.setAttribute('aria-label', 'Drag entry');
    grip.addEventListener('click', (event) => event.stopPropagation());
    const text = mk('div', 'ctext');
    text.appendChild(mk('div', 'cname', c.title));
    text.appendChild(mk('div', 'cmeta', c.subtitle));
    inner.append(grip, text);
    if (selected.size > 1 && selected.has(c.id)) inner.appendChild(mk('span', 'pick-mark', '✓'));
    row.appendChild(inner);
    return row;
  },
});

el.chapContent.addEventListener('click', (e) => {
  const groupHeader = (e.target as HTMLElement).closest<HTMLElement>('[data-list-group]');
  if (groupHeader) {
    const key = groupHeader.dataset.listGroup ?? '';
    if (collapsedGroups.has(key)) collapsedGroups.delete(key);
    else {
      collapsedGroups.add(key);
      const group = key === '__ungrouped__' ? '' : key;
      for (const chapter of chapters) if (chapter.group === group) selected.delete(chapter.id);
      if (selectionAnchor && chapters.find((chapter) => chapter.id === selectionAnchor)?.group === group) selectionAnchor = null;
    }
    saveCollapsedGroups();
    applyFilter();
    requestAnimationFrame(() => el.chapContent.querySelector<HTMLElement>(`[data-list-group="${CSS.escape(key)}"]`)?.focus());
    return;
  }
  const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
  if (!hit) return;
  const c = chapters.find((x) => x.id === Number(hit.dataset.id));
  if (!c) return;
  const mouse = e as MouseEvent;
  if (mouse.shiftKey && selectionAnchor !== null) {
    const a = shown.findIndex((x) => x.id === selectionAnchor);
    const b = shown.indexOf(c);
    if (!mouse.ctrlKey && !mouse.metaKey) selected.clear();
    if (a >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.add(shown[i].id);
  } else if (mouse.ctrlKey || mouse.metaKey) {
    if (selected.has(c.id)) selected.delete(c.id); else selected.add(c.id);
    selectionAnchor = c.id;
  } else {
    selected.clear();
    selected.add(c.id);
    selectionAnchor = c.id;
    openChapter(c);
    if (narrow()) setChaptersOpen(false);
  }
  updateListed();
  if (!narrow() || mouse.ctrlKey || mouse.metaKey || mouse.shiftKey) focusChapter(shown.indexOf(c));
});

function focusEntryListRow(rowIndex: number): void {
  if (rowIndex < 0 || rowIndex >= entryListRows.length) return;
  chapterList.scrollToIndex(rowIndex);
  requestAnimationFrame(() => {
    const row = entryListRows[rowIndex];
    if (row.kind === 'chapter') el.chapContent.querySelector<HTMLElement>(`[data-id="${row.chapter.id}"]`)?.focus();
    else el.chapContent.querySelector<HTMLElement>(`[data-list-group="${CSS.escape(row.group || '__ungrouped__')}"]`)?.focus();
  });
}

function focusChapter(index: number): void {
  if (index < 0 || index >= shown.length) return;
  focusEntryListRow(entryListRows.findIndex((row) => row.kind === 'chapter' && row.chapter === shown[index]));
}

el.chapScroll.addEventListener('pointerdown', (event) => {
  if (event.target === el.chapScroll || event.target === el.chapContent) el.chapScroll.focus({ preventScroll: true });
});

el.chapScroll.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  if (target.matches('input, textarea, select') || target.isContentEditable) return;
  const groupHeader = target.closest<HTMLElement>('[data-list-group]');
  const command = e.ctrlKey || e.metaKey;
  if (sharedReadOnly && (command || ['Delete', 'F2', 'F10', 'ContextMenu'].includes(e.key))) return;
  const finish = (): void => { e.preventDefault(); e.stopPropagation(); };
  const headerGroup = groupHeader
    ? (groupHeader.dataset.listGroup === '__ungrouped__' ? '' : groupHeader.dataset.listGroup ?? '')
    : undefined;
  if (groupHeader && (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')) {
    finish(); groupHeader.click(); return;
  }
  if (groupHeader && command && ['a', 'c', 'x', 'v'].includes(e.key.toLowerCase())) {
    finish();
    if (e.key.toLowerCase() === 'v') { void pasteEntries(headerGroup); return; }
    const members = groupMembers(headerGroup!);
    if (e.key.toLowerCase() === 'a') selectEntries(members);
    else copyEntries(members, e.key.toLowerCase() === 'x');
    return;
  }
  if (groupHeader && e.key === 'F2' && headerGroup) {
    finish(); renameGroupDialog(headerGroup); return;
  }
  if (groupHeader && e.key === 'Delete') {
    finish();
    if (headerGroup) deleteGroupDialog(headerGroup);
    else { selectEntries(groupMembers('')); confirmDelete(); }
    return;
  }
  if (groupHeader && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
    finish();
    const rect = groupHeader.getBoundingClientRect();
    openGroupContextMenu(rect.left + 18, rect.bottom + 3, headerGroup!);
    return;
  }
  if (groupHeader && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
    e.preventDefault(); e.stopPropagation();
    const key = groupHeader.dataset.listGroup ?? '';
    const at = entryListRows.findIndex((row) => row.kind === 'group' && (row.group || '__ungrouped__') === key);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? entryListRows.length - 1 : at + (e.key === 'ArrowDown' ? 1 : -1);
    focusEntryListRow(Math.max(0, Math.min(entryListRows.length - 1, next)));
    return;
  }
  const hit = target.closest<HTMLElement>('[data-id]');
  const c = shown.find((chapter) => chapter.id === Number(hit?.dataset.id))
    ?? (current && shown.includes(current) ? current : undefined)
    ?? shown[0];

  if (command && e.key.toLowerCase() === 'v') {
    finish();
    void pasteEntries();
    return;
  }
  if (!c) return;
  const at = shown.indexOf(c);
  if (command && e.key.toLowerCase() === 'a') {
    finish();
    selected.clear();
    for (const chapter of shown) selected.add(chapter.id);
    selectionAnchor = c.id;
    updateListed();
    focusChapter(at);
    return;
  }
  if (command && (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'x')) {
    finish();
    const picked = pickedChapters();
    copyEntries(picked.length ? picked : [c], e.key.toLowerCase() === 'x');
    return;
  }
  if (e.key === ' ' || e.key === 'Spacebar') {
    finish();
    if (selected.has(c.id)) selected.delete(c.id); else selected.add(c.id);
    selectionAnchor = c.id;
    updateListed();
    focusChapter(at);
    return;
  }
  if (e.key === 'Enter') {
    finish();
    selected.clear(); selected.add(c.id); selectionAnchor = c.id;
    openChapter(c); updateListed();
    focusChapter(at);
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    finish();
    const result = advanceSelection(
      shown.map((chapter) => chapter.id), c.id, selected, selectionAnchor,
      e.key === 'ArrowDown' ? 1 : -1, e.shiftKey, command,
    );
    selected.clear();
    for (const id of result.selected) selected.add(id);
    selectionAnchor = result.anchorId;
    const next = shown.findIndex((chapter) => chapter.id === result.activeId);
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
      const nextChapter = shown[next];
      if (nextChapter) openChapter(nextChapter);
    }
    updateListed();
    focusChapter(next);
    return;
  }
  if (e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') {
    finish();
    const page = Math.max(1, Math.floor(el.chapScroll.clientHeight / CHAPTER_ROW) - 1);
    const next = e.key === 'Home' ? 0
      : e.key === 'End' ? shown.length - 1
      : Math.max(0, Math.min(shown.length - 1, at + (e.key === 'PageDown' ? page : -page)));
    const nextChapter = shown[next];
    if (!nextChapter) return;
    if (e.shiftKey) {
      const anchor = Math.max(0, shown.findIndex((chapter) => chapter.id === (selectionAnchor ?? c.id)));
      selected.clear();
      for (let index = Math.min(anchor, next); index <= Math.max(anchor, next); index++) selected.add(shown[index].id);
    } else if (!command) {
      selected.clear(); selected.add(nextChapter.id); selectionAnchor = nextChapter.id;
      openChapter(nextChapter);
    }
    updateListed();
    focusChapter(next);
    return;
  }
  if (e.key === 'Delete') { finish(); confirmDelete(); return; }
  if (e.key === 'F2') { finish(); renameChapter(c); return; }
  if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
    finish();
    const r = hit?.getBoundingClientRect() ?? el.chapScroll.getBoundingClientRect();
    openChapterMenu(r.left + 18, r.top + 18, c);
  }
});

el.chapContent.addEventListener('contextmenu', (e) => {
  const hit = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
  if (!hit) return;
  const c = chapters.find((x) => x.id === Number(hit.dataset.id));
  if (!c) return;
  e.preventDefault();
  openChapterMenu(e.clientX, e.clientY, c);
});

el.chapScroll.addEventListener('contextmenu', (event) => {
  if (sharedReadOnly) return;
  if ((event.target as HTMLElement).closest('[data-id]')) return;
  event.preventDefault();
  const header = (event.target as HTMLElement).closest<HTMLElement>('[data-list-group]');
  if (header) {
    const key = header.dataset.listGroup ?? '';
    openGroupContextMenu(event.clientX, event.clientY, key === '__ungrouped__' ? '' : key);
    return;
  }
  showMenuAt(event.clientX, event.clientY, [
    menuItem('Paste entries', () => void pasteEntries(), { icon: 'clipboard', shortcut: 'Ctrl+V' }),
  ]);
});

let draggedChapterIds: number[] = [];

function clearDropMarks(): void {
  for (const node of el.chapContent.querySelectorAll('.drop-before, .drop-after, .drop-merge')) {
    node.classList.remove('drop-before', 'drop-after', 'drop-merge');
  }
  for (const node of el.groupDock.querySelectorAll('.drop-on')) node.classList.remove('drop-on');
}

function moveChaptersBeside(ids: number[], target: Chapter, after: boolean): void {
  const undo = captureUndo('entry move');
  if (!moveEntriesBeside(chapters, new Set(ids), target.id, after)) return;
  commitUndo(undo);
  if (target.group) ensureGroup(target.group);
  applyFilter();
  showEntryIdentity(current);
  schedulePersist();
}

function moveChaptersToGroup(ids: number[], group: string): void {
  const undo = captureUndo('group assignment');
  const chosen = group ? ensureGroup(group) : '';
  if (!moveEntriesToGroup(chapters, new Set(ids), chosen)) return;
  commitUndo(undo);
  applyFilter();
  showEntryIdentity(current);
  schedulePersist();
}

type RowDrop = 'before' | 'merge' | 'after';

function rowDropIntent(clientY: number, row: HTMLElement): RowDrop {
  const ratio = (clientY - row.getBoundingClientRect().top) / Math.max(1, row.offsetHeight);
  if (draggedChapterIds.length === 1 && ratio >= .22 && ratio <= .78) return 'merge';
  return ratio < .5 ? 'before' : 'after';
}

function proposeDropMerge(dragged: Chapter, target: Chapter): void {
  const picked = [dragged, target].sort((a, b) => chapters.indexOf(a) - chapters.indexOf(b));
  const wrap = mk('div', 'form-grid merge-proposal');
  wrap.appendChild(mk('p', 'dialog-text', `“${dragged.title}” and “${target.title}” will become one entry.`));
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const review = actionButton('Review merge', 'primary');
  cancel.addEventListener('click', closeModal);
  review.addEventListener('click', () => { closeModal(); mergeSelected(picked); });
  actions.append(cancel, review);
  wrap.appendChild(actions);
  openModal('Merge entries', wrap);
}

type EntryPointerDrop =
  | { kind: 'row'; target: Chapter; intent: RowDrop }
  | { kind: 'group'; group: string };

interface EntryPointerDrag {
  pointerId: number;
  handle: HTMLElement;
  pickedId: number;
  ids: number[];
  startX: number;
  startY: number;
  active: boolean;
  drop: EntryPointerDrop | null;
}

let entryPointerDrag: EntryPointerDrag | null = null;

function markDraggedRows(): void {
  if (!entryPointerDrag?.active) return;
  for (const id of entryPointerDrag.ids) {
    el.chapContent.querySelector<HTMLElement>(`[data-id="${id}"]`)?.classList.add('dragging');
  }
}

function finishEntryPointerDrag(cancelled: boolean): void {
  const drag = entryPointerDrag;
  if (!drag) return;
  entryPointerDrag = null;
  draggedChapterIds = [];
  clearDropMarks();
  for (const node of el.chapContent.querySelectorAll('.dragging')) node.classList.remove('dragging');
  document.body.classList.remove('entry-dragging');
  try { if (drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId); }
  catch {}
  if (!drag.active || cancelled || !drag.drop) { if (drag.active) updateListed(); return; }

  if (drag.drop.kind === 'group') {
    moveChaptersToGroup(drag.ids, drag.drop.group);
    return;
  }
  const { target, intent } = drag.drop;
  const dragged = drag.ids.length === 1
    ? chapters.find((chapter) => chapter.id === drag.ids[0])
    : undefined;
  if (intent === 'merge' && dragged) proposeDropMerge(dragged, target);
  else moveChaptersBeside(drag.ids, target, intent === 'after');
}

el.chapContent.addEventListener('pointerdown', (event) => {
  if (sharedReadOnly || event.button !== 0) return;
  const handle = (event.target as HTMLElement).closest<HTMLElement>('.drag-handle');
  const row = handle?.closest<HTMLElement>('[data-id]');
  if (!handle || !row) return;
  event.preventDefault();
  const pickedId = Number(row.dataset.id);
  entryPointerDrag = {
    pointerId: event.pointerId, handle, pickedId,
    ids: draggedIds(chapters, pickedId, selected),
    startX: event.clientX, startY: event.clientY, active: false, drop: null,
  };
  handle.setPointerCapture(event.pointerId);
});

el.chapContent.addEventListener('pointermove', (event) => {
  const drag = entryPointerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
  event.preventDefault();
  if (!drag.active) {
    drag.active = true;
    draggedChapterIds = drag.ids;
    if (!selected.has(drag.pickedId)) {
      selected.clear(); selected.add(drag.pickedId); selectionAnchor = drag.pickedId;
    }
    document.body.classList.add('entry-dragging');
  }

  const scrollBox = el.chapScroll.getBoundingClientRect();
  if (event.clientY < scrollBox.top + 28) el.chapScroll.scrollTop -= 18;
  else if (event.clientY > scrollBox.bottom - 28) el.chapScroll.scrollTop += 18;

  clearDropMarks();
  markDraggedRows();
  drag.drop = null;
  const underPointer = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
  const groupTarget = underPointer?.closest<HTMLElement>('[data-group-name]');
  if (groupTarget && (el.groupDock.contains(groupTarget) || groupTarget.matches('.group-header'))) {
    groupTarget.classList.add('drop-on');
    drag.drop = { kind: 'group', group: groupTarget.dataset.groupName ?? '' };
    return;
  }
  const row = underPointer?.closest<HTMLElement>('[data-id]');
  const target = chapters.find((chapter) => chapter.id === Number(row?.dataset.id));
  if (!row || !target || drag.ids.includes(target.id)) return;
  const intent = rowDropIntent(event.clientY, row);
  row.classList.add(`drop-${intent}`);
  drag.drop = { kind: 'row', target, intent };
});

el.chapContent.addEventListener('pointerup', (event) => {
  if (entryPointerDrag?.pointerId === event.pointerId) finishEntryPointerDrag(false);
});
el.chapContent.addEventListener('pointercancel', (event) => {
  if (entryPointerDrag?.pointerId === event.pointerId) finishEntryPointerDrag(true);
});

const narrow = (): boolean => window.matchMedia('(max-width: 980px)').matches;

let hasGroups = false;
const emptyNote = mk('div', 'list-empty');
emptyNote.hidden = true;
el.chapScroll.appendChild(emptyNote);

function renderGroupDock(): void {
  const groups = knownGroups();
  el.groupDock.hidden = !groups.length;
  if (!groups.length) { el.groupDock.replaceChildren(); return; }
  const frag = document.createDocumentFragment();
  for (const name of ['', ...groups]) {
    const button = actionButton(name || 'Ungrouped', 'group-drop');
    button.dataset.groupName = name;
    if (name) button.style.setProperty('--chip-color', groupColours[name] ?? defaultGroupColour(name));
    button.title = name ? `Move entries to ${name}` : 'Remove entries from their group';
    button.addEventListener('click', () => {
      collapsedGroups.delete(name || '__ungrouped__');
      applyFilter();
      const index = shown.findIndex((chapter) => (chapter.group || '') === name);
      if (index >= 0) focusChapter(index);
    });
    frag.appendChild(button);
  }
  el.groupDock.replaceChildren(frag);
}

function applyFilter(): void {
  const q = el.filter.value.trim().toLowerCase();
  groupOrder.clear();
  groupOrder.set('Ungrouped', groupOrder.size);
  for (const group of collectionGroups) if (!groupOrder.has(group)) groupOrder.set(group, groupOrder.size);
  for (const c of chapters) {
    const group = c.group || 'Ungrouped';
    if (!groupOrder.has(group)) groupOrder.set(group, groupOrder.size);
  }
  hasGroups = knownGroups().length > 0;
  document.body.classList.toggle('has-groups', hasGroups);
  matchedChapters = chapters
    .filter((c) => !q || `${c.group} ${c.title} ${c.subtitle}`.toLowerCase().includes(q))
    .map((c, sourceOrder) => ({ c, sourceOrder }))
    .sort((a, b) => (groupOrder.get(a.c.group || 'Ungrouped')! - groupOrder.get(b.c.group || 'Ungrouped')!) || a.sourceOrder - b.sourceOrder)
    .map(({ c }) => c);
  entryListRows = [];
  shown = [];
  if (!hasGroups) {
    for (const chapter of matchedChapters) {
      shown.push(chapter);
      entryListRows.push({ kind: 'chapter', chapter });
    }
  } else {
    const names = ['', ...knownGroups()];
    for (const name of names) {
      const inGroup = matchedChapters.filter((chapter) => chapter.group === name);
      if (!name && !inGroup.length) continue;
      if (q && !inGroup.length) continue;
      entryListRows.push({ kind: 'group', group: name, count: inGroup.length });
      if (collapsedGroups.has(name || '__ungrouped__')) continue;
      for (const chapter of inGroup) {
        shown.push(chapter);
        entryListRows.push({ kind: 'chapter', chapter });
      }
    }
  }
  chapterList.setCount(entryListRows.length);
  updateListed();
  renderGroupDock();
  syncSectionBar();
}
el.filter.addEventListener('input', applyFilter);

function updateListed(): void {
  const n = selected.size;
  el.listed.textContent = n > 1
    ? `${n} selected`
    : `${matchedChapters.length.toLocaleString()} ${matchedChapters.length === 1 ? 'entry' : 'entries'}`;
  chapterList.refresh();
}

function syncSectionBar(): void {
  emptyNote.hidden = entryListRows.length > 0;
  emptyNote.textContent = chapters.length ? 'No matches' : 'No entries yet';
  if (!entryListRows.length) { el.listBar.hidden = true; return; }
  el.listBar.hidden = false;
  el.sectionName.textContent = hasGroups ? 'Groups' : '';
}
el.chapScroll.addEventListener('scroll', syncSectionBar, { passive: true });

let chaptersOpen = false;
function setChaptersOpen(open: boolean): void {
  chaptersOpen = open;
  document.body.classList.toggle('chapters-open', open);
  el.scrim.hidden = !(open && narrow());
  el.chapToggle.setAttribute('aria-expanded', String(open));
  requestAnimationFrame(sizeBoard);
}
function toggleEntries(): void {
  setChaptersOpen(!chaptersOpen);
  if (!trainer.holding || narrow()) return;
  setKeepEntries(chaptersOpen);
  reopenEntries = !chaptersOpen;
}
el.chapToggle.addEventListener('click', toggleEntries);
el.chapClose.addEventListener('click', () => setChaptersOpen(false));
el.scrim.addEventListener('click', () => setChaptersOpen(false));

const rawNoteFor = (t: GameTree, n: number): string => {
  const parts = [...(t.textComments.get(n) ?? [])];
  if (t.source) for (const [from, to] of t.comments.get(n) ?? []) parts.push(decoder.decode(t.source.subarray(from, to)));
  return parts.join(' ').replace(/[{}]/g, '');
};

async function exportEntries(picked: Chapter[], filename = collectionName): Promise<void> {
  if (!picked.length) { toast('There are no entries to export'); return; }
  toast(`Preparing ${picked.length === 1 ? picked[0].title : `${picked.length.toLocaleString()} entries`}…`);
  const parts: BlobPart[] = [];
  for (let index = 0; index < picked.length; index++) {
    const chapter = picked[index];
    const chapterTree = treeOf(chapter);
    chapterTree.headers.White = chapter.title;
    chapterTree.headers.Black = chapter.subtitle;
    parts.push(writeGame(chapterTree, (node) => rawNoteFor(chapterTree, node)));
    if (index > 0 && index % 40 === 0) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  const base = picked.length === 1 ? picked[0].title : filename;
  download(`${safeName(base)}.pgn`, new Blob(parts, { type: 'application/x-chess-pgn' }));
  toast(`Exported ${picked.length.toLocaleString()} ${picked.length === 1 ? 'entry' : 'entries'}`);
}

const pickedChapters = (): Chapter[] => chapters.filter((c) => selected.has(c.id));

interface ClipboardEntry {
  title: string;
  subtitle: string;
  group: string;
  pgn: string;
}

let entryClipboard: ClipboardEntry[] = [];
let entryClipboardText = '';

function removeEntries(picked: Chapter[], recordUndo = true): void {
  if (!picked.length) return;
  if (recordUndo) rememberUndo('entry deletion');
  const ids = new Set(picked.map((chapter) => chapter.id));
  const first = Math.min(...picked.map((chapter) => chapters.indexOf(chapter)));
  const removedCurrent = !!current && ids.has(current.id);
  chapters = chapters.filter((chapter) => !ids.has(chapter.id));
  selected.clear();
  selectionAnchor = null;
  applyFilter();
  if (removedCurrent) {
    const next = chapters[Math.min(first, chapters.length - 1)];
    if (next) openChapter(next); else clearViewer();
  }
  schedulePersist();
}

function copyEntries(picked: Chapter[], cut = false): void {
  if (!picked.length) return;
  entryClipboard = picked.map((chapter) => {
    const chapterTree = treeOf(chapter);
    return {
      title: chapter.title,
      subtitle: chapter.subtitle,
      group: chapter.group,
      pgn: writeGame(chapterTree, (node) => rawNoteFor(chapterTree, node)),
    };
  });
  entryClipboardText = entryClipboard.map((entry) => entry.pgn).join('\n\n');
  void navigator.clipboard?.writeText(entryClipboardText).catch(() => {});
  if (cut) removeEntries(picked);
  toast(`${picked.length.toLocaleString()} ${picked.length === 1 ? 'entry' : 'entries'} ${cut ? 'cut' : 'copied'}`);
}

function copiedTitle(title: string, used: Set<string>): string {
  const base = `${title} copy`;
  if (!used.has(base.toLocaleLowerCase())) { used.add(base.toLocaleLowerCase()); return base; }
  let suffix = 2;
  while (used.has(`${base} ${suffix}`.toLocaleLowerCase())) suffix++;
  const chosen = `${base} ${suffix}`;
  used.add(chosen.toLocaleLowerCase());
  return chosen;
}

async function pasteEntries(destinationGroup?: string): Promise<void> {
  let text = '';
  try { text = await navigator.clipboard?.readText?.() ?? ''; }
  catch {}

  const undo = captureUndo('entry paste');
  const useInternal = entryClipboard.length > 0 && (!text || text === entryClipboardText);
  const made: Chapter[] = [];
  const usedTitles = new Set(chapters.map((chapter) => chapter.title.toLocaleLowerCase()));
  if (useInternal) {
    for (const copied of entryClipboard) {
      const source = new TextEncoder().encode(copied.pgn);
      const game = scanGames(source)[0];
      if (!game) continue;
      const chapter = chaptersFrom([game], source, undefined, copied.group ? ensureGroup(copied.group) : '')[0];
      chapter.title = copiedTitle(copied.title, usedTitles);
      chapter.subtitle = copied.subtitle;
      made.push(chapter);
    }
  } else if (text.trim()) {
    const source = new TextEncoder().encode(text.trim());
    made.push(...chaptersFrom(scanGames(source), source));
  }

  if (!made.length) { toast('The clipboard does not contain PGN entries'); return; }
  commitUndo(undo);
  if (destinationGroup !== undefined) {
    const chosen = destinationGroup ? ensureGroup(destinationGroup) : '';
    for (const chapter of made) chapter.group = chosen;
  }
  const selectedIndexes = chapters.map((chapter, index) => selected.has(chapter.id) ? index : -1).filter((index) => index >= 0);
  const after = selectedIndexes.length ? Math.max(...selectedIndexes) : (current ? chapters.indexOf(current) : chapters.length - 1);
  chapters.splice(after + 1, 0, ...made);
  selected.clear();
  for (const chapter of made) selected.add(chapter.id);
  selectionAnchor = made[0].id;
  setEmpty(false);
  applyFilter();
  openChapter(made[0]);
  schedulePersist();
  toast(`${made.length.toLocaleString()} ${made.length === 1 ? 'entry' : 'entries'} pasted`);
}

function groupMembers(group: string): Chapter[] {
  return chapters.filter((chapter) => chapter.group === group);
}

function selectEntries(entries: Chapter[]): void {
  selected.clear();
  for (const chapter of entries) selected.add(chapter.id);
  selectionAnchor = entries[0]?.id ?? null;
  updateListed();
}

function openGroupContextMenu(x: number, y: number, group: string): void {
  if (sharedReadOnly) return;
  const members = groupMembers(group);
  const count = members.length;
  const label = group || 'Ungrouped';
  const items: HTMLElement[] = [
    menuItem(`Export ${count || ''} ${count === 1 ? 'entry' : 'entries'} as PGN`.replace('  ', ' '), () => void exportEntries(members, label), {
      icon: 'download', disabled: !count,
    }),
    menuItem(`Copy ${count || ''} ${count === 1 ? 'entry' : 'entries'}`.replace('  ', ' '), () => copyEntries(members), {
      icon: 'clipboard', shortcut: 'Ctrl+C', disabled: !count,
    }),
    menuItem(`Cut ${count || ''} ${count === 1 ? 'entry' : 'entries'}`.replace('  ', ' '), () => copyEntries(members, true), {
      icon: 'scissors', shortcut: 'Ctrl+X', disabled: !count,
    }),
    menuItem(`Paste into ${label}`, () => void pasteEntries(group), { icon: 'clipboard', shortcut: 'Ctrl+V' }),
    menuSep(),
    menuItem('Train group', () => trainEntries(members, 'group'), { icon: 'train', disabled: !count || !group }),
    ...(count ? [sideItem(members)] : []),
    menuItem(count >= 2 ? `Merge ${count} entries…` : 'Merge entries', () => mergeSelected(members), {
      icon: 'merge', disabled: count < 2,
    }),
    menuItem(count ? `Move ${count} ${count === 1 ? 'entry' : 'entries'} to group…` : 'Move entries to group…', () => addPickedToGroup(members), {
      icon: 'group', disabled: !count,
    }),
  ];
  if (group) {
    items.push(
      menuSep(),
      menuItem('Rename group…', () => renameGroupDialog(group), { icon: 'pencil', shortcut: 'F2' }),
      menuItem('Disband (keep entries)', () => disbandGroup(group), { icon: 'group' }),
      menuItem('Delete group and entries…', () => deleteGroupDialog(group), { icon: 'trash', danger: true, shortcut: 'Delete' }),
    );
  } else {
    items.push(menuSep(), menuItem(`Delete ${count} ${count === 1 ? 'entry' : 'entries'}…`, () => {
      selectEntries(members);
      confirmDelete();
    }, { icon: 'trash', danger: true, disabled: !count, shortcut: 'Delete' }));
  }
  showMenuAt(x, y, items);
}

function sideItem(entries: Chapter[]): HTMLElement {
  const side: Side = entries.every((chapter) => sideOf(chapter) === 'black') ? 'white' : 'black';
  return menuItem(`Set side to ${side === 'white' ? 'White' : 'Black'}`, () => { rememberUndo('board side'); setSide(entries, side); }, { icon: 'side' });
}

function trainEntries(entries: Chapter[], scope: 'entry' | 'selected' | 'group'): void {
  if (!current || !entries.includes(current)) openChapter(entries[0]);
  setPositionPane('train');
  trainer.open(scope);
}

function openChapterMenu(x: number, y: number, context: Chapter): void {
  if (sharedReadOnly) return;
  if (!selected.has(context.id)) {
    selected.clear();
    selected.add(context.id); selectionAnchor = context.id; updateListed();
  }
  const picked = pickedChapters();
  const items: HTMLElement[] = [];
  items.push(
    menuItem(picked.length === 1 ? 'Export PGN' : `Export ${picked.length} as PGN`, () => void exportEntries(picked), { icon: 'download' }),
    menuItem(picked.length === 1 ? 'Copy entry' : `Copy ${picked.length} entries`, () => copyEntries(picked), { icon: 'clipboard', shortcut: 'Ctrl+C' }),
    menuItem(picked.length === 1 ? 'Cut entry' : `Cut ${picked.length} entries`, () => copyEntries(picked, true), { icon: 'scissors', shortcut: 'Ctrl+X' }),
    menuItem('Paste entries', () => void pasteEntries(), { icon: 'clipboard', shortcut: 'Ctrl+V' }),
    menuSep(),
    menuItem(picked.length === 1 ? 'Train' : `Train ${picked.length} entries`, () => trainEntries(picked, picked.length === 1 ? 'entry' : 'selected'), { icon: 'train' }),
    sideItem(picked),
  );
  if (picked.length === 1) items.push(menuItem('Rename…', () => renameChapter(picked[0]), { icon: 'pencil' }));
  items.push(menuItem(picked.length === 1 ? 'Add to group…' : `Add ${picked.length} to group…`, () => addPickedToGroup(picked), { icon: 'group' }));
  items.push(menuItem(
    picked.length >= 2 ? `Merge ${picked.length}…` : 'Merge entries',
    () => mergeSelected(picked),
    { icon: 'merge', disabled: picked.length < 2 },
  ));
  items.push(menuItem(
    picked.length === 1 ? 'Delete…' : `Delete ${picked.length}…`,
    confirmDelete, { icon: 'trash', danger: true },
  ));
  if (picked.length === 1) items.push(menuSep(), menuHint('Ctrl-click to pick more'));
  showMenuAt(x, y, items);
}

function renameChapter(chapter: Chapter): void {
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const title = input(chapter.title);
  const subtitle = input(chapter.subtitle);
  title.required = true;
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const save = actionButton('Save', 'primary');
  cancel.addEventListener('click', closeModal);
  save.type = 'submit';
  actions.append(cancel, save);
  form.append(field('Title', title), field('Subtitle (optional)', subtitle), actions);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    rememberUndo('entry rename');
    chapter.title = title.value.trim() || 'Entry';
    chapter.subtitle = subtitle.value.trim();
    if (chapter.tree) {
      chapter.tree.headers.White = chapter.title;
      chapter.tree.headers.Black = chapter.subtitle;
    }
    closeModal(); applyFilter(); openChapter(chapter); schedulePersist();
  });
  openModal('Entry details', form);
}

function addPickedToGroup(picked: Chapter[]): void {
  if (!picked.length) return;
  const initial = picked.every((chapter) => chapter.group === picked[0].group) ? picked[0].group : '';
  const picker = groupPicker(initial);
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const hint = mk('p', 'form-hint', picked.length === 1
    ? 'Choose Ungrouped to move this entry out of its current group.'
    : 'The same group will be applied to every selected entry.');
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const apply = actionButton('Apply', 'primary');
  cancel.addEventListener('click', closeModal);
  apply.type = 'submit';
  actions.append(cancel, apply);
  form.append(picker.element, hint, actions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    rememberUndo('group assignment');
    const group = picker.value() ? ensureGroup(picker.value()) : '';
    for (const chapter of picked) chapter.group = group;
    closeModal();
    applyFilter();
    showEntryIdentity(current);
    schedulePersist();
  });
  openModal(picked.length === 1 ? 'Add to group' : `Group ${picked.length} entries`, form);
}

function mergeSelected(picked: Chapter[]): void {
  const trees = picked.map((c) => treeOf(c));
  const roots = new Set(trees.map((t) => makeFen(rootPosition(t.startFen).toSetup()).split(' ').slice(0, 4).join(' ')));
  if (roots.size !== 1) {
    toast('Entries must start from the same position');
    return;
  }
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const title = input('Merged entry');
  const subtitle = input(`${picked.length} entries`);
  const group = groupPicker(picked.every((c) => c.group === picked[0].group) ? picked[0].group : '');
  title.required = true;
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const create = actionButton('Merge', 'primary');
  cancel.addEventListener('click', closeModal);
  create.type = 'submit';
  actions.append(cancel, create);
  form.append(field('Title', title), field('Subtitle (optional)', subtitle), group.element, actions);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    create.disabled = true;
    create.textContent = 'Merging…';
    const madeTitle = title.value.trim() || 'Merged entry';
    const madeSubtitle = subtitle.value.trim();
    requestAnimationFrame(() => setTimeout(() => {
      rememberUndo('entry merge');
      const result = mergeTrees(trees.map((t) => ({ tree: t, comment: (n) => rawNoteFor(t, n) })), madeTitle, madeSubtitle);
      const made = makeChapter(madeTitle, madeSubtitle, result.tree, group.value() ? ensureGroup(group.value()) : '');
      const insertAt = Math.min(...picked.map((c) => chapters.indexOf(c)));
      const mergedIds = new Set(picked.map((chapter) => chapter.id));
      chapters = chapters.filter((chapter) => !mergedIds.has(chapter.id));
      chapters.splice(insertAt, 0, made);
      selected.clear(); selected.add(made.id); selectionAnchor = made.id;
      closeModal(); applyFilter(); openChapter(made); schedulePersist();
      toast(`Merged into “${madeTitle}”`);
    }, 0));
  });
  openModal('Merge entries', form);
}

function confirmDelete(): void {
  const picked = pickedChapters();
  if (!picked.length) return;
  const wrap = mk('div', 'form-grid');
  wrap.appendChild(mk('p', 'dialog-text', picked.length === 1
    ? `Delete “${picked[0].title}”?`
    : `Delete ${picked.length} entries?`));
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const remove = actionButton('Delete', 'danger');
  cancel.addEventListener('click', closeModal);
  remove.addEventListener('click', () => {
    closeModal();
    removeEntries(picked);
  });
  actions.append(cancel, remove);
  wrap.appendChild(actions);
  openModal(picked.length === 1 ? 'Delete entry' : 'Delete entries', wrap);
}

function clearViewer(): void {
  trainer.yield();
  closeCommentComposer(false);
  current = null; annotationCache.clear(); revealedPath.clear();
  tree = new GameTree();
  nav = new Navigator(tree, Chess.default());
  el.groupTitle.textContent = '';
  el.entryTitle.textContent = '';
  renderMoveList(nav.root);
  render();
  setEmpty(true);
  faceSide();
  trainer.refresh();
}

function openNewChapter(): void {
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const title = input(`Entry ${chapters.length + 1}`);
  const subtitle = input('');
  const group = groupPicker();
  const fen = input('', 'Standard starting position');
  title.required = true;
  const hint = mk('p', 'form-hint', 'Leave the FEN blank to start from the standard position.');
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const create = actionButton('Create', 'primary');
  cancel.addEventListener('click', closeModal);
  create.type = 'submit';
  actions.append(cancel, create);
  form.append(
    field('Title', title), field('Subtitle (optional)', subtitle),
    group.element, field('Starting FEN (optional)', fen), hint, actions,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const madeTitle = title.value.trim() || 'Entry';
    const madeSubtitle = subtitle.value.trim();
    const startFen = fen.value.trim();
    if (startFen) {
      const setup = parseFen(startFen);
      if (!setup.isOk || !Chess.fromSetup(setup.value).isOk) { toast('Not a legal position'); return; }
    }
    rememberUndo('entry creation');
    const t = new GameTree();
    t.startFen = startFen || undefined;
    t.headers = {
      Event: madeTitle, Site: '?', Date: '????.??.??', Round: '?',
      White: madeTitle, Black: madeSubtitle, Result: '*',
    };
    if (startFen) { t.headers.SetUp = '1'; t.headers.FEN = startFen; }
    const made = makeChapter(madeTitle, madeSubtitle, t, group.value() ? ensureGroup(group.value()) : '');
    const at = current ? chapters.indexOf(current) + 1 : chapters.length;
    chapters.splice(at, 0, made);
    selected.clear(); selected.add(made.id); selectionAnchor = made.id;
    closeModal(); setEmpty(false); applyFilter(); openChapter(made); schedulePersist();
  });
  openModal('New entry', form);
}

function openPastePgn(): void {
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const title = input('', 'Keep the PGN title');
  const subtitle = input('', 'Keep the PGN subtitle');
  const group = groupPicker();
  const pgn = document.createElement('textarea');
  pgn.placeholder = '[Event "My study"]\n\n1. e4 e5 2. Nf3';
  pgn.required = true;
  const hint = mk('p', 'form-hint', 'Each game becomes an entry. Title overrides apply only when pasting one game.');
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const create = actionButton('Add entries', 'primary');
  cancel.addEventListener('click', closeModal);
  create.type = 'submit';
  actions.append(cancel, create);
  const options = mk('details', 'quick-start-options');
  options.append(mk('summary', '', 'More options'), field('Subtitle override', subtitle), group.element);
  form.append(
    field('Title override (optional)', title), field('PGN', pgn), hint, options, actions,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const undo = captureUndo('PGN paste');
    const source = new TextEncoder().encode(pgn.value.trim());
    const made = chaptersFrom(scanGames(source), source, undefined, group.value() ? ensureGroup(group.value()) : '');
    if (!made.length) { toast('No games found'); return; }
    commitUndo(undo);
    if (made.length === 1) {
      const madeTitle = title.value.trim();
      const madeSubtitle = subtitle.value.trim();
      if (madeTitle) made[0].title = madeTitle;
      if (madeSubtitle) made[0].subtitle = madeSubtitle;
    }
    const at = current ? chapters.indexOf(current) + 1 : chapters.length;
    chapters.splice(at, 0, ...made);
    selected.clear(); selected.add(made[0].id); selectionAnchor = made[0].id;
    closeModal(); setEmpty(false); applyFilter(); openChapter(made[0]); schedulePersist();
    if (made.length > 1) toast(`${made.length.toLocaleString()} entries added`);
  });
  openModal('Paste PGN', form);
}

async function addStoredSource(id: string): Promise<void> {
  const buffer = await getSource(id);
  if (!buffer) { toast('That file is no longer available'); return; }
  const source = new Uint8Array(buffer);
  const made = chaptersFrom(scanGames(source), source, id);
  if (!made.length) { toast('No games found'); return; }
  rememberUndo('stored-file import');
  chapters.push(...made);
  setEmpty(false); applyFilter();
  if (!current && made[0]) openChapter(made[0]);
  schedulePersist(); closeModal();
  toast(`${made.length.toLocaleString()} entries added`);
}

async function openLibrary(): Promise<void> {
  const wrap = mk('div', 'library-list');
  const sources = await listSources();
  if (!sources.length) wrap.appendChild(mk('p', 'dialog-text', 'Nothing stored yet.'));
  for (const source of sources) {
    const row = mk('div', 'library-row');
    const meta = mk('div', 'library-meta');
    meta.append(mk('div', 'library-name', source.name), mk('div', 'library-detail', `${(source.size / 1048576).toFixed(1)} MB`));
    const add = actionButton('Add');
    add.addEventListener('click', () => void addStoredSource(source.id));
    const forget = actionButton('Forget');
    forget.addEventListener('click', async () => {
      if (chapters.some((c) => c.sourceId === source.id)) { toast('Remove its entries first'); return; }
      await removeSource(source.id); row.remove();
    });
    row.append(meta, add, forget); wrap.appendChild(row);
  }
  openModal('Stored files', wrap);
}

async function importFiles(files: File[]): Promise<void> {
  if (sharedReadOnly || !files.length) return;
  const undo = captureUndo('PGN import');
  let added = 0, totalBytes = 0, persisted = true;
  for (const file of files) {
    const buffer = await file.arrayBuffer();
    totalBytes += buffer.byteLength;
    let sourceId: string | undefined;
    try { sourceId = await storeSource(file.name, buffer.slice(0)); }
    catch { persisted = false; }
    const source = new Uint8Array(buffer);
    const made = chaptersFrom(scanGames(source), source, sourceId);
    chapters.push(...made); added += made.length;
  }
  if (added) commitUndo(undo);
  selected.clear(); selectionAnchor = null; el.filter.value = '';
  setEmpty(false); applyFilter(); setChaptersOpen(chapters.length > 1 && !narrow());
  if (!current && chapters[0]) openChapter(chapters[0]);
  schedulePersist();
  const size = `${(totalBytes / 1048576).toFixed(1)} MB`;
  toast(persisted
    ? `${added.toLocaleString()} entries read from ${size}`
    : `${added.toLocaleString()} entries read from ${size}, but not saved`);
}

el.fileInput.addEventListener('change', () => {
  const files = [...(el.fileInput.files ?? [])];
  el.fileInput.value = '';
  void importFiles(files);
});
for (const l of document.querySelectorAll<HTMLElement>('label[for="file-input"]')) {
  l.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.fileInput.click(); }
  });
}
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  if ($('workspace-view').hidden) return;
  const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.name.toLowerCase().endsWith('.pgn'));
  if (files.length && !location.pathname.startsWith('/shared/')) {
    void workspaceTransition.then(() => importFiles(files)).catch(() => toast('Could not import these files'));
  }
});

el.welcomeNew.addEventListener('click', openNewChapter);
el.welcomePaste.addEventListener('click', openPastePgn);

el.addEntry.addEventListener('click', (e) => {
  e.stopPropagation();
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  showMenuAt(r.right, r.bottom + 6, [
    menuItem('New entry', openNewChapter, { icon: 'plus' }),
    menuItem('Import PGN…', () => el.fileInput.click(), { icon: 'file' }),
    menuItem('Paste PGN…', openPastePgn, { icon: 'clipboard' }),
    menuSep(),
    menuItem('Create group…', openCreateGroup, { icon: 'group' }),
    menuItem('Stored files…', () => void openLibrary(), { icon: 'archive' }),
  ], 'right');
});

const ACTIVE_COLLECTION = 'pgnreader-active-collection';
const COLLAPSED_GROUPS_PREFIX = 'pgnreader-collapsed-groups:';
const RESUME_PREFIX = 'prepcove-resume:';
let rememberedPosition = '';

function resumePosition(id: string): { entry: number; path: string } | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(RESUME_PREFIX + id) ?? 'null');
    if (data && Number.isSafeInteger(data.entry) && data.entry >= 0 &&
        typeof data.path === 'string' && data.path.length <= 2048 &&
        /^(?:\d{1,5}(?:\.\d{1,5})*)?$/.test(data.path)) return data;
  } catch {}
}

function loadCollapsedGroups(): void {
  collapsedGroups.clear();
  try {
    const saved = JSON.parse(localStorage.getItem(`${COLLAPSED_GROUPS_PREFIX}${collectionId}`) ?? '[]');
    if (Array.isArray(saved)) for (const name of saved) if (typeof name === 'string') collapsedGroups.add(name);
  } catch {}
}

function saveCollapsedGroups(): void {
  if (sharedReadOnly) return;
  try { localStorage.setItem(`${COLLAPSED_GROUPS_PREFIX}${collectionId}`, JSON.stringify([...collapsedGroups])); }
  catch {}
}

async function refreshCollectionPicker(): Promise<void> {
  el.collectionName.textContent = collectionName;
  document.dispatchEvent(new CustomEvent('prepcove:collection', {
    detail: { id: collectionId, name: collectionName, entries: chapters.length },
  }));
}

async function openCollectionBrowser(): Promise<void> {
  await persistWorkspace();
  const workspaces = await listWorkspaces();
  const wrap = mk('div', 'collection-list');
  const intro = mk('div', 'collection-browser-head');
  intro.append(actionButton('New collection', 'primary'));
  intro.lastElementChild!.addEventListener('click', () => { closeModal(); newCollectionDialog(); });
  wrap.appendChild(intro);
  for (const workspace of workspaces) {
    const name = workspace.name || (workspace.id === 'current' ? 'My collection' : 'Untitled collection');
    const row = rowButton(`collection-row${workspace.id === collectionId ? ' current' : ''}`);
    const text = mk('span', 'collection-row-text');
    text.append(mk('strong', '', name), mk('small', '', `${workspace.chapters.length.toLocaleString()} entries`));
    row.append(text, mk('span', 'collection-open', workspace.id === collectionId ? 'Current' : 'Open'));
    row.addEventListener('click', async () => {
      if (workspace.id === collectionId) { closeModal(); return; }
      closeModal(); await switchCollection(workspace.id, false);
    });
    wrap.appendChild(row);
  }
  openModal('Collections', wrap);
}

function newCollectionDialog(): void {
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const name = input('New collection');
  name.required = true;
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const create = actionButton('Create collection', 'primary');
  cancel.addEventListener('click', closeModal);
  create.type = 'submit'; actions.append(cancel, create);
  form.append(field('Collection name', name), actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await persistWorkspace();
    const id = crypto.randomUUID();
    const now = Date.now();
    await storeWorkspace({ id, name: name.value.trim() || 'New collection', groups: [], chapters: [], currentIndex: 0, createdAt: now, updatedAt: now, pinned: false, coverColour: defaultCoverColour(id) });
    closeModal();
    await switchCollection(id, false);
    document.dispatchEvent(new CustomEvent('prepcove:collection-created', { detail: { id } }));
  });
  openModal('New collection', form);
}

async function wholeSide(): Promise<Side | 'mixed'> {
  if (!collectionSide) await learnSides();
  const sides = new Set<Side>();
  for (const chapter of chapters) { sides.add(sideOf(chapter)); if (sides.size > 1) return 'mixed'; }
  return [...sides][0] ?? collectionSide ?? 'white';
}

async function collectionSettingsDialog(): Promise<void> {
  const now = await wholeSide();
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const name = input(collectionName);
  name.required = true;
  const side = document.createElement('select');
  for (const [value, label] of [['white', 'White'], ['black', 'Black'], ...(now === 'mixed' ? [['mixed', 'Mixed']] : [])]) {
    side.append(new Option(label, value, false, value === now));
  }
  const sideField = field('Board side', side);
  const tip = infoTip('');
  sideField.querySelector('.field-label')!.append(tip);
  const describe = () => {
    const text = side.value === 'mixed' ? 'Some entries are for White and some for Black.'
      : `Every entry opens from ${side.value === 'white' ? 'White' : 'Black'}’s side, and you play ${side.value === 'white' ? 'White' : 'Black'} in Train.`;
    tip.dataset.tip = text;
    tip.setAttribute('aria-label', text);
  };
  side.addEventListener('change', describe);
  describe();
  const suggested = loadWorkspace(collectionId).then((saved) => saved ? readCollection(saved) : undefined)
    .then((index) => suggestedOpenings(index));
  const tagging = tagEditor({ tags: collectionTags, openings: collectionOpenings }, suggested);
  const tagsField = mk('div', 'field tags-field');
  tagsField.append(mk('span', 'field-label', 'Tags'), tagging.element);
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const save = actionButton('Save', 'primary');
  cancel.addEventListener('click', closeModal);
  save.type = 'submit'; actions.append(cancel, save);
  form.append(field('Name', name), sideField, tagsField, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    rememberUndo('collection settings');
    collectionName = name.value.trim() || 'Untitled collection';
    if (side.value !== now) setSide(null, side.value as Side);
    ({ tags: collectionTags, openings: collectionOpenings } = tagging.value());
    closeModal(); showEntryIdentity(current); await persistWorkspace(); await refreshCollectionPicker();
  });
  openModal('Collection settings', form);
}
document.addEventListener('prepcove:collection-settings', () => void workspaceTransition.then(collectionSettingsDialog));
document.addEventListener('prepcove:export', () => void workspaceTransition.then(() => exportEntries(chapters)));

function deleteCollectionDialog(): void {
  const wrap = mk('div', 'form-grid');
  wrap.appendChild(mk('p', 'dialog-text', `Move “${collectionName}” to Trash? You can restore it from My Cove for 30 days.`));
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const remove = actionButton('Move to Trash', 'danger');
  cancel.addEventListener('click', closeModal);
  remove.addEventListener('click', async () => {
    closeModal();
    const oldId = collectionId;
    const remaining = (await listWorkspaces()).filter((w) => w.id !== oldId);
    await trashWorkspace(oldId);
    if (remaining[0]) await switchCollection(remaining[0].id, false);
    else {
      const id = crypto.randomUUID();
      const now = Date.now();
      await storeWorkspace({ id, name: 'My collection', groups: [], chapters: [], currentIndex: 0, createdAt: now, updatedAt: now, pinned: false, coverColour: defaultCoverColour(id) });
      await switchCollection(id, false);
    }
  });
  actions.append(cancel, remove); wrap.appendChild(actions);
  openModal('Move to Trash', wrap);
}

async function switchCollection(id: string, saveCurrent = true): Promise<void> {
  stopTraining();
  if (saveCurrent) await persistWorkspace();
  setSharedReadOnly(false);
  window.clearTimeout(persistTimer);
  undoStack.length = 0;
  chapters = []; shown = []; matchedChapters = []; entryListRows = []; collectionGroups = []; selected.clear(); selectionAnchor = null; current = null;
  collectionId = id;
  loadCollapsedGroups();
  const saved = await loadWorkspace(id);
  collectionName = saved?.name || (id === 'current' ? 'My collection' : 'Untitled collection');
  collectionCreatedAt = saved?.createdAt ?? saved?.updatedAt ?? Date.now();
  collectionPinned = saved?.pinned ?? false;
  collectionCoverColour = saved?.coverColour ?? defaultCoverColour(id);
  localStorage.setItem(ACTIVE_COLLECTION, id);
  el.filter.value = '';
  applyFilter(); clearViewer(); await refreshCollectionPicker(); await restoreWorkspace(id);
  document.dispatchEvent(new CustomEvent('prepcove:collection-opened', { detail: { id } }));
  await markWorkspaceOpened(id).catch(() => undefined);
  await refreshCollectionPicker();
}

el.collectionBrowser.addEventListener('click', () => void openCollectionBrowser());

function collectionCoverDialog(): void {
  const wrap = mk('div', 'collection-cover-chooser');
  wrap.appendChild(mk('p', 'dialog-text', 'This changes the library cover only.'));
  const choices = mk('div', 'collection-cover-choices');
  for (let colour = 0; colour < COVER_COUNT; colour++) {
    const button = rowButton(colour === collectionCoverColour ? 'selected' : '');
    button.style.setProperty('--choice-colour', coverColourVar(colour));
    button.setAttribute('aria-label', `Cover colour ${colour + 1}`);
    button.setAttribute('aria-pressed', String(colour === collectionCoverColour));
    button.innerHTML = '<svg viewBox="0 0 36 36" aria-hidden="true"><path class="cove" d="M6 23.5c4.7-1.1 7.1-5.6 8.6-11.8 4.1 4.1 8.6 6.2 15.4 6.3-2.9 7.2-8.2 11-15.2 11C10.9 29 7.9 27.2 6 23.5Z"/><path class="wave" d="M8 19.5c4.4.2 7.8 2 10.1 5.3"/></svg>';
    button.addEventListener('click', () => {
      if (colour === collectionCoverColour) { closeModal(); return; }
      rememberUndo('collection cover');
      collectionCoverColour = colour;
      closeModal(); schedulePersist();
    });
    choices.appendChild(button);
  }
  wrap.appendChild(choices);
  openModal('Collection cover', wrap);
  if (document.documentElement.dataset.look) requestAnimationFrame(() => choices.querySelector<HTMLElement>('.selected')?.focus());
}

function openCollectionMenu(e: Event): void {
  e.stopPropagation();
  const anchor = e.currentTarget as HTMLElement;
  const r = anchor.getBoundingClientRect();
  const fromCrumb = anchor === el.collectionCrumb;
  showMenuAt(fromCrumb ? r.left : r.right, r.bottom + 6, [
    menuItem('Visibility…', () => document.dispatchEvent(new Event('prepcove:visibility')), { icon: 'share' }),
    menuSep(),
    menuItem('Collection settings…', () => void collectionSettingsDialog(), { icon: 'gear' }),
    menuItem('Choose cover colour…', collectionCoverDialog, { icon: 'palette' }),
    menuSep(),
    menuItem('Check my games…', checkGamesDialog, { icon: 'train', disabled: !chapters.length }),
    menuItem('Find gaps in my repertoire…', findGapsDialog, { icon: 'branch', disabled: !chapters.length }),
    menuSep(),
    menuItem('Export collection PGN', () => void exportEntries(chapters), { icon: 'download', disabled: !chapters.length }),
    menuItem('Manage groups…', openGroupColours, { icon: 'palette' }),
    menuItem('Keyboard shortcuts', openShortcuts, { icon: 'keyboard' }),
    menuSep(),
    menuItem('Move to Trash…', deleteCollectionDialog, { icon: 'trash', danger: true }),
  ], fromCrumb ? 'left' : 'right');
}
el.collectionMenu.addEventListener('click', openCollectionMenu);
el.collectionCrumb.addEventListener('click', (e) => { if (!sharedReadOnly) openCollectionMenu(e); });

function forgetGroup(name: string): void {
  collectionGroups = collectionGroups.filter((group) => group !== name);
  collapsedGroups.delete(name);
  saveCollapsedGroups();
  delete groupColours[name];
  saveGroupColours();
}

function renameGroupDialog(oldName: string, returnToManager = false): void {
  const form = mk('form', 'form-grid') as HTMLFormElement;
  const name = input(oldName);
  name.required = true;
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const save = actionButton('Rename', 'primary');
  cancel.addEventListener('click', returnToManager ? openGroupColours : closeModal);
  save.type = 'submit';
  actions.append(cancel, save);
  form.append(field('Group name', name), actions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const next = name.value.trim();
    if (!next) return;
    const conflict = knownGroups().some((group) => group !== oldName && group.toLocaleLowerCase() === next.toLocaleLowerCase());
    if (conflict) { toast('That group already exists'); name.select(); return; }
    rememberUndo('group rename');
    for (const chapter of chapters) if (chapter.group === oldName) chapter.group = next;
    collectionGroups = collectionGroups.map((group) => group === oldName ? next : group);
    if (collapsedGroups.delete(oldName)) { collapsedGroups.add(next); saveCollapsedGroups(); }
    if (oldName !== next && groupColours[oldName]) {
      groupColours[next] = groupColours[oldName];
      delete groupColours[oldName];
      saveGroupColours();
    }
    applyFilter();
    showEntryIdentity(current);
    schedulePersist();
    toast(`Group renamed to ${next}`);
    if (returnToManager) openGroupColours(); else closeModal();
  });
  openModal('Rename group', form);
}

function disbandGroup(name: string, returnToManager = false): void {
  rememberUndo('group disband');
  for (const chapter of chapters) if (chapter.group === name) chapter.group = '';
  forgetGroup(name);
  applyFilter();
  showEntryIdentity(current);
  schedulePersist();
  toast(`Disbanded ${name}`);
  if (returnToManager) openGroupColours();
}

function deleteGroupDialog(name: string, returnToManager = false): void {
  const members = chapters.filter((chapter) => chapter.group === name);
  const wrap = mk('div', 'form-grid');
  wrap.appendChild(mk('p', 'dialog-text', members.length
    ? `Delete “${name}” and its ${members.length.toLocaleString()} ${members.length === 1 ? 'entry' : 'entries'}?`
    : `Delete the empty group “${name}”?`));
  const hint = mk('p', 'form-hint', 'Use Disband if you want to keep the entries.');
  const actions = mk('div', 'dialog-actions');
  const cancel = actionButton('Cancel');
  const remove = actionButton(members.length ? 'Delete group and entries' : 'Delete group', 'danger');
  cancel.addEventListener('click', returnToManager ? openGroupColours : closeModal);
  remove.addEventListener('click', () => {
    rememberUndo('group deletion');
    if (members.length) removeEntries(members, false);
    forgetGroup(name);
    applyFilter();
    showEntryIdentity(current);
    schedulePersist();
    toast(`Deleted ${name}`);
    if (returnToManager) openGroupColours(); else closeModal();
  });
  actions.append(cancel, remove);
  wrap.append(hint, actions);
  openModal('Delete group?', wrap);
}

function openGroupColours(): void {
  let names = knownGroups();
  collectionGroups = [...names];
  const wrap = mk('div', 'group-colours');

  interface GroupPointerDrag {
    pointerId: number;
    handle: HTMLElement;
    row: HTMLElement;
    name: string;
    startY: number;
    active: boolean;
    target: string;
    after: boolean;
  }
  let groupDrag: GroupPointerDrag | null = null;

  const clearGroupDrop = (): void => {
    for (const node of wrap.querySelectorAll('.group-drop-before, .group-drop-after, .dragging')) {
      node.classList.remove('group-drop-before', 'group-drop-after', 'dragging');
    }
  };

  const finishGroupDrag = (cancelled: boolean): void => {
    const drag = groupDrag;
    if (!drag) return;
    groupDrag = null;
    try { if (drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId); }
    catch {}
    clearGroupDrop();
    if (cancelled || !drag.active || !drag.target) return;
    const undo = captureUndo('group reorder');
    if (moveGroup(names, drag.name, drag.target, drag.after)) {
      commitUndo(undo);
      collectionGroups = [...names];
      applyFilter();
      schedulePersist();
      wrap.replaceChildren(...rows());
    }
  };

  function rows(): HTMLElement[] {
    const out: HTMLElement[] = [mk('p', '', 'Drag groups into the order you want. The stripe beside each entry uses its colour.')];
    for (const name of names) {
      const row = mk('div', 'group-row');
      row.dataset.groupName = name;
      const handle = mk('span', 'group-drag-handle', '⠿');
      handle.title = `Drag ${name}`;
      handle.setAttribute('role', 'button');
      handle.setAttribute('aria-label', `Drag ${name}`);
      handle.tabIndex = 0;
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        groupDrag = {
          pointerId: event.pointerId, handle, row, name,
          startY: event.clientY, active: false, target: '', after: false,
        };
        handle.setPointerCapture(event.pointerId);
      });
      handle.addEventListener('pointermove', (event) => {
        const drag = groupDrag;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (!drag.active && Math.abs(event.clientY - drag.startY) < 5) return;
        event.preventDefault();
        drag.active = true;
        clearGroupDrop();
        drag.row.classList.add('dragging');
        drag.target = '';
        const underPointer = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
        const targetRow = underPointer?.closest<HTMLElement>('.group-row');
        const target = targetRow?.dataset.groupName ?? '';
        if (!targetRow || !target || target === drag.name || !wrap.contains(targetRow)) return;
        drag.target = target;
        drag.after = event.clientY >= targetRow.getBoundingClientRect().top + targetRow.offsetHeight / 2;
        targetRow.classList.add(drag.after ? 'group-drop-after' : 'group-drop-before');
      });
      handle.addEventListener('pointerup', (event) => {
        if (groupDrag?.pointerId === event.pointerId) finishGroupDrag(false);
      });
      handle.addEventListener('pointercancel', (event) => {
        if (groupDrag?.pointerId === event.pointerId) finishGroupDrag(true);
      });
      const picker = document.createElement('input');
      picker.type = 'color';
      picker.value = groupColours[name] ?? defaultGroupColour(name);
      picker.setAttribute('aria-label', `Colour for ${name}`);
      let colourUndo: UndoState | null = null;
      const captureColourUndo = () => { if (!colourUndo) colourUndo = captureUndo('group colour'); };
      picker.addEventListener('pointerdown', captureColourUndo);
      picker.addEventListener('keydown', captureColourUndo);
      picker.addEventListener('input', () => {
        captureColourUndo();
        groupColours[name] = picker.value;
        saveGroupColours();
        chapterList.refresh();
        renderGroupDock();
      });
      picker.addEventListener('change', () => { if (colourUndo) commitUndo(colourUndo); colourUndo = null; });
      const more = actionButton('•••', 'group-more');
      more.setAttribute('aria-label', `Actions for ${name}`);
      more.addEventListener('click', (event) => {
        event.stopPropagation();
        const rect = more.getBoundingClientRect();
        showMenuAt(rect.right, rect.bottom + 5, [
          menuItem('Rename…', () => renameGroupDialog(name, true), { icon: 'pencil' }),
          menuItem('Disband (keep entries)', () => disbandGroup(name, true), { icon: 'group' }),
          menuSep(),
          menuItem('Delete with entries…', () => deleteGroupDialog(name, true), { icon: 'trash', danger: true }),
        ], 'right');
      });
      row.append(handle, picker, mk('span', 'group-name', name), more);
      out.push(row);
    }
    const reset = actionButton('Use the default colours');
    reset.addEventListener('click', () => {
      rememberUndo('group colour reset');
      groupColours = {};
      saveGroupColours();
      chapterList.refresh();
      renderGroupDock();
      wrap.replaceChildren(...rows());
    });
    const foot = mk('div', 'group-reset');
    foot.appendChild(reset);
    out.push(foot);
    return out;
  }

  wrap.replaceChildren(...(names.length
    ? rows()
    : [mk('p', 'dialog-text', 'Give an entry a group and its colour appears here.')]));
  openModal('Manage groups', wrap);
}

function openShortcuts(): void {
  const wrap = mk('div', 'keys');
  const rows: [string, string[]][] = [
    ['Step back / forward', ['←', '→']],
    ['First / last move', ['↑ / Home', '↓ / End']],
    ['Flip the board', ['f']],
    ['Show or hide entries', ['c']],
    ['Previous / next entry (in list)', ['↑', '↓']],
    ['First / last entry (in list)', ['Home', 'End']],
    ['Pick several entries', ['Ctrl', 'click']],
    ['Pick every filtered entry', ['Ctrl', 'A']],
    ['Copy / cut / paste entries', ['Ctrl', 'C / X / V']],
    ['Undo the last edit', ['Ctrl', 'Z']],
    ['Next (in Train)', ['Space', 'N']],
    ['Look back along the line (in Train)', ['←', '→']],
    ['Hint (in Train)', ['h']],
    ['Show opening statistics (in Train)', ['s']],
    ['Show these shortcuts', ['?']],
    ['Rename the focused entry', ['F2']],
    ['Delete selected entries', ['Delete']],
  ];
  for (const [what, keys] of rows) {
    const row = mk('div');
    row.append(what);
    const kbds = mk('span');
    for (const k of keys) kbds.appendChild(mk('kbd', '', k));
    row.appendChild(kbds);
    wrap.appendChild(row);
  }
  openModal('Keyboard shortcuts', wrap);
}

function setEmpty(empty: boolean): void {
  el.welcome.hidden = !empty;
  el.moveScroll.hidden = empty;
}

let persistTimer = 0;
let workspaceSaveFailed = false;
function schedulePersist(): void {
  if (sharedReadOnly) return;
  if (!collectionSide) void learnSides();
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = 0;
    pendingWorkspaceSave = persistWorkspace();
  }, 250);
}
let pendingWorkspaceSave: Promise<void> = Promise.resolve();

async function persistWorkspace(reportFailure = false): Promise<void> {
  if (sharedReadOnly) return;
  document.dispatchEvent(new CustomEvent('prepcove:saving'));
  ensureUids();
  const saved: StoredChapter[] = [];
  for (const chapter of chapters) {
    if (chapter.sourceId && chapter.entry) {
      saved.push({
        uid: chapter.uid, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group, side: chapter.side,
        sourceId: chapter.sourceId, entryIndex: chapter.entry.index,
      });
    } else if (chapter.entry && chapter.source) {
      saved.push({
        uid: chapter.uid, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group, side: chapter.side,
        pgn: decoder.decode(chapter.source.subarray(chapter.entry.start, chapter.entry.end)),
      });
    } else {
      const t = treeOf(chapter);
      saved.push({ uid: chapter.uid, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group, side: chapter.side, pgn: writeGame(t, (n) => rawNoteFor(t, n)) });
    }
  }
  try {
    await storeWorkspace({
      id: collectionId, name: collectionName, groups: knownGroups(), chapters: saved,
      currentIndex: Math.max(0, current ? chapters.indexOf(current) : 0),
      createdAt: collectionCreatedAt, updatedAt: Date.now(), pinned: collectionPinned,
      coverColour: collectionCoverColour, side: collectionSide,
      ...(collectionTags.length ? { tags: collectionTags } : {}), ...(collectionOpenings.length ? { openings: collectionOpenings } : {}),
      attribution: collectionAttribution, online: collectionOnline,
    }, true);
    workspaceSaveFailed = false;
    document.dispatchEvent(new CustomEvent('prepcove:saved', {
      detail: { id: collectionId, name: collectionName, entries: chapters.length },
    }));
  } catch {
    workspaceSaveFailed = true;
    toast('Could not save this collection');
    document.dispatchEvent(new CustomEvent('prepcove:save-error'));
    if (reportFailure) throw new Error('The current collection could not be saved. Free space or export it as PGN before making a backup.');
  }
}

async function restoreWorkspace(id = collectionId): Promise<void> {
  try {
    const saved = await loadWorkspace(id);
    collectionAttribution = saved?.attribution;
    collectionOnline = saved?.online;
    if (saved?.name) collectionName = saved.name;
    collectionCreatedAt = saved?.createdAt ?? saved?.updatedAt ?? Date.now();
    collectionPinned = saved?.pinned ?? false;
    collectionCoverColour = saved?.coverColour ?? defaultCoverColour(id);
    collectionGroups = saved?.groups ? [...saved.groups] : [];
    collectionSide = saved?.side;
    collectionTags = [...saved?.tags ?? []];
    collectionOpenings = [...saved?.openings ?? []];
    if (!saved?.chapters.length) { applyFilter(); clearViewer(); return; }
    const sourceCache = new Map<string, { source: Uint8Array; games: ReturnType<typeof scanGames> }>();
    for (const stored of saved.chapters) {
      if (stored.sourceId && stored.entryIndex !== undefined) {
        let cached = sourceCache.get(stored.sourceId);
        if (!cached) {
          const buffer = await getSource(stored.sourceId);
          if (!buffer) continue;
          const source = new Uint8Array(buffer);
          cached = { source, games: scanGames(source) };
          sourceCache.set(stored.sourceId, cached);
        }
        const entry = cached.games[stored.entryIndex];
        if (entry) chapters.push({
          ...makeChapter(stored.title, stored.subtitle, undefined, stored.group ?? ''), ...(stored.uid ? { uid: stored.uid } : {}),
          entry, source: cached.source, sourceId: stored.sourceId, side: stored.side,
        });
      } else if (stored.pgn) {
        const source = new TextEncoder().encode(stored.pgn);
        const entry = scanGames(source)[0];
        if (!entry) continue;
        const parsed = chaptersFrom([entry], source)[0];
        chapters.push({ ...parsed, ...(stored.uid ? { uid: stored.uid } : {}), title: stored.title, subtitle: stored.subtitle, group: stored.group ?? '', side: stored.side });
      }
    }
    if (!chapters.length) { clearViewer(); return; }
    if (!collectionSide) await learnSides();
    setEmpty(false); applyFilter(); setChaptersOpen(chapters.length > 1 && !narrow());
    const resume = resumePosition(id);
    openChapter(chapters[Math.min(resume?.entry ?? saved.currentIndex, chapters.length - 1)]);
    if (resume && resume.entry < chapters.length) goToCollectionPosition(resume);
  } catch {
    clearViewer();
    toast('Could not restore this collection');
  }
}

async function initializeCollections(): Promise<void> {
  try {
    let workspaces = await listWorkspaces();
    if (!workspaces.length) {
      const now = Date.now();
      await storeWorkspace({ id: 'current', name: 'My collection', groups: [], chapters: [], currentIndex: 0, createdAt: now, updatedAt: now, pinned: false, coverColour: defaultCoverColour('current') });
      workspaces = await listWorkspaces();
    }
    const routed = location.pathname.match(/^\/workspace\/([^/]+)/)?.[1];
    const preferred = routed ? decodeURIComponent(routed) : localStorage.getItem(ACTIVE_COLLECTION);
    const chosen = workspaces.find((w) => w.id === preferred) ?? workspaces[0];
    collectionId = chosen.id;
    collectionCreatedAt = chosen.createdAt ?? chosen.updatedAt ?? Date.now();
    collectionPinned = chosen.pinned ?? false;
    collectionCoverColour = chosen.coverColour ?? defaultCoverColour(chosen.id);
    loadCollapsedGroups();
    collectionName = chosen.name || (chosen.id === 'current' ? 'My collection' : 'Untitled collection');
    localStorage.setItem(ACTIVE_COLLECTION, collectionId);
    await refreshCollectionPicker();
    await restoreWorkspace(collectionId);
    document.dispatchEvent(new CustomEvent('prepcove:collection-opened', { detail: { id: collectionId } }));
    if (routed) await markWorkspaceOpened(collectionId).catch(() => undefined);
    await refreshCollectionPicker();
    document.dispatchEvent(new CustomEvent('prepcove:ready', {
      detail: { id: collectionId, name: collectionName, entries: chapters.length },
    }));
  } catch {
    clearViewer();
    toast('Local storage is unavailable here');
  }
}

function showEntryIdentity(c: Chapter | null): void {
  el.groupTitle.textContent = c?.group ?? '';
  el.entryTitle.textContent = c?.title ?? '';
}

function openChapter(c: Chapter): void {
  trainer.yield();
  closeCommentComposer(false);
  current = c;
  tree = treeOf(c);
  annotationCache.clear();
  revealedPath.clear();
  const root = rootPosition(tree.startFen);
  nav = new Navigator(tree, root);
  renderMoveList(root);
  chapterList.refresh();
  showEntryIdentity(c);
  glanced = false;
  faceSide();
  el.moveScroll.scrollTop = 0;
  render();
  trainer.refresh();
  const bad = tree.parseErrors.length;
  if (bad) toast(`${bad} move${bad === 1 ? '' : 's'} could not be read`);
}

interface ExplorerMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
  averageRating?: number;
  averageOpponentRating?: number;
  performance?: number;
}

interface ExplorerGame {
  id: string;
  winner?: 'white' | 'black' | null;
  white: { name: string; rating: number };
  black: { name: string; rating: number };
  year?: number;
  month?: string;
}

interface ExplorerResponse {
  white: number;
  draws: number;
  black: number;
  opening?: { eco?: string; name?: string };
  moves: ExplorerMove[];
  topGames?: ExplorerGame[];
  recentGames?: ExplorerGame[];
}

type PositionPane = 'moves' | 'train';
type PositionTool = 'engine' | 'explorer';
let activePane: PositionPane = 'moves';
let explorerTimer = 0;
let explorerRequest: AbortController | null = null;
const explorerCache = new Map<string, ExplorerResponse>();
const ENGINE_SETTINGS_KEY = 'pgnreader-engine-settings';
let engineEnabled = true;
let engineLineCount = 3;
let engineDepth = 16;
let engineFen = '';
let engineTimer = 0;
let pendingEngineUpdate: EngineUpdate | null = null;
let enginePaint = 0;

try {
  const saved = JSON.parse(localStorage.getItem(ENGINE_SETTINGS_KEY) ?? '{}') as Record<string, unknown>;
  engineEnabled = saved.enabled !== false;
  if (typeof saved.lines === 'number') engineLineCount = Math.max(1, Math.min(5, saved.lines));
  if (typeof saved.depth === 'number') engineDepth = [12, 16, 20].includes(saved.depth) ? saved.depth : 16;
} catch {}

el.engineLines.value = String(engineLineCount);
el.engineDepth.value = String(engineDepth);

function saveEngineSettings(): void {
  try {
    localStorage.setItem(ENGINE_SETTINGS_KEY, JSON.stringify({ enabled: engineEnabled, lines: engineLineCount, depth: engineDepth }));
  } catch {}
}

function scoreText(score: EngineScore): string {
  if (score.kind === 'mate') return `${score.value < 0 ? '−' : ''}M${Math.abs(score.value)}`;
  const pawns = score.value / 100;
  if (Math.abs(pawns) < 0.005) return '0.00';
  return `${pawns > 0 ? '+' : '−'}${Math.abs(pawns).toFixed(2)}`;
}

function scoreDescription(score: EngineScore): string {
  if (score.kind === 'mate') return score.value > 0
    ? `White can force mate in ${Math.abs(score.value)}`
    : `Black can force mate in ${Math.abs(score.value)}`;
  if (Math.abs(score.value) < 12) return 'The position is approximately equal';
  const side = score.value > 0 ? 'White' : 'Black';
  return `${side} is better by ${Math.abs(score.value / 100).toFixed(2)} pawns`;
}

function updateEvalBar(line?: EngineLine, state: EngineUpdate['state'] = 'ready'): void {
  el.evalBar.classList.remove('advantage-white', 'advantage-black', 'waiting');
  if (!engineEnabled) {
    el.evalWhite.style.height = '50%';
    el.evalValue.textContent = '';
    el.evalBar.title = 'Engine off';
    el.evalBar.setAttribute('aria-label', 'Engine off');
    return;
  }
  if (!line) {
    el.evalWhite.style.height = '50%';
    el.evalValue.textContent = state === 'error' ? '!' : '…';
    el.evalBar.classList.add('waiting');
    el.evalBar.title = state === 'loading' ? 'Loading local engine' : 'Analysing position';
    el.evalBar.setAttribute('aria-label', el.evalBar.title);
    return;
  }
  const equivalentCp = line.score.kind === 'mate'
    ? (line.score.value > 0 ? 100000 : -100000)
    : line.score.value;
  const white = Math.max(2, Math.min(98, 100 / (1 + Math.exp(-equivalentCp / 360))));
  const text = scoreText(line.score);
  const description = `${scoreDescription(line.score)} · depth ${line.depth}`;
  el.evalWhite.style.height = `${white}%`;
  el.evalValue.textContent = text;
  el.evalBar.classList.add(equivalentCp >= 0 ? 'advantage-white' : 'advantage-black');
  el.evalBar.title = text;
  el.evalBar.setAttribute('aria-label', `Engine evaluation: ${description}`);
  el.evalBar.setAttribute('aria-valuenow', String(Math.max(-100, Math.min(100, equivalentCp / 10))));
}

function playEnginePrefix(pv: string[], through: number, baseFen: string): void {
  if (!nav || !tree || sharedReadOnly) return;
  if (makeFen(nav.position.toSetup()) !== baseFen) {
    toast('The position changed — choose a refreshed engine line');
    return;
  }
  const undo = captureUndo('engine continuation', true);
  let added = false;
  for (let index = 0; index <= through; index++) {
    const from = parseSquare(pv[index].slice(0, 2) as Key);
    const to = parseSquare(pv[index].slice(2, 4) as Key);
    if (from === undefined || to === undefined) break;
    const promotion = ({ n: 'knight', b: 'bishop', r: 'rook', q: 'queen' } as const)[pv[index][4] as 'n' | 'b' | 'r' | 'q'];
    added = playMove(from, to, promotion, { recordUndo: false, finalize: false }) || added;
  }
  if (added) commitUndo(undo);
  revealedPath = new Set(nav.path);
  renderMoveList(nav.root);
  render();
  schedulePersist();
  setPositionPane('moves');
}

function pvElement(line: EngineLine, baseFen: string): HTMLElement {
  const parsed = parseFen(baseFen).unwrap();
  const position = Chess.fromSetup(parsed).unwrap();
  const out = mk('span', 'engine-pv');
  for (let index = 0; index < line.pv.length && index < 12; index++) {
    const move = parseUci(line.pv[index]);
    if (!move || !position.isLegal(move)) break;
    const prefix = position.turn === 'white' ? `${position.fullmoves}. ` : index === 0 ? `${position.fullmoves}… ` : '';
    const san = makeSanAndPlay(position, move);
    const button = rowButton('engine-move');
    button.textContent = `${prefix}${san}`;
    button.title = `Add line through ${san}`;
    button.dataset.fen = makeFen(position.toSetup());
    button.dataset.uci = line.pv[index];
    button.addEventListener('click', () => playEnginePrefix(line.pv, index, baseFen));
    out.appendChild(button);
  }
  return out;
}

const peek = mk('div', 'pv-peek');
peek.hidden = true;
peek.setAttribute('aria-hidden', 'true');
document.body.append(peek);
let peekBoard: Api | null = null;
let pointer = { x: -1, y: -1 };
function showPeek(button: HTMLElement): void {
  const fen = button.dataset.fen, uci = button.dataset.uci;
  if (!fen || !uci) return hidePeek();
  const config = {
    fen, orientation: board.state.orientation, lastMove: [uci.slice(0, 2), uci.slice(2, 4)] as Key[],
    viewOnly: true, coordinates: false, animation: { enabled: false },
  };
  peek.hidden = false;
  if (peekBoard) peekBoard.set(config);
  else peekBoard = Chessground(peek, config);
  const r = button.getBoundingClientRect(), size = peek.offsetWidth;
  const left = r.left - size - 14 > 8 ? r.left - size - 14 : Math.min(r.right + 14, innerWidth - size - 8);
  peek.style.left = `${left}px`;
  peek.style.top = `${Math.max(8, Math.min(r.top + r.height / 2 - size / 2, innerHeight - size - 8))}px`;
}
function hidePeek(): void { peek.hidden = true; }
function peekAgain(): void {
  if (peek.hidden) return;
  const under = document.elementFromPoint(pointer.x, pointer.y)?.closest<HTMLElement>('.engine-move');
  if (under && el.engineLinesList.contains(under)) showPeek(under); else hidePeek();
}
if (matchMedia('(hover: hover)').matches) {
  el.engineLinesList.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse') return;
    pointer = { x: event.clientX, y: event.clientY };
    const move = (event.target as HTMLElement).closest<HTMLElement>('.engine-move');
    if (move) showPeek(move); else hidePeek();
  });
  el.engineLinesList.addEventListener('pointermove', (event) => { pointer = { x: event.clientX, y: event.clientY }; });
  el.engineLinesList.addEventListener('pointerleave', hidePeek);
  el.engineLinesList.addEventListener('click', hidePeek);
  el.engineLinesList.addEventListener('scroll', hidePeek, { passive: true });
}

function paintEngine(update: EngineUpdate): void {
  const first = update.lines[0];
  updateEvalBar(first, update.state);
  el.engineStatus.textContent = !engineEnabled ? 'Off' : update.state === 'loading' ? 'Loading locally…'
    : update.state === 'analysing' ? (first ? `Depth ${first.depth}` : 'Analysing…')
      : update.state === 'error' ? (update.message ?? 'Engine unavailable')
        : first ? `Depth ${first.depth}` : 'Ready';

  const frag = document.createDocumentFragment();
  if (!engineEnabled) {
  } else if (!update.lines.length) {
    frag.appendChild(mk('p', 'engine-empty', update.message ?? (update.state === 'loading' ? 'Loading Stockfish…' : 'Analysing…')));
  } else {
    const baseFen = engineFen;
    for (const line of update.lines) {
      const row = mk('div', 'engine-line');
      const score = mk('strong', 'engine-score', scoreText(line.score));
      score.title = scoreDescription(line.score);
      row.append(score, pvElement(line, baseFen));
      frag.appendChild(row);
    }
  }
  el.engineLinesList.replaceChildren(frag);
  peekAgain();
}

function queueEnginePaint(update: EngineUpdate): void {
  pendingEngineUpdate = update;
  if (enginePaint) return;
  enginePaint = requestAnimationFrame(() => {
    enginePaint = 0;
    if (pendingEngineUpdate) paintEngine(pendingEngineUpdate);
  });
}

const localEngine = new LocalEngine(queueEnginePaint);

function scheduleEngine(immediate = false): void {
  window.clearTimeout(engineTimer);
  if (!engineEnabled || !nav) return;
  engineTimer = window.setTimeout(() => {
    if (!nav || !engineEnabled) return;
    engineFen = makeFen(nav.position.toSetup());
    localEngine.analyse(engineFen, engineLineCount, engineDepth);
  }, immediate ? 0 : 140);
}

const FOLD_KEY = 'prepcove-folded-tools';
const toolFolded: Record<PositionTool, boolean> = { engine: false, explorer: false };
try { Object.assign(toolFolded, JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}')); } catch { }

function paintFolds(): void {
  for (const tool of ['engine', 'explorer'] as const) {
    (tool === 'engine' ? el.engineView : el.explorerView).hidden = toolFolded[tool];
    const button = document.querySelector<HTMLButtonElement>(`.tool-bar [data-fold="${tool}"]`)!;
    button.setAttribute('aria-pressed', String(!toolFolded[tool]));
    button.title = `${toolFolded[tool] ? 'Show' : 'Hide'} ${tool === 'engine' ? 'engine lines' : 'the opening explorer'}`;
  }
}

function foldTool(tool: PositionTool, value: boolean): void {
  if (toolFolded[tool] === value) return;
  toolFolded[tool] = value;
  try { localStorage.setItem(FOLD_KEY, JSON.stringify(toolFolded)); } catch { }
  paintFolds();
  if (!value && tool === 'explorer') scheduleExplorer(true);
  if (!value) requestAnimationFrame(() => { const on = el.moves.querySelector<HTMLElement>('.on'); if (on) keepVisible(on); });
}

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-fold]')) {
  button.addEventListener('click', () => { const tool = button.dataset.fold as PositionTool; foldTool(tool, !toolFolded[tool]); });
}
paintFolds();

const EXPLORER_HEIGHT_KEY = 'prepcove-explorer-height';
const explorerGrip = el.explorerView.querySelector<HTMLElement>('.explorer-grip')!;
function explorerRoom(): number {
  const engine = el.engineView.hidden ? 0 : el.engineView.offsetHeight;
  const bar = el.movesView.querySelector<HTMLElement>('.tool-bar')?.offsetHeight ?? 0;
  return Math.max(120, el.movesView.clientHeight - engine - bar - 130);
}
function sizeExplorer(height: number | null, keep = false): void {
  if (height === null) { el.explorerView.style.removeProperty('flex'); el.explorerView.style.removeProperty('min-height'); }
  else {
    const fitted = Math.round(Math.min(Math.max(height, 72), explorerRoom()));
    el.explorerView.style.flex = `0 0 ${fitted}px`;
    el.explorerView.style.minHeight = '0';
  }
  if (!keep) return;
  try {
    if (height === null) localStorage.removeItem(EXPLORER_HEIGHT_KEY);
    else localStorage.setItem(EXPLORER_HEIGHT_KEY, String(el.explorerView.offsetHeight));
  } catch { }
}
{
  const kept = Number(localStorage.getItem(EXPLORER_HEIGHT_KEY));
  if (kept > 0) requestAnimationFrame(() => sizeExplorer(kept));
  let start = 0, from = 0;
  explorerGrip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    start = event.clientY; from = el.explorerView.offsetHeight;
    explorerGrip.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing-explorer');
  });
  explorerGrip.addEventListener('pointermove', (event) => {
    if (!explorerGrip.hasPointerCapture(event.pointerId)) return;
    sizeExplorer(from - (event.clientY - start));
  });
  const end = (event: PointerEvent) => {
    if (!explorerGrip.hasPointerCapture(event.pointerId)) return;
    explorerGrip.releasePointerCapture(event.pointerId);
    document.body.classList.remove('resizing-explorer');
    sizeExplorer(el.explorerView.offsetHeight, true);
    const on = el.moves.querySelector<HTMLElement>('.on'); if (on) keepVisible(on);
  };
  explorerGrip.addEventListener('pointerup', end);
  explorerGrip.addEventListener('pointercancel', end);
  explorerGrip.addEventListener('dblclick', () => sizeExplorer(null, true));
  explorerGrip.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowUp' ? 24 : event.key === 'ArrowDown' ? -24 : 0;
    if (!step) return;
    event.preventDefault();
    sizeExplorer(el.explorerView.offsetHeight + step, true);
  });
}

function ratingTipText(move: ExplorerMove): string {
  if (move.averageOpponentRating) {
    return `Average opponent rating ${move.averageOpponentRating.toLocaleString()}${move.performance ? ` · Performance ${move.performance.toLocaleString()}` : ''}`;
  }
  return move.averageRating ? `Average rating ${move.averageRating.toLocaleString()}` : '';
}
const ratingTip = document.createElement('div');
ratingTip.className = 'explorer-tip';
ratingTip.hidden = true;
document.body.append(ratingTip);
document.addEventListener('pointerover', (event) => {
  const row = (event.target as HTMLElement).closest?.<HTMLElement>('.explorer-row[data-rating-tip]');
  if (!row) { ratingTip.hidden = true; return; }
  ratingTip.textContent = row.dataset.ratingTip!;
  ratingTip.hidden = false;
  const target = event.target as HTMLElement;
  const anchor = (target.closest('.result-bar') ?? row.querySelector('.explorer-share') ?? row).getBoundingClientRect();
  ratingTip.style.left = `${Math.round(anchor.left + anchor.width / 2)}px`;
  ratingTip.style.top = `${Math.round(row.getBoundingClientRect().top - 6)}px`;
});
document.addEventListener('scroll', () => { ratingTip.hidden = true; }, { capture: true, passive: true });

function showTool(tool: PositionTool): void {
  setPositionPane('moves');
  foldTool(tool, false);
}

$('engine-config').addEventListener('click', () => {
  const settings = $('engine-settings');
  settings.hidden = !settings.hidden;
  $('engine-config').setAttribute('aria-expanded', String(!settings.hidden));
});

function setPositionPane(pane: PositionPane | PositionTool): void {
  if (pane === 'engine' || pane === 'explorer') { showTool(pane); return; }
  activePane = pane;
  el.movesView.hidden = pane !== 'moves';
  el.movesTab.setAttribute('aria-selected', String(pane === 'moves'));
  el.trainView.hidden = pane !== 'train';
  el.trainTab.setAttribute('aria-selected', String(pane === 'train'));
  if (pane === 'train') trainer.open(); else trainer.close();
  if (pane === 'moves') scheduleExplorer();
}

el.movesTab.addEventListener('click', () => setPositionPane('moves'));
el.trainTab.addEventListener('click', () => setPositionPane('train'));
document.addEventListener('prepcove:set-pane', (event) => {
  const pane = (event as CustomEvent<{ pane?: PositionPane | PositionTool }>).detail?.pane;
  if (pane) setPositionPane(pane);
});
el.evalBar.addEventListener('click', () => showTool('engine'));
el.evalBar.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showTool('engine'); }
});
el.engineToggle.addEventListener('click', () => {
  engineEnabled = !engineEnabled;
  el.engineToggle.setAttribute('aria-checked', String(engineEnabled));
  saveEngineSettings();
  if (engineEnabled) scheduleEngine(true);
  else { localEngine.stop(); paintEngine({ state: 'ready', lines: [] }); }
});
el.engineLines.addEventListener('change', () => {
  engineLineCount = Number(el.engineLines.value);
  saveEngineSettings();
  scheduleEngine(true);
});
el.engineDepth.addEventListener('change', () => {
  engineDepth = Number(el.engineDepth.value);
  saveEngineSettings();
  scheduleEngine(true);
});
el.engineToggle.setAttribute('aria-checked', String(engineEnabled));

function scheduleExplorer(immediate = false): void {
  if (activePane !== 'moves' || toolFolded.explorer || !nav) return;
  window.clearTimeout(explorerTimer);
  explorerTimer = window.setTimeout(() => void loadExplorer(), immediate ? 0 : 180);
}

function explorerMoveIsLocal(uci: string): boolean {
  if (!tree || !nav) return false;
  const from = parseSquare(uci.slice(0, 2) as Key);
  const to = parseSquare(uci.slice(2, 4) as Key);
  if (from === undefined || to === undefined) return false;
  return tree.childrenOf(nav.node).some((n) => moveFrom(tree!.move[n]) === from && moveTo(tree!.move[n]) === to);
}

const EXPLORER_SETTINGS_KEY = 'prepcove-explorer';
const EXPLORER_SPEEDS = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
const EXPLORER_RATINGS = [400, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500];
const explorerSettings = {
  source: 'lichess' as 'lichess' | 'masters',
  speeds: EXPLORER_SPEEDS.slice(1), ratings: EXPLORER_RATINGS.slice(1),
};
try {
  const kept = JSON.parse(localStorage.getItem(EXPLORER_SETTINGS_KEY) ?? '{}') as Partial<typeof explorerSettings>;
  if (kept.source === 'masters') explorerSettings.source = 'masters';
  const speeds = EXPLORER_SPEEDS.filter((speed) => kept.speeds?.includes(speed));
  const ratings = EXPLORER_RATINGS.filter((rating) => kept.ratings?.includes(rating));
  if (speeds.length) explorerSettings.speeds = speeds;
  if (ratings.length) explorerSettings.ratings = ratings;
} catch {}

function showExplorerSettings(): void {
  try { localStorage.setItem(EXPLORER_SETTINGS_KEY, JSON.stringify(explorerSettings)); } catch {}
  for (const button of el.explorerTabs.querySelectorAll<HTMLButtonElement>('[data-source]')) {
    button.setAttribute('aria-pressed', String(button.dataset.source === explorerSettings.source));
  }
  const masters = explorerSettings.source === 'masters';
  const config = $('explorer-config');
  config.hidden = masters;
  if (masters) { el.explorerFilters.hidden = true; config.setAttribute('aria-expanded', 'false'); }
}
el.explorerTabs.addEventListener('click', (event) => {
  const source = (event.target as HTMLElement).closest<HTMLElement>('[data-source]')?.dataset.source;
  if (!source) return;
  explorerSettings.source = source as 'lichess' | 'masters';
  showExplorerSettings();
  foldTool('explorer', false);
  scheduleExplorer(true);
});
$('explorer-config').addEventListener('click', () => {
  const open = el.explorerFilters.hidden;
  el.explorerFilters.hidden = !open;
  $('explorer-config').setAttribute('aria-expanded', String(open));
});
function filterChips<T extends string | number>(label: string, all: readonly T[], chosen: 'speeds' | 'ratings', name: (value: T) => string): HTMLElement {
  const group = mk('div', 'explorer-chips');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  group.appendChild(mk('span', '', label));
  const list = explorerSettings[chosen] as T[];
  for (const value of all) {
    const chip = mk('button', 'explorer-chip', name(value)) as HTMLButtonElement;
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(list.includes(value)));
    chip.addEventListener('click', () => {
      const at = list.indexOf(value);
      if (at >= 0 && list.length === 1) return;
      if (at >= 0) list.splice(at, 1); else list.push(value);
      chip.setAttribute('aria-pressed', String(at < 0));
      showExplorerSettings();
      window.clearTimeout(explorerTimer);
      explorerTimer = window.setTimeout(() => void loadExplorer(), 500);
    });
    group.appendChild(chip);
  }
  return group;
}
el.explorerFilters.append(
  filterChips('Speeds', EXPLORER_SPEEDS, 'speeds', (speed) => speed === 'ultraBullet' ? 'UltraBullet' : speed[0].toUpperCase() + speed.slice(1)),
  filterChips('Average rating', EXPLORER_RATINGS, 'ratings', (rating) => rating === 400 ? 'Under 1000' : rating === 2500 ? '2500+' : String(rating)),
);
showExplorerSettings();

const shortCount = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const countText = (count: number): string => count < 1000 ? String(count) : shortCount.format(count >= 1e7 ? Math.round(count / 1e6) * 1e6 : count >= 1e4 && count < 1e6 ? Math.round(count / 1e3) * 1e3 : count);

function resultBar(result: { white: number; draws: number; black: number }): HTMLElement {
  const total = result.white + result.draws + result.black;
  const bar = mk('div', 'result-bar');
  const share = (count: number) => total ? count / total * 100 : 0;
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', `White wins ${Math.round(share(result.white))}%, draws ${Math.round(share(result.draws))}%, Black wins ${Math.round(share(result.black))}%`);
  bar.title = bar.getAttribute('aria-label')!;
  for (const [cls, count] of [['white', result.white], ['draws', result.draws], ['black', result.black]] as const) {
    const percent = share(count);
    if (!percent) continue;
    const part = mk('span', cls, percent >= 20 ? `${Math.round(percent)}%` : percent >= 12 ? String(Math.round(percent)) : '');
    part.style.flexGrow = String(percent);
    bar.appendChild(part);
  }
  return bar;
}

function explorerGames(title: string, games: ExplorerGame[]): HTMLElement {
  const section = mk('section', 'explorer-games');
  section.appendChild(mk('h3', '', title));
  for (const game of games) {
    const link = document.createElement('a');
    link.className = 'explorer-game';
    link.href = explorerSettings.source === 'masters' ? `https://lichess.org/import/master/${encodeURIComponent(game.id)}/white` : `https://lichess.org/${encodeURIComponent(game.id)}`;
    link.target = '_blank';
    link.rel = 'noopener';
    const pair = (cls: string, one: string, two: string) => {
      const both = mk('span', cls);
      both.append(mk('span', '', one), mk('span', '', two));
      return both;
    };
    const result = game.winner === 'white' ? '1-0' : game.winner === 'black' ? '0-1' : '½-½';
    link.append(
      pair('ratings', String(game.white.rating || ''), String(game.black.rating || '')),
      pair('players', game.white.name, game.black.name),
      mk('span', `result ${game.winner ?? 'draws'}`, result),
      mk('span', 'date', game.month ?? String(game.year ?? '')),
    );
    section.appendChild(link);
  }
  return section;
}

function renderExplorer(data: ExplorerResponse): void {
  const total = data.white + data.draws + data.black;
  el.openingName.textContent = data.opening?.name
    ? `${data.opening.eco ? `${data.opening.eco} ` : ''}${data.opening.name}`
    : '';
  el.openingName.title = el.openingName.textContent ?? '';
  if (!total) {
    el.explorerResults.replaceChildren(mk('p', 'explorer-empty', 'No games here.'));
    return;
  }
  const frag = explorerTable(data, nav!.position.turn === 'white', (move) => explorerMoveIsLocal(move.uci), (move) => {
    const from = parseSquare(move.uci.slice(0, 2) as Key);
    const to = parseSquare(move.uci.slice(2, 4) as Key);
    if (from === undefined || to === undefined) return;
    const promotion = ({ n: 'knight', b: 'bishop', r: 'rook', q: 'queen' } as const)[move.uci[4] as 'n' | 'b' | 'r' | 'q'];
    playMove(from, to, promotion);
  });
  if (data.topGames?.length) frag.appendChild(explorerGames('Top games', data.topGames));
  if (data.recentGames?.length) frag.appendChild(explorerGames('Recent games', data.recentGames));
  el.explorerResults.replaceChildren(frag);
}

function explorerTable(data: ExplorerResponse, white: boolean, marked: (move: ExplorerMove) => boolean, pick?: (move: ExplorerMove) => void): DocumentFragment {
  const total = data.white + data.draws + data.black;
  const frag = document.createDocumentFragment();
  const head = mk('div', 'explorer-row explorer-columns');
  head.append(mk('span', '', 'Move'), mk('span', 'explorer-count', 'Games'), mk('span', '', 'White / Draw / Black'));
  frag.appendChild(head);
  for (const move of data.moves) {
    const games = move.white + move.draws + move.black;
    const row = pick ? rowButton('explorer-row explorer-move') : mk('div', 'explorer-row explorer-line');
    const name = mk('span', 'explorer-san');
    name.appendChild(sanNode(move.san, white));
    if (marked(move)) { row.classList.add('in-entry'); row.title = 'In this entry'; }
    const share = mk('span', 'explorer-share', `${Math.round(games / total * 100)}%`);
    const tip = ratingTipText(move);
    const bar = resultBar(move);
    if (tip) { row.dataset.ratingTip = tip; bar.removeAttribute('title'); }
    row.append(name, share, mk('span', 'explorer-number', countText(games)), bar);
    if (pick) row.addEventListener('click', () => pick(move));
    frag.appendChild(row);
  }
  const sum = mk('div', 'explorer-row explorer-sum');
  const sigma = mk('span', 'explorer-san', 'Σ');
  sigma.title = 'All games from this position';
  sum.append(sigma, mk('span', 'explorer-share', '100%'), mk('span', 'explorer-number', countText(total)), resultBar(data));
  frag.appendChild(sum);
  return frag;
}

function offerLichess(message = 'Lichess asks for an account to use its opening statistics.'): void {
  explorerRequest?.abort();
  el.explorerTabs.hidden = true;
  el.explorerFilters.hidden = true;
  el.openingName.textContent = '';
  const text = mk('p', 'explorer-error', message);
  const button = actionButton('Connect Lichess', 'btn primary');
  button.addEventListener('click', () => {
    button.disabled = true;
    void connectForExplorer('explorer').catch((error: Error) => { text.textContent = error.message; button.disabled = false; });
  });
  const offer = mk('div', 'explorer-connect');
  offer.append(text, button, mk('small', '', 'PrepCove asks for no permissions on your Lichess account.'));
  el.explorerResults.replaceChildren(offer);
}
const EXPLORER_RETURN = 'prepcove-explorer-return';
async function connectForExplorer(pane: 'explorer' | 'train'): Promise<void> {
  await flushLocalWorkspace();
  sessionStorage.setItem(EXPLORER_RETURN, pane);
  await connectLichess();
}
document.addEventListener('prepcove:lichess-changed', () => scheduleExplorer(true));

function explorerUrl(fen: string): URL {
  const url = new URL(`https://explorer.lichess.org/${explorerSettings.source}`);
  url.searchParams.set('variant', 'standard');
  url.searchParams.set('fen', fen);
  if (explorerSettings.source === 'lichess') {
    url.searchParams.set('speeds', explorerSettings.speeds.join(','));
    url.searchParams.set('ratings', explorerSettings.ratings.join(','));
  }
  return url;
}

function databasePicker(changed: () => void): HTMLElement {
  const group = mk('div', 'database-picker');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Database');
  for (const [source, name] of [['masters', 'Masters'], ['lichess', 'Lichess']] as const) {
    const button = mk('button', '', name) as HTMLButtonElement;
    button.type = 'button';
    button.dataset.source = source;
    button.addEventListener('click', () => {
      explorerSettings.source = source;
      showExplorerSettings();
      paint();
      changed();
    });
    group.append(button);
  }
  const paint = () => group.querySelectorAll('button').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.source === explorerSettings.source)));
  paint();
  return group;
}

let trainStatsResume = 0;
async function showTrainStats(): Promise<void> {
  const wanted = trainStatsFor;
  if (!wanted) return;
  trainStatsRequest?.abort();
  const request = trainStatsRequest = new AbortController();
  const plain = (san: string) => san.replace(/[+#]/g, '');
  const marked = new Set(wanted.marked.map(plain));
  const paint = (title: string, content: Node) => {
    const head = mk('header');
    const name = mk('h3', '', title);
    name.title = title;
    const held = trainStats.querySelector('.database-picker')?.contains(document.activeElement);
    head.append(name, databasePicker(() => void showTrainStats()));
    const rows = mk('div', 'train-stats-rows');
    rows.append(content);
    trainStats.replaceChildren(head, rows);
    if (held) head.querySelector<HTMLElement>('[aria-pressed="true"]')!.focus();
    trainStats.classList.remove('waiting');
  };
  const say = (text: string) => paint('Opening statistics', mk('p', 'explorer-empty', text));
  const show = (data: ExplorerResponse) => {
    if (!data.white && !data.draws && !data.black) { say('No games here.'); return; }
    paint(data.opening?.name ?? 'Opening statistics', explorerTable(data, wanted.white, (move) => marked.has(plain(move.san))));
  };
  const url = explorerUrl(wanted.fen);
  const cached = explorerCache.get(url.toString());
  if (cached) { show(cached); return; }
  const token = lichessToken();
  if (!token) { say('End the session and connect Lichess to see these.'); return; }
  if (Date.now() < trainStatsResume) { say('Lichess is busy. These come back in a minute.'); return; }
  if (!trainStats.childElementCount) say('Loading…');
  trainStats.classList.add('waiting');
  await new Promise((resolve) => setTimeout(resolve, 200));
  if (request.signal.aborted) return;
  try {
    const response = await fetch(url, { signal: request.signal, headers: { Authorization: `Bearer ${token}` } });
    if (response.status === 401) { forgetLichess(); say('Your Lichess connection has ended. End the session to connect again.'); return; }
    if (response.status === 429) { trainStatsResume = Date.now() + 60_000; say('Lichess is busy. These come back in a minute.'); return; }
    if (!response.ok) throw new Error();
    const data = await response.json() as ExplorerResponse;
    explorerCache.set(url.toString(), data);
    if (!request.signal.aborted) show(data);
  } catch { if (!request.signal.aborted) say('Statistics are not available right now.'); }
}

async function loadExplorer(): Promise<void> {
  if (!nav || activePane !== 'moves' || toolFolded.explorer) return;
  const token = lichessToken();
  if (!token) { offerLichess(); return; }
  el.explorerTabs.hidden = false;
  const url = explorerUrl(makeFen(nav.position.toSetup()));
  const key = url.toString();
  const cached = explorerCache.get(key);
  if (cached) { renderExplorer(cached); return; }
  explorerRequest?.abort();
  explorerRequest = new AbortController();
  el.openingName.textContent = 'Loading…';
  el.explorerResults.replaceChildren();
  try {
    const response = await fetch(url, {
      signal: explorerRequest.signal,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (response.status === 401) {
      forgetLichess();
      offerLichess('Your Lichess connection has ended. Connect again to see opening statistics.');
      return;
    }
    if (!response.ok) throw new Error(response.status === 429 ? 'Rate limited — try again shortly.' : `Request failed (${response.status}).`);
    const data = await response.json() as ExplorerResponse;
    explorerCache.set(key, data);
    renderExplorer(data);
  } catch (error) {
    if ((error as DOMException).name === 'AbortError') return;
    el.openingName.textContent = 'Explorer unavailable';
    el.explorerResults.replaceChildren(mk('p', 'explorer-error', error instanceof Error ? error.message : 'Could not reach Lichess.'));
  }
}

const repertoireOf = (side: Side, only?: Chapter): Book<Chapter> =>
  buildBook((only ? [only] : chapters.filter((chapter) => sideOf(chapter) === side)).map((chapter) => ({ tree: treeOf(chapter), ref: chapter })));

function positionAt(t: GameTree, node: number): Chess {
  let position = rootPosition(t.startFen);
  const path = t.pathTo(node);
  for (let i = 1; i < path.length; i++) position = applyNode(t, path[i], position);
  return position;
}

function lineTo(t: GameTree, node: number, most = 8): string {
  const path = t.pathTo(node);
  let position = rootPosition(t.startFen);
  const words: string[] = [];
  for (let i = 1; i < path.length; i++) {
    const at = path[i];
    const label = moveLabel(t.ply[at], i === 1 || i === path.length - most);
    words.push(`${label ? label + ' ' : ''}${sanOf(t, at, position)}`.replace('… ', '…'));
    position = applyNode(t, at, position);
  }
  const shown = words.slice(-most).join(' ');
  return words.length > most ? `… ${shown}` : shown || 'The starting position';
}

const plyLabel = (ply: number, san: string): string => `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'} ${san}`;

function openSpot(spot: Spot<Chapter>): void {
  closeModal();
  if (!chapters.includes(spot.ref)) return;
  openChapter(spot.ref);
  nav?.goTo(spot.node);
  showTool('explorer');
  render();
}

interface PlayedGame { sans: string[]; side: Side; url: string; opponent: string; when: number }
type GameSite = 'lichess' | 'chesscom';
const GAME_CHECK_KEY = 'prepcove-game-check';

async function recentGames(site: GameSite, name: string, count: number): Promise<PlayedGame[]> {
  const me = name.toLowerCase();
  if (site === 'lichess') {
    const url = new URL(`https://lichess.org/api/games/user/${encodeURIComponent(name)}`);
    for (const [key, value] of Object.entries({ max: String(count), moves: 'true', opening: 'false', clocks: 'false', evals: 'false' })) url.searchParams.set(key, value);
    const response = await fetch(url, { headers: { Accept: 'application/x-ndjson' } });
    if (response.status === 404) throw new Error(`Lichess has no player called ${name}.`);
    if (response.status === 429) throw new Error('Lichess asked us to slow down. Try again in a minute.');
    if (!response.ok) throw new Error(`Lichess didn’t answer (${response.status}).`);
    const games: PlayedGame[] = [];
    for (const line of (await response.text()).split('\n')) {
      if (!line.trim()) continue;
      const game = JSON.parse(line) as { id: string; variant: string; initialFen?: string; moves?: string; createdAt: number;
        players: Record<'white' | 'black', { user?: { name: string }; aiLevel?: number }> };
      if (game.variant !== 'standard' || game.initialFen || !game.moves) continue;
      const side: Side = game.players.white.user?.name.toLowerCase() === me ? 'white' : 'black';
      const other = game.players[side === 'white' ? 'black' : 'white'];
      games.push({ sans: game.moves.split(' '), side, url: `https://lichess.org/${game.id}${side === 'black' ? '/black' : ''}`, when: game.createdAt,
        opponent: other.user?.name ?? (other.aiLevel ? `Stockfish level ${other.aiLevel}` : 'Anonymous') });
    }
    return games;
  }
  const archives = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(me)}/games/archives`);
  if (archives.status === 404) throw new Error(`Chess.com has no player called ${name}.`);
  if (!archives.ok) throw new Error(`Chess.com didn’t answer (${archives.status}).`);
  const months = ((await archives.json()) as { archives: string[] }).archives.slice(-3).reverse();
  const games: PlayedGame[] = [];
  for (const month of months) {
    const response = await fetch(month);
    if (!response.ok) break;
    const list = ((await response.json()) as { games: { url: string; pgn?: string; rules: string; initial_setup?: string; end_time: number;
      white: { username: string }; black: { username: string } }[] }).games;
    for (const game of list.reverse()) {
      if (game.rules !== 'chess' || !game.pgn || (game.initial_setup && !game.initial_setup.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w'))) continue;
      const side: Side = game.white.username.toLowerCase() === me ? 'white' : 'black';
      games.push({ sans: movesOfPgn(game.pgn), side, url: game.url, when: game.end_time * 1000,
        opponent: (side === 'white' ? game.black : game.white).username });
      if (games.length >= count) return games;
    }
  }
  return games;
}

function checkGamesDialog(): void {
  const saved = (() => { try { return JSON.parse(localStorage.getItem(GAME_CHECK_KEY) ?? '{}') as { site?: GameSite; name?: string; count?: number }; } catch { return {}; } })();
  const form = mk('form', 'form-grid game-check') as HTMLFormElement;
  const site = document.createElement('select');
  for (const [value, label] of [['lichess', 'Lichess'], ['chesscom', 'Chess.com']]) site.append(new Option(label, value, false, saved.site === value));
  const name = input(saved.name ?? '', 'Your username');
  name.required = true;
  name.autocomplete = 'username';
  const count = document.createElement('select');
  for (const n of [20, 50, 100]) count.append(new Option(`${n} games`, String(n), false, (saved.count ?? 50) === n));
  const row = mk('div', 'game-check-fields');
  row.append(field('Site', site), field('Username', name), field('Games', count));
  const hint = mk('p', 'form-hint', 'Compares your recent games with this collection’s White and Black entries, and shows where you or your opponent left them.');
  const results = mk('div', 'check-results');
  const actions = mk('div', 'dialog-actions');
  const go = actionButton('Check games', 'primary');
  go.type = 'submit';
  actions.append(go);
  form.append(row, hint, actions, results);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const choice = { site: site.value as GameSite, name: name.value.trim(), count: Number(count.value) };
    if (!choice.name) return;
    localStorage.setItem(GAME_CHECK_KEY, JSON.stringify(choice));
    go.disabled = true;
    results.replaceChildren(mk('p', 'form-hint', `Fetching your games from ${choice.site === 'lichess' ? 'Lichess' : 'Chess.com'}…`));
    void recentGames(choice.site, choice.name, choice.count).then((games) => {
      showGameCheck(results, games);
    }).catch((error: Error) => {
      results.replaceChildren(mk('p', 'explorer-error', error.message || 'Couldn’t fetch the games.'));
    }).finally(() => { go.disabled = false; });
  });
  openModal('Check my games', form);
}

function showGameCheck(results: HTMLElement, games: PlayedGame[]): void {
  if (!games.length) { results.replaceChildren(mk('p', 'form-hint', 'No standard games found for that player.')); return; }
  const books: Partial<Record<Side, Book<Chapter>>> = {};
  const groups = new Map<string, { outcome: Extract<Outcome<Chapter>, { kind: 'deviated' | 'surprised' }>; games: PlayedGame[] }>();
  let followed = 0, outside = 0, sum = 0;
  for (const game of games) {
    const book = books[game.side] ??= repertoireOf(game.side);
    const outcome = checkGame(book, game.sans, game.side);
    if (outcome.kind === 'outside') { outside++; continue; }
    if (outcome.kind === 'followed') { followed++; sum += outcome.plies; continue; }
    const key = `${outcome.kind}|${outcome.key}|${outcome.played}`;
    const group = groups.get(key) ?? { outcome, games: [] };
    group.games.push(game);
    groups.set(key, group);
  }
  const yours = [...groups.values()].filter((group) => group.outcome.kind === 'deviated');
  const theirs = [...groups.values()].filter((group) => group.outcome.kind === 'surprised');
  const count = (list: typeof yours) => list.reduce((total, group) => total + group.games.length, 0);
  const times = (n: number) => (n === 1 ? 'Once' : n === 2 ? 'Twice' : `${n} times`);
  const games_ = (n: number) => `${n} ${n === 1 ? 'game' : 'games'}`;
  const summary = mk('p', 'check-summary');
  summary.textContent = [
    `${games_(games.length)} checked.`,
    followed ? `${games_(followed)} followed your repertoire to its end (${Math.round(sum / followed / 2)} moves on average).` : '',
    count(yours) ? `${times(count(yours))} you left it.` : '',
    count(theirs) ? `${times(count(theirs))} your opponent played something you haven’t prepared.` : '',
    outside ? `${games_(outside)} didn’t reach any of your entries.` : '',
  ].filter(Boolean).join(' ');
  const out: HTMLElement[] = [summary];
  const section = (title: string, list: typeof yours) => {
    if (!list.length) return;
    out.push(mk('h3', 'check-heading', title));
    for (const { outcome, games: played } of list.sort((a, b) => b.games.length - a.games.length)) {
      const item = mk('div', 'check-item');
      const text = mk('div', 'check-text');
      text.append(mk('span', 'check-line', lineTo(outcome.spot.tree, outcome.spot.node)));
      text.append(mk('span', 'check-what', outcome.kind === 'deviated'
        ? `You played ${plyLabel(outcome.ply, outcome.played)}. Your repertoire has ${outcome.expected.join(', ')}.`
        : `${plyLabel(outcome.ply, outcome.played)} isn’t in your repertoire. You’ve prepared ${outcome.expected.join(', ')}.`));
      const tools = mk('div', 'check-tools');
      if (played.length > 1) tools.append(mk('span', 'check-count', `×${played.length}`));
      const latest = played.reduce((a, b) => (b.when > a.when ? b : a));
      const link = mk('a', 'btn', 'Game') as HTMLAnchorElement;
      link.href = latest.url; link.target = '_blank'; link.rel = 'noopener';
      link.title = `Against ${latest.opponent}, ${new Date(latest.when).toLocaleDateString()}`;
      const open = actionButton('Open');
      open.title = `Open ${outcome.spot.ref.title} at this position`;
      open.addEventListener('click', () => { openSpot(outcome.spot); });
      tools.append(link, open);
      item.append(text, tools);
      out.push(item);
    }
  };
  section('Where you left your repertoire', yours);
  section('Moves you haven’t prepared for', theirs);
  results.replaceChildren(...out);
}

function findGapsDialog(): void {
  const form = mk('form', 'form-grid gap-check') as HTMLFormElement;
  const side = document.createElement('select');
  const mine = current ? sideOf(current) : 'white';
  for (const [value, label] of [['white', 'My White repertoire'], ['black', 'My Black repertoire']]) side.append(new Option(label, value, false, value === mine));
  const scope = document.createElement('select');
  scope.append(new Option('All entries for that colour', 'all'));
  if (current) scope.append(new Option(`Only “${current.title}”`, 'entry'));
  const row = mk('div', 'game-check-fields');
  row.append(field('Repertoire', side), field('Entries', scope));
  const hint = mk('p', 'form-hint', '');
  const paintHint = () => { hint.textContent = `Looks up the ${explorerSettings.source === 'masters' ? 'Masters' : 'Lichess'} database for positions where your opponent moves, and lists common replies you haven’t prepared. The database and ratings are the ones set in the opening explorer.`; };
  paintHint();
  const results = mk('div', 'check-results');
  const actions = mk('div', 'dialog-actions');
  const go = actionButton('Find gaps', 'primary');
  go.type = 'submit';
  actions.append(go);
  form.append(row, hint, actions, results);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const token = lichessToken();
    if (!token) {
      const connect = actionButton('Connect Lichess', 'primary');
      connect.addEventListener('click', () => void connectForExplorer('explorer'));
      results.replaceChildren(mk('p', 'form-hint', 'The opening statistics come from Lichess, which asks for an account.'), connect);
      return;
    }
    const chosen = side.value as Side;
    const book = repertoireOf(chosen, scope.value === 'entry' && current ? current : undefined);
    void findGaps(results, go, book, chosen, token, form);
  });
  openModal('Find gaps in my repertoire', form);
}

async function findGaps(results: HTMLElement, go: HTMLButtonElement, book: Book<Chapter>, side: Side, token: string, form: HTMLElement): Promise<void> {
  const positions = opponentPositions(book, side, 40);
  if (!positions.length) { results.replaceChildren(mk('p', 'form-hint', 'There are no positions in these entries where your opponent moves.')); return; }
  go.disabled = true;
  const progress = mk('p', 'form-hint', '');
  const list = mk('div', 'check-list');
  results.replaceChildren(progress, list);
  let found = 0, stopped = '';
  for (let i = 0; i < positions.length; i++) {
    if (!form.isConnected) return;
    progress.textContent = `Checking position ${i + 1} of ${positions.length}…`;
    const { here } = positions[i];
    const position = positionAt(here.spot.tree, here.spot.node);
    const url = explorerUrl(makeFen(position.toSetup()));
    let data = explorerCache.get(url.toString());
    if (!data) {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
      if (!response || !response.ok) {
        stopped = response?.status === 429 ? 'Lichess asked us to slow down, so the check stopped here. Try again in a minute.' : response?.status === 401 ? 'Your Lichess connection has ended. Connect again in the opening explorer.' : 'Lichess didn’t answer, so the check stopped here.';
        break;
      }
      data = await response.json() as ExplorerResponse;
      explorerCache.set(url.toString(), data);
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    const missing = missingReplies(here, position, data.moves);
    if (!missing.length) continue;
    found += missing.length;
    const item = mk('div', 'check-item');
    const text = mk('div', 'check-text');
    text.append(mk('span', 'check-line', lineTo(here.spot.tree, here.spot.node)));
    text.append(mk('span', 'check-what', `Not prepared: ${missing.map((move) => `${plyLabel(here.ply, move.san)} (${Math.round(move.share * 100)}%)`).join(', ')}`));
    const tools = mk('div', 'check-tools');
    const open = actionButton('Open');
    open.title = `Open ${here.spot.ref.title} here, to add a reply`;
    open.addEventListener('click', () => { openSpot(here.spot); });
    tools.append(open);
    item.append(text, tools);
    list.append(item);
  }
  go.disabled = false;
  progress.textContent = stopped || (found
    ? `${found} common ${found === 1 ? 'reply isn’t' : 'replies aren’t'} prepared, in the first ${positions.length} positions where your opponent moves. Replies played in at least 5% of games are counted.`
    : `Every common reply is prepared in the first ${positions.length} positions where your opponent moves.`);
}

let sounded: { tree: GameTree; node: number } | null = null;

function render(): void {
  if (trainer.holding) return;
  if (!nav || !tree) return;
  const node = nav.node;
  const pos = nav.position;
  if (sounded?.tree === tree && node !== 0 && tree.parent[node] === sounded.node && nav.positionBefore && !isNullMove(tree, node)) {
    moveSound(nav.positionBefore, nodeMove(tree, node));
  }
  sounded = { tree, node };
  const last = node === 0 || isNullMove(tree, node) ? undefined : nodeMove(tree, node);

  board.set({
    fen: makeFen(pos.toSetup()),
    turnColor: pos.turn,
    check: pos.isCheck() ? pos.turn : false,
    lastMove: last ? (chessgroundMove(last) as Key[]) : undefined,
    movable: sharedReadOnly && !liveDriver ? { color: undefined, dests: new Map() } : { color: pos.turn, dests: chessgroundDests(pos) },
  });
  board.setAutoShapes(annotationOf(node).shapes as DrawShape[]);

  currentEl?.classList.remove('on');
  currentEl = elOfNode.get(node) ?? null;
  if (!currentEl && node !== 0) {
    revealedPath = new Set(nav.path);
    renderMoveList(nav.root);
    currentEl = elOfNode.get(node) ?? null;
  }
  if (currentEl) { currentEl.classList.add('on'); keepVisible(currentEl); }
  if (!sharedReadOnly && current && !$('workspace-view').hidden) {
    const entry = chapters.indexOf(current);
    const path = currentPositionPath();
    const bookmark = JSON.stringify({ entry, path });
    const key = RESUME_PREFIX + collectionId;
    if (entry >= 0 && path.length <= 2048 && rememberedPosition !== key + bookmark) {
      try {
        localStorage.setItem(key, bookmark);
        rememberedPosition = key + bookmark;
      } catch {}
    }
  }

  renderForks(node, pos);
  scheduleExplorer();
  scheduleEngine();
  liveChanged();
}

let liveDriver: (() => void) | null = null;
let followingLive = false;
function liveChanged(): void { if (!followingLive && !trainer.holding) liveDriver?.(); }

export function driveLive(changed: (() => void) | null): void {
  liveDriver = changed;
  followingLive = true;
  try { render(); } finally { followingLive = false; }
}

export function liveState(): LiveState | null {
  if (!sharedReadOnly || !current || !nav || !tree) return null;
  return {
    entry: chapters.indexOf(current),
    moves: nav.path.slice(1).map((node) => isNullMove(tree!, node) ? '0000' : makeUci(nodeMove(tree!, node))),
    shapes: board.state.drawable.shapes.filter((shape) => shape.brush)
      .map(({ orig, dest, brush }) => ({ orig, ...(dest ? { dest } : {}), brush: brush! })),
  };
}

export function followLive(state: LiveState): void {
  const chapter = chapters[state.entry];
  if (!sharedReadOnly || !chapter || trainer.holding) return;
  followingLive = true;
  try {
    if (chapter !== current) openChapter(chapter);
    if (!nav || !tree) return;
    nav.goTo(0);
    let added = false;
    for (const uci of state.moves) {
      const known = tree.childrenOf(nav.node).find((node) =>
        (isNullMove(tree!, node) ? '0000' : makeUci(nodeMove(tree!, node))) === uci);
      if (known !== undefined) { nav.goTo(known); continue; }
      const move = parseUci(uci);
      if (!move || !('from' in move) || !nav.position.isLegal(move)) break;
      nav.goTo(tree.addChild(nav.node, move.from, move.to, promoCode(move.promotion as 'queen' | undefined)));
      added = true;
    }
    if (added) { revealedPath = new Set(nav.path); renderMoveList(nav.root); }
    render();
    board.setShapes(state.shapes as DrawShape[]);
  } finally { followingLive = false; }
}

document.addEventListener('prepcove:report-diagnostics', (event) => {
  const detail = (event as CustomEvent<{ approxBytes?: number }>).detail;
  if (current?.source) detail.approxBytes = current.source.byteLength;
});

function keepVisible(target: HTMLElement): void {
  const sc = el.moveScroll;
  const r = target.getBoundingClientRect();
  const box = sc.getBoundingClientRect();
  const pad = 12;
  if (r.top < box.top + pad) sc.scrollTop += r.top - box.top - pad;
  else if (r.bottom > box.bottom - pad) sc.scrollTop += r.bottom - box.bottom + pad;
}

function renderForks(node: number, pos: Chess): void {
  const t = tree!;
  const kids = t.childrenOf(node);
  if (!kids.length && !current) { el.forks.hidden = true; return; }
  el.forks.hidden = false;
  const frag = document.createDocumentFragment();
  if (!kids.length) {
    frag.appendChild(mk('span', 'fork-empty', 'End of line'));
    el.forks.replaceChildren(frag);
    return;
  }
  const aimed = nav!.choiceAt(node);
  for (const k of kids) {
    const b = mk('button', 'fork' + (k === aimed ? ' aimed' : ''));
    b.appendChild(sanNode(sanOf(t, k, pos), isWhitePly(t.ply[k])));
    b.addEventListener('click', () => { nav!.goTo(k); render(); });
    frag.appendChild(b);
  }
  el.forks.replaceChildren(frag);
}

const sideVotes = new WeakMap<Chapter, SideVote>();
let agreed: Side | undefined;
const agreedByGroup = new Map<string, Side | undefined>();
let sideRun = 0;
let glanced = false;

function sideVote(chapter: Chapter): SideVote {
  const known = chapter.entry && sideVotes.get(chapter);
  if (known) return known;
  const source = chapter.tree ?? (chapter.source && chapter.entry ? parseGame(chapter.source, chapter.entry).tree : treeOf(chapter));
  const vote = voteOf(source);
  sideVotes.set(chapter, vote);
  return vote;
}

async function learnSides(): Promise<void> {
  const mine = ++sideRun;
  const step = Math.max(1, Math.ceil(chapters.length / 200));
  const sample = chapters.filter((_, i) => i % step === 0);
  const votes: [Chapter, SideVote][] = [];
  let slice = performance.now();
  for (const chapter of sample) {
    try { votes.push([chapter, sideVote(chapter)]); } catch {}
    if (performance.now() - slice > 12) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (mine !== sideRun) return;
      slice = performance.now();
    }
  }
  agreed = agreedSide(votes.map(([, vote]) => vote));
  agreedByGroup.clear();
  for (const group of new Set(votes.map(([chapter]) => chapter.group))) {
    const members = votes.filter(([chapter]) => chapter.group === group);
    if (group && members.length > 1) agreedByGroup.set(group, agreedSide(members.map(([, vote]) => vote)));
  }
  faceSide();
}

function inheritedSide(chapter: Chapter): Side {
  if (collectionSide) return collectionSide;
  const vote = sideVote(chapter);
  if (vote.declared && vote.side) return vote.side;
  return agreed ?? agreedByGroup.get(chapter.group) ?? (vote.lines > 1 || chapters.length === 1 ? vote.side : undefined) ?? 'white';
}
const sideOf = (chapter: Chapter): Side => chapter.side ?? inheritedSide(chapter);

function faceSide(): void {
  if (current && !glanced && !trainer.holding && board.state.orientation !== sideOf(current)) flipBoard();
}

function setSide(entries: Chapter[] | null, side: Side): void {
  trainer.yield();
  if (entries) {
    for (const chapter of entries) {
      chapter.side = undefined;
      if (side !== inheritedSide(chapter)) chapter.side = side;
    }
  } else {
    collectionSide = side;
    for (const chapter of chapters) chapter.side = undefined;
  }
  glanced = false;
  faceSide();
  trainer.refresh();
  schedulePersist();
}

let boardFlipped = false;
function flipBoard(): void {
  boardFlipped = !boardFlipped;
  el.boardWrap.classList.toggle('flipped', boardFlipped);
  board.toggleOrientation();
}

const glance = (): void => { glanced = true; flipBoard(); };
el.flip.addEventListener('click', glance);

document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (e.defaultPrevented || t.closest('.sharing-dialog') || (sharedReadOnly && $('workspace-view').hidden)) return;
  if (trainer.holding && el.modal.hidden && el.menu.hidden) {
    if (t.matches('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'c') { e.preventDefault(); toggleEntries(); } else trainer.key(e);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
    if (t.matches('input, textarea') || t.isContentEditable) return;
    e.preventDefault();
    if (!sharedReadOnly) undoLastAction();
    return;
  }
  if (e.key === 'Escape' && !el.modal.hidden) { e.preventDefault(); closeModal(); return; }
  if (e.key === 'Escape' && !el.commentComposer.hidden) { e.preventDefault(); closeCommentComposer(); return; }
  if (t.matches('input, textarea, select') || t.isContentEditable) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'o' && !nav && !sharedReadOnly) { el.fileInput.click(); return; }
  if (!nav) return;

  let handled = true;
  switch (e.key) {
    case 'ArrowRight': case 'l': nav.forward(); break;
    case 'ArrowLeft': case 'h': nav.back(); break;
    case 'ArrowDown': nav.toEnd(); break;
    case 'ArrowUp': nav.toStart(); break;
    case 'Home': nav.toStart(); break;
    case 'End': nav.toEnd(); break;
    case 'f': glance(); break;
    case '?': openShortcuts(); handled = false; break;
    case 'c': toggleEntries(); break;
    case 'Escape': closeMenu(); setChaptersOpen(false); handled = false; break;
    default: handled = false;
  }
  if (handled) { e.preventDefault(); render(); }
});

clearViewer();
sizeBoard();
void navigator.storage?.persist?.();
setTimeout(warmSounds, 1500);
const localReady = initializeCollections();
let workspaceTransition = localReady;
void lichessLanding?.then(async ({ connected, message }) => {
  await localReady;
  const toExplorer = sessionStorage.getItem(EXPLORER_RETURN);
  sessionStorage.removeItem(EXPLORER_RETURN);
  if (toExplorer) setPositionPane(toExplorer === 'train' ? 'train' : 'explorer');
  toast(connected ? `${message}.` : message);
});

export async function flushLocalWorkspace(): Promise<void> {
  await workspaceTransition;
  await pendingWorkspaceSave;
  if (!sharedReadOnly && (persistTimer || workspaceSaveFailed)) {
    window.clearTimeout(persistTimer);
    persistTimer = 0;
    await persistWorkspace(true);
  }
}

function currentPositionPath(): string {
  return tree && nav ? nav.path.slice(1).map((node, index) =>
    tree!.childrenOf(nav!.path[index]).indexOf(node)).join('.') : '';
}

export function currentSharedPosition(): SharedPosition {
  const path = currentPositionPath();
  const entry = Math.max(0, current ? chapters.indexOf(current) : 0);
  const label = nav?.node && tree && nav.positionBefore
    ? `${moveLabel(tree.ply[nav.node], true)} ${sanOf(tree, nav.node, nav.positionBefore)}` : 'Starting position';
  return { entry, path, label: `${current?.title || 'Entry'} · ${label}` };
}

export function goToSharedPosition(position: Pick<SharedPosition, 'entry' | 'path'>): void {
  if (sharedReadOnly) goToCollectionPosition(position);
}

function goToCollectionPosition(position: Pick<SharedPosition, 'entry' | 'path'>): void {
  const chapter = chapters[position.entry];
  if (!chapter) return;
  if (chapter !== current) openChapter(chapter);
  if (!nav || !tree) return;
  let node = 0;
  for (const part of position.path ? position.path.split('.') : []) {
    const next = tree.childrenOf(node)[Number(part)];
    if (next === undefined) break;
    node = next;
  }
  nav.goTo(node);
  render();
}

export async function sharingSnapshot(id: string): Promise<CollectionSnapshot> {
  await workspaceTransition;
  if (sharedReadOnly || id !== collectionId) throw new Error('Open the local collection first.');
  const snapshot: CollectionSnapshot = {
    name: collectionName, groups: knownGroups(), coverColour: collectionCoverColour, chapters: [],
    ...(collectionTags.length ? { tags: collectionTags } : {}), ...(collectionOpenings.length ? { openings: collectionOpenings } : {}),
  };
  if (!collectionSide) await learnSides();
  const sides = chapters.map(sideOf);
  snapshot.side = collectionSide ?? agreed ?? (sides.filter((side) => side === 'black').length * 2 > sides.length ? 'black' : 'white');
  ensureUids();
  const entries = [...chapters];
  let bytes = 0;
  for (let i = 0; i < entries.length; i++) {
    const chapter = entries[i];
    const raw = chapter.entry && chapter.source
      ? decoder.decode(chapter.source.subarray(chapter.entry.start, chapter.entry.end))
      : '';
    const pgn = /^\s*\[Event\s+"/i.test(raw) ? raw : serialiseSharedChapter(chapter);
    const side = sideOf(chapter);
    snapshot.chapters.push({
      uid: chapter.uid, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group, pgn, ...(side === snapshot.side ? {} : { side }),
    });
    bytes += pgn.length;
    if (bytes > 24 * 1024 * 1024) throw new Error('This collection is over the 24 MiB limit for online copies. Split it into smaller collections.');
    if (i % 40 === 39) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  return snapshot;
}

export async function storedSnapshot(id: string): Promise<CollectionSnapshot | null> {
  if (id === collectionId && !sharedReadOnly) return sharingSnapshot(id);
  const saved = await loadWorkspace(id);
  if (!saved) return null;
  const sources = new Map<string, { source: Uint8Array; games: ReturnType<typeof scanGames> } | null>();
  const seen = new Set<string>();
  let changed = false;
  let bytes = 0;
  const entries: CollectionSnapshot['chapters'] = [];
  for (const stored of saved.chapters) {
    if (!stored.uid || seen.has(stored.uid)) { stored.uid = newUid(); changed = true; }
    seen.add(stored.uid);
    let pgn = stored.pgn ?? '';
    if (!pgn && stored.sourceId && stored.entryIndex !== undefined) {
      if (!sources.has(stored.sourceId)) {
        const buffer = await getSource(stored.sourceId);
        const source = buffer ? new Uint8Array(buffer) : null;
        sources.set(stored.sourceId, source ? { source, games: scanGames(source) } : null);
      }
      const cached = sources.get(stored.sourceId);
      const entry = cached?.games[stored.entryIndex];
      if (cached && entry) pgn = decoder.decode(cached.source.subarray(entry.start, entry.end));
    }
    if (!pgn.trim()) continue;
    bytes += pgn.length;
    if (bytes > 24 * 1024 * 1024) throw new Error('This collection is over the 24 MiB limit for online copies. Split it into smaller collections.');
    entries.push({ uid: stored.uid, title: stored.title, subtitle: stored.subtitle, group: stored.group, pgn, ...(stored.side ? { side: stored.side } : {}) });
  }
  if (changed) await storeWorkspace(saved, true);
  const side = saved.side ?? (entries.filter((entry) => entry.side === 'black').length * 2 > entries.length ? 'black' : 'white');
  return {
    name: saved.name || 'My collection', groups: saved.groups ?? [], coverColour: saved.coverColour, side,
    chapters: entries.map((entry) => entry.side === side ? { ...entry, side: undefined } : entry),
  };
}

function ensureUids(): void {
  const seen = new Set<string>();
  for (const chapter of chapters) {
    if (!chapter.uid || seen.has(chapter.uid)) chapter.uid = newUid();
    seen.add(chapter.uid);
  }
}

const syncCache = new WeakMap<Chapter, { entry: unknown; meta: string; data: SyncChapter; sig: string }>();
function syncChapterOf(chapter: Chapter): { data: SyncChapter; sig: string } {
  const meta = [chapter.uid, chapter.title, chapter.subtitle, chapter.group, chapter.side ?? ''].join('\u0001');
  const cached = chapter.entry ? syncCache.get(chapter) : undefined;
  if (cached && cached.entry === chapter.entry && cached.meta === meta) return cached;
  const raw = chapter.entry && chapter.source ? decoder.decode(chapter.source.subarray(chapter.entry.start, chapter.entry.end)) : '';
  const pgn = /^\s*\[Event\s+"/i.test(raw) ? raw : serialiseSharedChapter(chapter);
  const data: SyncChapter = { uid: chapter.uid!, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group, pgn, ...(chapter.side ? { side: chapter.side } : {}) };
  const result = { entry: chapter.entry, meta, data, sig: chapterSig(data) };
  if (chapter.entry) syncCache.set(chapter, result);
  return result;
}

const syncMeta = (): SyncMeta => ({
  name: collectionName, groups: knownGroups(), coverColour: collectionCoverColour, ...(collectionSide ? { side: collectionSide } : {}),
  tags: collectionTags, openings: collectionOpenings,
});

export interface SyncState {
  order: string[];
  sigs: Map<string, string>;
  meta: SyncMeta;
  metaSig: string;
  data: (uid: string) => SyncChapter | undefined;
}

export async function syncState(id: string): Promise<SyncState | null> {
  await workspaceTransition;
  if (sharedReadOnly || id !== collectionId) return null;
  ensureUids();
  const found = new Map<string, { data: SyncChapter; sig: string }>();
  for (const chapter of chapters) found.set(chapter.uid!, syncChapterOf(chapter));
  const meta = syncMeta();
  return {
    order: chapters.map((chapter) => chapter.uid!),
    sigs: new Map([...found].map(([uid, { sig }]) => [uid, sig])),
    meta, metaSig: metaSig(meta),
    data: (uid: string) => found.get(uid)?.data,
  };
}

export function applyOnlineChanges(id: string, changes: CollectionChanges, plan: MergePlan, online: OnlineLink): Promise<boolean> {
  let applied = false;
  workspaceTransition = workspaceTransition.catch(() => undefined).then(async () => {
    if (sharedReadOnly || id !== collectionId) return;
    const remote = new Map((changes.chapters ?? []).map((chapter) => [chapter.uid, chapter]));
    const byUid = new Map(chapters.map((chapter) => [chapter.uid!, chapter]));
    const position = current ? { chapter: current, path: currentPositionPath() } : null;
    let moved = false;
    const take = (chapter: Chapter, theirs: SyncChapter): boolean => {
      const source = new TextEncoder().encode(theirs.pgn);
      const entry = scanGames(source)[0];
      if (!entry) return false;
      Object.assign(chapter, { title: theirs.title, subtitle: theirs.subtitle, group: theirs.group ?? '', side: theirs.side, source, entry, tree: undefined });
      delete chapter.sourceId;
      if (chapter === current) moved = true;
      return true;
    };
    for (const uid of plan.replace) {
      const chapter = byUid.get(uid), theirs = remote.get(uid);
      if (chapter && theirs) take(chapter, theirs);
    }
    for (const uid of plan.merge) {
      const chapter = byUid.get(uid), theirs = remote.get(uid);
      if (!chapter || !theirs) continue;
      const source = new TextEncoder().encode(theirs.pgn);
      const entry = scanGames(source)[0];
      if (!entry) continue;
      const mine = treeOf(chapter), other = parseGame(source, entry).tree;
      if ((mine.startFen ?? '') !== (other.startFen ?? '')) continue;
      const merged = mergeTrees([{ tree: mine, comment: (n) => rawNoteFor(mine, n) }, { tree: other, comment: (n) => rawNoteFor(other, n) }], chapter.title, chapter.subtitle).tree;
      merged.headers = { ...mine.headers };
      chapter.tree = merged;
      delete chapter.entry;
      delete chapter.sourceId;
      if (chapter === current) moved = true;
    }
    for (const uid of plan.add) {
      const theirs = remote.get(uid);
      if (!theirs || byUid.has(uid)) continue;
      const chapter = { ...makeChapter(theirs.title, theirs.subtitle, undefined, theirs.group ?? ''), uid };
      if (take(chapter, theirs)) byUid.set(uid, chapter);
    }
    for (const uid of plan.remove) byUid.delete(uid);
    chapters = plan.order.map((uid) => byUid.get(uid)).filter((chapter): chapter is Chapter => Boolean(chapter));
    for (const chapterId of [...selected]) if (!chapters.some((chapter) => chapter.id === chapterId)) selected.delete(chapterId);
    if (plan.takeMeta && changes.meta) {
      collectionName = changes.meta.name;
      collectionGroups = [...(changes.meta.groups ?? [])];
      if (changes.meta.side) collectionSide = changes.meta.side;
      if (changes.meta.coverColour !== undefined) collectionCoverColour = changes.meta.coverColour;
      collectionTags = [...changes.meta.tags ?? []];
      collectionOpenings = [...changes.meta.openings ?? []];
    }
    collectionOnline = online;
    setEmpty(!chapters.length);
    applyFilter();
    void refreshCollectionPicker();
    if (current && !chapters.includes(current)) {
      const next = chapters[Math.min(chapters.length - 1, Math.max(0, (position ? plan.order.indexOf(position.chapter.uid!) : 0)))];
      if (next) openChapter(next); else clearViewer();
      toast('Someone removed the entry you were on');
    } else if (moved && position) {
      openChapter(position.chapter);
      goToCollectionPosition({ entry: chapters.indexOf(position.chapter), path: position.path });
    } else if (!current && chapters[0]) openChapter(chapters[0]);
    await persistWorkspace();
    applied = true;
  });
  return workspaceTransition.then(() => applied);
}

export function adoptUids(id: string, renames: Map<string, string>): Promise<void> {
  workspaceTransition = workspaceTransition.catch(() => undefined).then(async () => {
    if (sharedReadOnly || id !== collectionId) return;
    for (const chapter of chapters) {
      const uid = renames.get(chapter.uid!);
      if (uid) chapter.uid = uid;
    }
    await persistWorkspace();
  });
  return workspaceTransition;
}

export async function onlineLink(id: string): Promise<StoredWorkspace['online']> {
  await workspaceTransition;
  if (id === collectionId && !sharedReadOnly) return collectionOnline;
  return (await loadWorkspace(id))?.online;
}

export function setOnlineLink(id: string, online: StoredWorkspace['online']): Promise<void> {
  workspaceTransition = workspaceTransition.catch(() => undefined).then(async () => {
    if (id === collectionId && !sharedReadOnly) { collectionOnline = online; await persistWorkspace(); return; }
    const saved = await loadWorkspace(id);
    if (saved) await storeWorkspace({ ...saved, online });
  });
  return workspaceTransition;
}

export async function taggedOpening(id: string): Promise<string> {
  await workspaceTransition;
  if (id === collectionId && !sharedReadOnly) return collectionOpenings[0] ?? '';
  return (await loadWorkspace(id))?.openings?.[0] ?? '';
}

export async function tagOpening(id: string, typed: string, before: string): Promise<void> {
  await workspaceTransition;
  const name = openingNamed(typed);
  if (name === openingNamed(before)) return;
  const change = (openings: string[]) =>
    [...(name ? [name] : []), ...openings.filter((one) => one !== name && one !== openingNamed(before))].slice(0, MAX_OPENINGS);
  if (id === collectionId && !sharedReadOnly) {
    collectionOpenings = change(collectionOpenings);
    await persistWorkspace();
    return;
  }
  const saved = await loadWorkspace(id);
  if (!saved) return;
  const { openings = [], ...rest } = saved;
  const next = change(openings);
  await storeWorkspace({ ...rest, ...(next.length ? { openings: next } : {}), updatedAt: Date.now() });
}

function serialiseSharedChapter(chapter: Chapter): string {
  const parsed = treeOf(chapter);
  return writeGame(parsed, (node) => rawNoteFor(parsed, node));
}

function setSharedReadOnly(value: boolean): void {
  sharedReadOnly = value;
  if (!value) liveDriver = null;
  document.body.classList.toggle('shared-workspace', value);
  el.collectionBrowser.toggleAttribute('disabled', value);
  closeMenu(); closeModal(); closeCommentComposer(false);
}

export function displaySharedSnapshot(snapshot: CollectionSnapshot, position: Pick<SharedPosition, 'entry' | 'path'>): Promise<void> {
  workspaceTransition = workspaceTransition.catch(() => undefined).then(async () => {
    if (!sharedReadOnly && persistTimer) {
      window.clearTimeout(persistTimer);
      persistTimer = 0;
      await persistWorkspace();
    }
    setSharedReadOnly(true);
    undoStack.length = 0;
    current = null;
    chapters = snapshot.chapters.map((stored) => {
      const source = new TextEncoder().encode(stored.pgn);
      const entry = scanGames(source)[0];
      return { ...makeChapter(stored.title, stored.subtitle, undefined, stored.group ?? ''), ...(stored.uid ? { uid: stored.uid } : {}), source, entry, side: stored.side };
    }).filter((entry) => entry.entry);
    collectionSide = snapshot.side;
    collectionTags = [...snapshot.tags ?? []];
    collectionOpenings = [...snapshot.openings ?? []];
    collectionName = snapshot.name || 'Shared collection';
    el.collectionName.textContent = collectionName;
    collectionGroups = snapshot.groups ?? [];
    collapsedGroups.clear();
    selected.clear();
    selectionAnchor = null;
    el.filter.value = '';
    applyFilter();
    setChaptersOpen(!narrow() && chapters.length > 1);
    setEmpty(!chapters.length);
    if (chapters[0]) goToSharedPosition(chapters[position.entry] ? position : { entry: 0, path: '' });
    else clearViewer();
  });
  return workspaceTransition;
}

document.addEventListener('prepcove:open-workspace', (event) => {
  const id = (event as CustomEvent<{ id?: string }>).detail?.id;
  if (id) workspaceTransition = workspaceTransition.catch(() => undefined).then(() => switchCollection(id));
});
window.addEventListener('prepcove:sharing-notice', (event) => toast((event as CustomEvent<string>).detail));
