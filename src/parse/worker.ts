/// <reference lib="webworker" />
import { scanGames } from './scan.js';

export interface ScanRequest { buffer: ArrayBuffer }

self.onmessage = (e: MessageEvent<ScanRequest>) => {
  const buffer = e.data.buffer;
  const t0 = performance.now();
  const games = scanGames(new Uint8Array(buffer));
  const ms = performance.now() - t0;
  (self as unknown as Worker).postMessage({ games, ms, buffer }, [buffer]);
};
