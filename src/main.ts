import './styles.css';

import type { GameIndexEntry } from './parse/scan.js';
import { ChapterList } from './view/chapters.js';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const els = {
  fileInput: $<HTMLInputElement>('file-input'),
  fileLabel: $('file-label'),
  chaptersScroll: $('chapters-scroll'),
  chaptersContent: $('chapters-content'),
  stats: $('corpus-stats'),
  overlay: $('overlay'),
  overlayMsg: $('overlay-msg'),
};

let bytes: Uint8Array | null = null;
let games: GameIndexEntry[] = [];
const chapterList = new ChapterList(els.chaptersScroll, els.chaptersContent);

const busy = (msg: string | null): void => {
  els.overlay.hidden = msg === null;
  if (msg) els.overlayMsg.textContent = msg;
};

async function loadBuffer(name: string, buffer: ArrayBuffer): Promise<void> {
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

  const total = performance.now() - t0;
  els.stats.textContent =
    `${games.length.toLocaleString()} chapters · ${(bytes.length / 1048576).toFixed(1)} MB · scanned in ${result.ms.toFixed(0)} ms (${total.toFixed(0)} ms total)`;
  busy(null);
}

els.fileInput.addEventListener('change', async () => {
  const file = els.fileInput.files?.[0];
  if (!file) return;
  await loadBuffer(file.name, await file.arrayBuffer());
});
els.fileLabel.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
});
