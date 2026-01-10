export interface EngineLine {
  depth: number;
}

export interface EngineUpdate {
  state: 'loading' | 'analysing' | 'ready' | 'error';
}

interface Request {
  lines: number;
  whiteToMove: boolean;
}

export class LocalEngine {
  private worker: Worker | null = null;
  private ready = false;
  private searching = false;
  private accepting = false;
  private request: Request | null = null;
  private lines = new Map<number, EngineLine>();

  constructor(private readonly update: (value: EngineUpdate) => void) {}

  destroy(): void {
    this.worker?.postMessage('quit');
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.searching = false;
  }

  private ensureWorker(): void {
    if (this.worker) return;
    this.update({ state: 'loading' });
    const url = new URL(`${import.meta.env.BASE_URL}engine/stockfish-17.1-lite-single-03e3232.js`, location.origin);
    this.worker = new Worker(url);
    this.worker.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string') this.onLine(event.data);
    });
    this.worker.addEventListener('error', () => {
      this.worker?.terminate();
      this.worker = null;
      this.ready = this.searching = false;
      this.update({ state: 'error' });
    });
    this.worker.postMessage('uci');
  }

  private onLine(line: string): void {
    if (line === 'uciok') {
      this.ready = true;
      this.worker!.postMessage('setoption name Hash value 32');
      this.worker!.postMessage('isready');
      return;
    }
    if (line === 'readyok') {
      return;
    }
    if (line.startsWith('bestmove')) {
      this.searching = false;
      return;
    }
    if (!this.searching || !this.accepting || !this.request || !line.startsWith('info ')) return;

    const depth = Number(/\bdepth (\d+)/.exec(line)?.[1] ?? 0);
    const rank = Number(/\bmultipv (\d+)/.exec(line)?.[1] ?? 1);
    const scoreMatch = /\bscore (cp|mate) (-?\d+)/.exec(line);
    const pv = /\bpv (.+)$/.exec(line)?.[1].trim().split(/\s+/) ?? [];
    if (!depth || !scoreMatch || !pv.length || rank > this.request.lines) return;

    let value = Number(scoreMatch[2]);
    if (!this.request.whiteToMove) value = -value;
    const prior = this.lines.get(rank);
    if (!prior || depth >= prior.depth) this.lines.set(rank, { depth });
    this.publish('analysing');
  }

  private publish(state: EngineUpdate['state']): void {
    this.update({ state });
  }
}
