export interface EngineUpdate {}

export class LocalEngine {
  private worker: Worker | null = null;
  private ready = false;
  private searching = false;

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
    this.update({});
    const url = new URL(`${import.meta.env.BASE_URL}engine/stockfish-17.1-lite-single-03e3232.js`, location.origin);
    this.worker = new Worker(url);
    this.worker.addEventListener('error', () => {
      this.worker?.terminate();
      this.worker = null;
      this.ready = this.searching = false;
      this.update({});
    });
    this.worker.postMessage('uci');
  }
}
