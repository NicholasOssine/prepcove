import './styles.css';

import { scanGames, type GameIndexEntry } from './parse/scan.js';
import { ChapterList } from './view/chapters.js';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const els = {
  fileInput: $<HTMLInputElement>('file-input'),
  fileLabel: $('file-label'),
  chaptersScroll: $('chapters-scroll'),
  chaptersContent: $('chapters-content'),
  stats: $('corpus-stats'),
};

let bytes: Uint8Array | null = null;
let games: GameIndexEntry[] = [];
const chapterList = new ChapterList(els.chaptersScroll, els.chaptersContent);

async function loadBuffer(buffer: ArrayBuffer): Promise<void> {
  bytes = new Uint8Array(buffer);
  games = scanGames(bytes);
  chapterList.setGames(games);

  els.stats.textContent =
    `${games.length.toLocaleString()} chapters · ${(bytes.length / 1048576).toFixed(1)} MB`;
}

els.fileInput.addEventListener('change', async () => {
  const file = els.fileInput.files?.[0];
  if (!file) return;
  await loadBuffer(await file.arrayBuffer());
});
els.fileLabel.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
});
