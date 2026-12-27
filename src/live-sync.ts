import { adoptUids, applyOnlineChanges, onlineLink, syncState } from './main.js';
import type { CollectionChanges } from './sharing-types.js';
import type { OnlineLink } from './storage.js';
import { chapterSig, metaSig, orderSig, planMerge, type SyncBase } from './sync-sig.js';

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

  get onlineId(): string { return this.link.id; }

  async start(): Promise<void> {
    this.report('syncing');
    await this.serial(() => this.link.base ? this.catchUp() : this.reconcile());
    if (this.stopped) return;
    this.schedule(0);
    void this.listen();
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
  }

  schedule(delay = PUSH_DELAY): void {
    if (this.stopped) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = 0; void this.serial(() => this.push()); }, delay);
  }

  async flush(): Promise<void> {
    if (this.timer) {
      window.clearTimeout(this.timer);
      this.timer = 0;
      void this.serial(() => this.push());
    }
    await this.queue;
  }

  private serial<T>(work: () => Promise<T>): Promise<T | undefined> {
    const run = this.queue.then(() => this.stopped ? undefined : work());
    this.queue = run.catch(() => undefined);
    return run.catch((error) => { this.failed(error); return undefined; });
  }

  private failed(error: unknown): void {
    const status = statusOf(error);
    if (status === 401 || status === 403 || status === 404) {
      this.stop();
      this.report('stopped', status === 401 ? 'Log in to keep this collection in sync.' : undefined);
      if (status !== 401) document.dispatchEvent(new Event('prepcove:account-check'));
      return;
    }
    if (status === 413) {
      this.stop();
      this.report('stopped', 'This collection no longer fits in your online storage, so changes are saved on this device only.');
      return;
    }
    this.report('offline');
    if (!this.stopped) this.schedule(5000);
  }

  private async reconcile(): Promise<void> {
    const all = await this.request<CollectionChanges>(`${this.link.id}/changes?since=0`);
    const state = await syncState(this.localId);
    if (!state || !all.chapters) return;
    const theirs = new Map(all.chapters.map((chapter) => [chapter.uid, chapterSig(chapter)]));
    const unclaimed = new Map<string, string>();
    for (const [uid, sig] of theirs) if (!state.sigs.has(uid)) unclaimed.set(sig, uid);
    const renames = new Map<string, string>();
    for (const uid of state.order) {
      const match = theirs.has(uid) ? undefined : unclaimed.get(state.sigs.get(uid)!);
      if (match) { renames.set(uid, match); unclaimed.delete(state.sigs.get(uid)!); }
    }
    if (renames.size) await adoptUids(this.localId, renames);
    const base: SyncBase = { chapters: {}, order: '', meta: '' };
    for (const [uid, sig] of theirs) if (state.sigs.get(uid) === sig || [...renames.values()].includes(uid)) base.chapters[uid] = sig;
    await this.apply(all, base);
  }

  private async catchUp(): Promise<void> {
    const changes = await this.request<CollectionChanges>(`${this.link.id}/changes?since=${this.link.revision}`);
    if (changes.order) await this.apply(changes, this.link.base!);
    else this.report('synced');
  }

  private async apply(changes: CollectionChanges, base: SyncBase): Promise<void> {
    if (!changes.order || !changes.meta) return;
    const state = await syncState(this.localId);
    if (!state) { this.stop(); return; }
    const remote = (changes.chapters ?? []).map((chapter) => ({ uid: chapter.uid, sig: chapterSig(chapter) }));
    const plan = planMerge({ order: state.order, sigs: state.sigs, meta: state.metaSig }, base,
      { order: changes.order, chapters: remote, meta: metaSig(changes.meta) });
    const link: OnlineLink = { ...this.link, id: this.link.id, revision: Math.max(this.link.revision, changes.revision), base: plan.base };
    if (await applyOnlineChanges(this.localId, changes, plan, link)) this.link = link;
    else this.stop();
    document.dispatchEvent(new CustomEvent('prepcove:online-updated', { detail: { id: this.link.id, editor: changes.editor, updatedAt: changes.updatedAt } }));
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
    const rejected = new Set(changes.rejected ?? []);
    const sent: SyncBase = {
      chapters: { ...base.chapters, ...Object.fromEntries(upsert.filter((chapter) => !rejected.has(chapter.uid)).map((chapter) => [chapter.uid, state.sigs.get(chapter.uid)!])) },
      order, meta: metaChanged ? state.metaSig : base.meta,
    };
    await this.apply(changes, sent);
    this.report('synced');
  }

  private async listen(): Promise<void> {
    let failures = 0;
    while (!this.stopped) {
      try {
        const changes = await this.request<CollectionChanges>(`${this.link.id}/changes?since=${this.link.revision}&wait=1`);
        failures = 0;
        if (this.stopped) return;
        if (changes.order && changes.revision > this.link.revision) {
          await this.serial(async () => {
            if (changes.revision > this.link.revision) await this.apply(changes, this.link.base!);
          });
          this.report('synced');
        }
      } catch (error) {
        if (this.stopped) return;
        if ([401, 403, 404].includes(statusOf(error))) { this.failed(error); return; }
        this.report('offline');
        await wait(Math.min(30000, 2000 * ++failures));
      }
    }
  }
}

export function createLiveSync(request: Request, signedIn: () => boolean, report: (status: SyncStatus | null, detail?: string) => void) {
  let session: Session | null = null;

  async function attach(localId: string): Promise<void> {
    if (session?.localId === localId && !session.stopped) return;
    session?.stop();
    session = null;
    report(null);
    const link = await onlineLink(localId).catch(() => undefined);
    if (!link || !signedIn()) return;
    const next = new Session(localId, link, request, (status, detail) => { if (session === next) report(status, detail); });
    session = next;
    await next.start();
  }

  document.addEventListener('prepcove:collection-opened', (event) => void attach((event as CustomEvent<{ id: string }>).detail.id));
  document.addEventListener('prepcove:saved', (event) => {
    const id = (event as CustomEvent<{ id: string }>).detail?.id;
    if (session && !session.stopped && session.localId === id) session.schedule();
  });
  window.addEventListener('online', () => session?.schedule(0));
  document.addEventListener('visibilitychange', () => { if (document.hidden) void session?.flush(); });

  return {
    attach,
    refresh(localId: string) { session?.stop(); session = null; void attach(localId); },
    stop() { session?.stop(); session = null; report(null); },
    flush: async () => { if (session && !session.stopped) await Promise.race([session.flush(), wait(1500)]); },
    isLive: (localId: string) => session?.localId === localId && !session.stopped,
    onlineId: () => session && !session.stopped ? session.onlineId : null,
  };
}
