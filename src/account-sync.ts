import { setOnlineLink } from './main.js';
import type { SharedCollection } from './sharing-types.js';
import { listWorkspaces, storeWorkspace } from './storage.js';

export async function editableCopy(shared: SharedCollection, owner = shared.owner): Promise<string> {
  const { collection, snapshot } = shared;
  const workspaces = await listWorkspaces();
  const found = workspaces.find((workspace) => workspace.online?.id === collection.id) ??
    workspaces.find((workspace) => shared.localId && workspace.id === shared.localId && !workspace.online);
  if (found) {
    if (found.online?.id !== collection.id) await setOnlineLink(found.id, { id: collection.id, revision: 0 });
    return found.id;
  }
  const id = crypto.randomUUID();
  const now = Date.now();
  await storeWorkspace({
    id, name: snapshot.name || collection.title, groups: snapshot.groups ?? [], side: snapshot.side, coverColour: snapshot.coverColour,
    chapters: snapshot.chapters.map((chapter) => ({ uid: chapter.uid, title: chapter.title, subtitle: chapter.subtitle, group: chapter.group, side: chapter.side, pgn: chapter.pgn })),
    currentIndex: 0, createdAt: now, updatedAt: now, online: { id: collection.id, revision: 0 },
  });
  return id;
}
