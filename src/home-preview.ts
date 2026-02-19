import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Chess } from 'chessops/chess';
import { chessgroundDests, chessgroundMove } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import { parseSquare, parseUci } from 'chessops/util';
import { LocalEngine, type EngineLine, type EngineUpdate } from './engine.js';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

interface PreviewEntry {
  title: string;
  group: string;
  opening: string;
  uci: string[];
  evaluation: number;
  explorer: [string, string, string][];
  engine: [string, string][];
}

const PREVIEW_ENTRIES: PreviewEntry[] = [
  {
    title: 'Najdorf · Main line', group: 'Open Sicilian', opening: 'Sicilian Defense: Najdorf Variation',
    uci: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'a7a6'], evaluation: .34,
    explorer: [['c1e3', 'Be3', '1.84m'], ['c1g5', 'Bg5', '1.26m'], ['f2f3', 'f3', '412k']],
    engine: [['c1e3', '+0.34  Be3 e5 Nb3 Be6'], ['c1g5', '+0.22  Bg5 e6 f4 Be7'], ['f2f3', '+0.08  f3 e5 Nb3 Be7']],
  },
  {
    title: 'Classical', group: 'Open Sicilian', opening: 'Sicilian Defense: Classical Variation',
    uci: ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4', 'c5d4', 'f3d4', 'g8f6', 'b1c3', 'b8c6'], evaluation: .27,
    explorer: [['c1g5', 'Bg5', '628k'], ['c1e3', 'Be3', '511k'], ['f2f3', 'f3', '109k']],
    engine: [['c1g5', '+0.27  Bg5 e6 Qd2 Be7'], ['c1e3', '+0.18  Be3 e5 Ndb5 a6'], ['f2f3', '+0.02  f3 g6 Qd2 Bg7']],
  },
  {
    title: 'Alapin', group: 'Anti-Sicilians', opening: 'Sicilian Defense: Alapin Variation',
    uci: ['e2e4', 'c7c5', 'c2c3', 'g8f6', 'e4e5', 'f6d5', 'd2d4', 'c5d4', 'g1f3'], evaluation: .12,
    explorer: [['d7d6', '…d6', '286k'], ['b8c6', '…Nc6', '224k'], ['e7e6', '…e6', '91k']],
    engine: [['d7d6', '+0.12  d6 cxd4 dxe5'], ['b8c6', '+0.20  Nc6 cxd4 d6'], ['e7e6', '+0.31  e6 cxd4 d6']],
  },
];

let previewEntryIndex = 0;
let previewMoves: { uci: string; san: string }[] = [];
let previewPly = 0;
let productPreviewBoard: Api | null = null;
let previewPane: 'moves' | 'explorer' | 'engine' = 'moves';
let previewExplorerSource: 'lichess' | 'masters' = 'lichess';
let previewExplorerRequest: AbortController | null = null;
let previewEngine: LocalEngine | null = null;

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

function previewExplorerShell(opening: string, totalLabel: string, rows: string, results = [48, 27, 25]): string {
  return `<header><select class="preview-explorer-source" aria-label="Database"><option value="lichess"${previewExplorerSource === 'lichess' ? ' selected' : ''}>Lichess games</option><option value="masters"${previewExplorerSource === 'masters' ? ' selected' : ''}>Masters</option></select><strong>${escapeHtml(opening)}</strong></header><div class="preview-explorer-summary"><i style="grid-template-columns:${results[0]}% ${results[1]}% ${results[2]}%"><u></u><u></u><u></u></i><small>${escapeHtml(totalLabel)}</small></div><div class="preview-explorer-columns"><span>Move</span><span>Games</span></div>${rows}`;
}

function previewPv(line: EngineLine): string {
  const position = previewPosition();
  const sans: string[] = [];
  for (const uci of line.pv.slice(0, 5)) {
    const move = parseUci(uci);
    if (!move || !position.isLegal(move)) break;
    sans.push(makeSanAndPlay(position, move));
  }
  return sans.join(' ');
}

