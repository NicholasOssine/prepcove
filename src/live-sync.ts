import { syncState } from './main.js';
import type { CollectionChanges } from './sharing-types.js';
import type { OnlineLink } from './storage.js';
import { orderSig } from './sync-sig.js';

type Request = <T>(path: string, body?: object) => Promise<T>;
export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'stopped';

const PUSH_DELAY = 400;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const statusOf = (error: unknown) => (error as { status?: number }).status ?? 0;

class Session {
  stopped = false;
  private queue: Promise<unknown> = Promise.resolve();
  private timer = 0;

  constructor(readonly localId: string, private link: OnlineLink, private request: Request, private report: (status: SyncStatus, detail?: string) => void) {}

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
  }

  schedule(delay = PUSH_DELAY): void {
    if (this.stopped) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.serial(() => this.push()), delay);
  }

  private serial<T>(work: () => Promise<T>): Promise<T | undefined> {
    const run = this.queue.then(() => this.stopped ? undefined : work());
    this.queue = run.catch(() => undefined);
    return run.catch((error) => { return undefined; });
  }

  private async push(): Promise<void> {
    const state = await syncState(this.localId);
    if (!state) { this.stop(); return; }
    const base = this.link.base!;
    const upsert = state.order.filter((uid) => state.sigs.get(uid) !== base.chapters[uid]).map((uid) => state.data(uid)!);
    const order = orderSig(state.order);
    const metaChanged = state.metaSig !== base.meta;
    if (!upsert.length && order === base.order && !metaChanged) { this.report('synced'); return; }
    this.report('syncing');
    let changes: CollectionChanges | undefined;
    for (let attempt = 0; !changes; attempt++) {
      try {
        changes = await this.request<CollectionChanges>(`${this.link.id}/patch`, {
          since: this.link.revision, order: state.order, upsert, ...(metaChanged ? { meta: state.meta } : {}),
        });
      } catch (error) {
        if (statusOf(error) !== 409 || attempt > 3) throw error;
        await wait(150 * (attempt + 1));
      }
    }
    this.report('synced');
  }
}
