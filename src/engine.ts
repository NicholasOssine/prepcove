export type EngineScore =
  | { kind: 'cp'; value: number }
  | { kind: 'mate'; value: number };

export interface EngineLine {
  rank: number;
  depth: number;
  score: EngineScore;
  pv: string[];
}

export interface EngineUpdate {
  state: 'loading' | 'analysing' | 'ready' | 'error';
  lines: EngineLine[];
  message?: string;
}

interface Request {
  fen: string;
  lines: number;
  depth: number;
  whiteToMove: boolean;
}

export class LocalEngine {
  private worker: Worker | null = null;
  private ready = false;
  private searching = false;
  private accepting = false;
  private request: Request | null = null;
  private queued: Request | null = null;
  private lines = new Map<number, EngineLine>();

  constructor(private readonly update: (value: EngineUpdate) => void) {}

  analyse(fen: string, lines: number, depth: number): void {
    const request: Request = {
      fen,
      lines: Math.max(1, Math.min(5, Math.round(lines))),
      depth: Math.max(10, Math.min(22, Math.round(depth))),
      whiteToMove: fen.split(/\s+/)[1] !== 'b',
    };
    this.queued = request;
    this.ensureWorker();
    if (!this.ready) return;
    if (this.searching) {
      this.accepting = false;
      this.worker!.postMessage('stop');
    }
    else this.startQueued();
  }

  stop(): void {
    this.queued = null;
    if (this.searching) this.worker?.postMessage('stop');
    this.update({ state: 'ready', lines: [...this.lines.values()].sort((a, b) => a.rank - b.rank) });
  }

  destroy(): void {
    this.worker?.postMessage('quit');
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.searching = false;
  }

  private ensureWorker(): void {
    if (this.worker) return;
    this.update({ state: 'loading', lines: [] });
    const url = new URL(`${import.meta.env.BASE_URL}engine/stockfish-17.1-lite-single-03e3232.js`, location.origin);
    this.worker = new Worker(url);
    this.worker.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string') this.onLine(event.data);
    });
    this.worker.addEventListener('error', () => {
      this.worker?.terminate();
      this.worker = null;
      this.ready = this.searching = false;
      this.update({ state: 'error', lines: [], message: 'The local engine could not start.' });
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
      this.startQueued();
      return;
    }
    if (line.startsWith('bestmove')) {
      this.searching = false;
      if (this.queued) this.startQueued();
      else this.publish('ready');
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
    const score: EngineScore = scoreMatch[1] === 'mate'
      ? { kind: 'mate', value }
      : { kind: 'cp', value };
    const prior = this.lines.get(rank);
    if (!prior || depth >= prior.depth) this.lines.set(rank, { rank, depth, score, pv });
    this.publish('analysing');
  }

  private startQueued(): void {
    if (!this.worker || !this.ready || this.searching || !this.queued) return;
    this.request = this.queued;
    this.queued = null;
    this.lines.clear();
    this.searching = true;
    this.accepting = true;
    this.worker.postMessage(`setoption name MultiPV value ${this.request.lines}`);
    this.worker.postMessage(`position fen ${this.request.fen}`);
    this.worker.postMessage(`go depth ${this.request.depth}`);
    this.publish('analysing');
  }

  private publish(state: EngineUpdate['state']): void {
    this.update({ state, lines: [...this.lines.values()].sort((a, b) => a.rank - b.rank) });
  }
}