function renderPreviewEngine(update: EngineUpdate): void {
  const engine = $('preview-engine');
  const best = update.lines[0];
  if (best) setPreviewEvaluation(best.score.kind === 'mate' ? Math.sign(best.score.value) * 99 : best.score.value / 100);
  const state = update.state === 'loading' ? 'Starting…' : update.state === 'error' ? 'Unavailable' : update.state === 'ready' ? 'Ready' : 'Analysing';
  engine.innerHTML = `<header><span><i></i><strong>Stockfish</strong></span><small>${best ? `Depth ${best.depth} · ${update.lines.length} lines` : state}</small></header>${update.lines.map((line) => {
    const score = line.score.kind === 'mate' ? `#${line.score.value}` : formatPreviewEval(line.score.value / 100);
    return `<button type="button" data-preview-uci="${line.pv[0] ?? ''}"><b>${escapeHtml(score)}</b><span>${escapeHtml(previewPv(line))}</span></button>`;
  }).join('')}${update.message ? `<p>${escapeHtml(update.message)}</p>` : '<p>Analysis runs on this device.</p>'}`;
}

function analysePreviewPosition(): void {
  previewEngine ??= new LocalEngine(renderPreviewEngine);
  previewEngine.analyse(makeFen(previewPosition().toSetup()), 3, 16);
}

async function loadPreviewExplorer(): Promise<void> {
  previewExplorerRequest?.abort();
  previewExplorerRequest = new AbortController();
  const explorer = $('preview-explorer');
  explorer.innerHTML = previewExplorerShell('Loading current position…', previewExplorerSource === 'masters' ? 'Masters database' : 'Lichess database', '');
  const url = new URL(`https://explorer.lichess.org/${previewExplorerSource}`);
  url.searchParams.set('variant', 'standard');
  url.searchParams.set('fen', makeFen(previewPosition().toSetup()));
  if (previewExplorerSource === 'lichess') {
    url.searchParams.set('speeds', 'blitz,rapid,classical');
    url.searchParams.set('ratings', '1600,1800,2000,2200,2500');
  }
  try {
    const response = await fetch(url, { signal: previewExplorerRequest.signal });
    if (!response.ok) throw new Error('Explorer unavailable');
    const data = await response.json() as { opening?: { name?: string }; white?: number; draws?: number; black?: number; moves?: { uci: string; san: string; white: number; draws: number; black: number }[] };
    const total = (data.white ?? 0) + (data.draws ?? 0) + (data.black ?? 0);
    const rows = (data.moves ?? []).slice(0, 6).map((move) => {
      const games = move.white + move.draws + move.black;
      const white = games ? move.white / games * 100 : 0, draws = games ? move.draws / games * 100 : 0;
      return `<button type="button" data-preview-uci="${move.uci}"><b>${escapeHtml(move.san)}</b><span>${games.toLocaleString()}</span><i style="grid-template-columns:${white}% ${draws}% ${Math.max(0, 100 - white - draws)}%"><u></u><u></u><u></u></i></button>`;
    }).join('');
    const resultTotal = Math.max(1, total);
    explorer.innerHTML = previewExplorerShell(data.opening?.name || PREVIEW_ENTRIES[previewEntryIndex].opening, `${total.toLocaleString()} games`, rows, [((data.white ?? 0) / resultTotal) * 100, ((data.draws ?? 0) / resultTotal) * 100, ((data.black ?? 0) / resultTotal) * 100]);
  } catch (error) {
    if ((error as DOMException).name === 'AbortError') return;
    const rows = PREVIEW_ENTRIES[previewEntryIndex].explorer.map(([uci, san, games]) => `<button type="button" data-preview-uci="${uci}"><b>${escapeHtml(san)}</b><span>${games}</span><i><u></u><u></u><u></u></i></button>`).join('');
    explorer.innerHTML = previewExplorerShell(PREVIEW_ENTRIES[previewEntryIndex].opening, 'Preview data · explorer unavailable', rows);
  }
}

function renderPreviewTools(): void {
  const entry = PREVIEW_ENTRIES[previewEntryIndex];
  const explorer = $('preview-explorer');
  const explorerRows = entry.explorer.map(([uci, san, games]) => `<button type="button" data-preview-uci="${uci}"><b>${escapeHtml(san)}</b><span>${games}</span><i><u></u><u></u><u></u></i></button>`).join('');
  explorer.innerHTML = previewExplorerShell(entry.opening, '3.51m games', explorerRows);
  const engine = $('preview-engine');
  engine.innerHTML = `<header><span><i></i><strong>Stockfish</strong></span><small>Depth 18 · 3 lines</small></header>${entry.engine.map(([uci, line]) => `<button type="button" data-preview-uci="${uci}"><b>${escapeHtml(line.split('  ')[0])}</b><span>${escapeHtml(line.split('  ')[1])}</span></button>`).join('')}<p>Analysis runs on this device.</p>`;
}

function setPreviewPane(pane: 'moves' | 'explorer' | 'engine'): void {
  previewPane = pane;
  document.querySelectorAll<HTMLElement>('[data-preview-pane]').forEach((button) => button.classList.toggle('active', button.dataset.previewPane === pane));
  $('preview-moves').hidden = pane !== 'moves';
  $('preview-explorer').hidden = pane !== 'explorer';
  $('preview-engine').hidden = pane !== 'engine';
  if (pane === 'engine') analysePreviewPosition();
  if (pane === 'explorer') void loadPreviewExplorer();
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
  renderPreviewTools();
  if (previewPane === 'engine' && previewEngine) analysePreviewPosition();
  if (previewPane === 'explorer') void loadPreviewExplorer();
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
document.querySelectorAll<HTMLButtonElement>('[data-preview-pane]').forEach((button) => button.addEventListener('click', () => setPreviewPane(button.dataset.previewPane as 'moves' | 'explorer' | 'engine')));
document.querySelector('.preview-analysis')!.addEventListener('change', (event) => {
  const select = (event.target as HTMLElement).closest<HTMLSelectElement>('.preview-explorer-source');
  if (!select) return;
  previewExplorerSource = select.value === 'lichess' ? 'lichess' : 'masters';
  void loadPreviewExplorer();
});
$('preview-eval').addEventListener('click', () => setPreviewPane('engine'));
