import { setOnlineLink, storedSnapshot } from './main.js';
import type { CollectionChanges, CollectionSummary, SharedCollection } from './sharing-types.js';
import { metaSig, type SyncMeta } from './sync-sig.js';
import { listDeletedWorkspaces, listWorkspaces, removeWorkspace, storeWorkspace, trashWorkspace } from './storage.js';

type Request = <T>(path: string, body?: object) => Promise<T>;
const statusOf = (error: unknown) => (error as { status?: number }).status ?? 0;

export async function editableCopy(shared: SharedCollection, owner = shared.owner): Promise<string> {
  const { collection, snapshot } = shared;
  const workspaces = await listWorkspaces();
  const found = workspaces.find((workspace) => workspace.online?.id === collection.id) ??
    workspaces.find((workspace) => shared.localId && workspace.id === shared.localId && !workspace.online);
  if (found) {
    if (found.online?.id !== collection.id) await setOnlineLink(found.id, { id: collection.id, revision: 0, owner });
    return found.id;
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  await storeWorkspace({
    id, name: snapshot.name || collection.title, groups: snapshot.groups ?? [], side: snapshot.side, coverColour: snapshot.coverColour,
    ...(snapshot.tags ? { tags: snapshot.tags } : {}), ...(snapshot.openings ? { openings: snapshot.openings } : {}),
    chapters: snapshot.chapters.map((chapter) => ({ uid: chapter.uid, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group, side: chapter.side, pgn: chapter.pgn })),
    currentIndex: 0, createdAt: now, updatedAt: now, online: { id: collection.id, revision: 0, owner },
  });
  return id;
}

export function createAccountSync(request: Request, isOpen: (id: string) => boolean, changed: () => void, closed: (id: string) => void, isLive: (id: string) => boolean) {
  let running: Promise<void> | null = null;
  let again = false;
  let timer = 0;
  const refused = new Set<string>();

  async function pass(): Promise<void> {
    const [{ collections }, workspaces, trashed] = await Promise.all([
      request<{ collections: CollectionSummary[] }>('mine'), listWorkspaces(), listDeletedWorkspaces(),
    ]);
    if (collections.some((collection) => !collection.role)) return;
    const yours = new Map(collections.filter((collection) => collection.role !== 'favourite').map((collection) => [collection.id, collection]));
    const binned = new Set(trashed.map((workspace) => workspace.online?.id).filter(Boolean));
    let touched = false;

    for (const workspace of workspaces) {
      const link = workspace.online;
      if (!link || yours.has(link.id)) continue;
      try { await request(link.id); continue; } catch (error) { if (![403, 404].includes(statusOf(error))) continue; }
      if (link.owner !== false) {
        await trashWorkspace(workspace.id);
        if (isOpen(workspace.id)) closed(workspace.id);
      }
      else await setOnlineLink(workspace.id, undefined);
      touched = true;
    }

    for (const workspace of workspaces) {
      const link = workspace.online;
      const online = link && yours.get(link.id);
      if (!link?.base || !online || isLive(workspace.id)) continue;
      const meta: SyncMeta = {
        name: workspace.name || online.title, groups: workspace.groups ?? [], coverColour: workspace.coverColour,
        ...(workspace.side ? { side: workspace.side } : {}), tags: workspace.tags ?? [], openings: workspace.openings ?? [],
      };
      const sig = metaSig(meta);
      if (sig === link.base.meta) continue;
      try {
        const now = await request<CollectionChanges>(`${link.id}/changes?since=${online.revision - 1}`);
        const theirs = now.meta ? metaSig(now.meta) : '';
        if (theirs !== sig && theirs !== link.base.meta) continue;
        if (theirs !== sig) await request(link.id + '/patch', { since: now.revision, meta });
        const latest = (await listWorkspaces()).find((other) => other.id === workspace.id)?.online;
        if (latest?.base && latest.id === link.id && !isLive(workspace.id)) await setOnlineLink(workspace.id, { ...latest, base: { ...latest.base, meta: sig } });
        touched = true;
      } catch { }
    }

    let added = 0;
    const here = new Set(workspaces.map((workspace) => workspace.online?.id).filter(Boolean));
    for (const collection of yours.values()) {
      if (here.has(collection.id) || binned.has(collection.id)) continue;
      try {
        const shared = await request<SharedCollection>(collection.id);
        await editableCopy(shared, collection.role === 'owner');
        added++;
      } catch {}
    }
    if (added) {
      touched = true;
      const blank = workspaces.find((workspace) => workspace.id === 'current' && !workspace.online && !workspace.chapters.length);
      if (blank && !isOpen(blank.id)) await removeWorkspace(blank.id);
    }

    const current = await listWorkspaces();
    for (const workspace of current) {
      if (workspace.online || refused.has(workspace.id) || !workspace.chapters.length) continue;
      try {
        const snapshot = await storedSnapshot(workspace.id);
        if (!snapshot?.chapters.length) continue;
        const side = snapshot.chapters.some((chapter) => chapter.side) ? 'both' : snapshot.side;
        const { collection } = await request<{ collection: CollectionSummary }>('publish', {
          localId: workspace.id, snapshot, side, revision: 0, visibility: 'private', allowCopy: true,
        });
        await setOnlineLink(workspace.id, { id: collection.id, revision: collection.revision, owner: true });
        document.dispatchEvent(new CustomEvent('prepcove:online-linked', { detail: { id: workspace.id } }));
        touched = true;
      } catch (error) {
        if (statusOf(error) && statusOf(error) < 500) refused.add(workspace.id);
      }
    }
    if (touched) changed();
  }

  function run(): Promise<void> {
    if (running) { again = true; return running; }
    running = pass().catch(() => undefined).finally(() => {
      running = null;
      if (again) { again = false; void run(); }
    });
    return running;
  }

  return {
    run,
    soon() { window.clearTimeout(timer); timer = window.setTimeout(() => void run(), 3000); },
    async forget(workspace: { online?: { id: string; owner?: boolean } }): Promise<void> {
      const link = workspace.online;
      if (!link) return;
      try { await request(link.id + (link.owner === false ? '/leave' : '/unshare'), {}); } catch {}
    },
  };
}
