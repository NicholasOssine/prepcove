export interface StoredSourceMeta {
  id: string;
  name: string;
  size: number;
  addedAt: number;
}

export interface StoredChapter {
  uid?: string;
  title: string;
  subtitle: string;
  group?: string;
  sourceId?: string;
  entryIndex?: number;
  pgn?: string;
  side?: 'white' | 'black';
}

export interface StoredWorkspace {
  id: string;
  name?: string;
  groups?: string[];
  side?: 'white' | 'black';
  chapters: StoredChapter[];
  currentIndex: number;
  createdAt?: number;
  updatedAt?: number;
  openedAt?: number;
  pinned?: boolean;
  coverColour?: number;
  tags?: string[];
  openings?: string[];
  attribution?: { collectionId: string; author: string; title: string; revision: number };
  online?: OnlineLink;
}

export interface OnlineLink {
  id: string;
  revision: number;
  owner?: boolean;
  base?: { chapters: Record<string, string>; order: string; meta: string };
}

export interface DeletedWorkspace extends StoredWorkspace {
  deletedAt: number;
}

const GUEST_DB = 'pgnreader-local';
const VERSION = 3;
const PROFILE_KEY = 'prepcove-profile';
const savedProfile = (): string => { try { return localStorage.getItem(PROFILE_KEY) ?? ''; } catch { return ''; } };
const databaseFor = (profile: string) => profile ? `${GUEST_DB}:${profile}` : GUEST_DB;
let DB = databaseFor(savedProfile());
const SOURCES = 'sources';
const META = 'source-meta';
const WORKSPACES = 'workspaces';
const TRASH = 'workspace-trash';
const REVIEWS = 'training-reviews';

const request = <T>(r: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

const database = (name = DB): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const r = indexedDB.open(name, VERSION);
  r.onupgradeneeded = () => {
    const db = r.result;
    if (!db.objectStoreNames.contains(SOURCES)) db.createObjectStore(SOURCES, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(WORKSPACES)) db.createObjectStore(WORKSPACES, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(TRASH)) db.createObjectStore(TRASH, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(REVIEWS)) db.createObjectStore(REVIEWS);
  };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

const done = (tx: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
});

export async function storeSource(name: string, data: ArrayBuffer): Promise<string> {
  const db = await database();
  const id = crypto.randomUUID();
  const meta: StoredSourceMeta = { id, name, size: data.byteLength, addedAt: Date.now() };
  const tx = db.transaction([SOURCES, META], 'readwrite');
  tx.objectStore(SOURCES).put({ id, data });
  tx.objectStore(META).put(meta);
  await done(tx);
  db.close();
  return id;
}

export async function storeImportedCollection(
  workspace: StoredWorkspace,
  sources: (StoredSourceMeta & { data: ArrayBuffer })[],
): Promise<void> {
  const db = await database();
  try {
    const tx = db.transaction([WORKSPACES, SOURCES, META], 'readwrite');
    const complete = done(tx);
    for (const { data, ...meta } of sources) {
      tx.objectStore(SOURCES).add({ id: meta.id, data });
      tx.objectStore(META).add(meta);
    }
    tx.objectStore(WORKSPACES).add(workspace);
    await complete;
  } finally { db.close(); }
}

export async function getSource(id: string): Promise<ArrayBuffer | undefined> {
  const db = await database();
  const tx = db.transaction(SOURCES, 'readonly');
  const row = await request<{ id: string; data: ArrayBuffer } | undefined>(tx.objectStore(SOURCES).get(id));
  db.close();
  return row?.data;
}

export async function listSources(): Promise<StoredSourceMeta[]> {
  const db = await database();
  const tx = db.transaction(META, 'readonly');
  const rows = await request<StoredSourceMeta[]>(tx.objectStore(META).getAll());
  db.close();
  return rows.sort((a, b) => b.addedAt - a.addedAt);
}

export async function removeSource(id: string): Promise<void> {
  const db = await database();
  const tx = db.transaction([SOURCES, META], 'readwrite');
  tx.objectStore(SOURCES).delete(id);
  tx.objectStore(META).delete(id);
  await done(tx);
  db.close();
}

export async function loadWorkspace(id = 'current'): Promise<StoredWorkspace | undefined> {
  const db = await database();
  const tx = db.transaction(WORKSPACES, 'readonly');
  const row = await request<StoredWorkspace | undefined>(tx.objectStore(WORKSPACES).get(id));
  db.close();
  return row;
}

export async function listWorkspaces(): Promise<StoredWorkspace[]> {
  const db = await database();
  const tx = db.transaction(WORKSPACES, 'readonly');
  const rows = await request<StoredWorkspace[]>(tx.objectStore(WORKSPACES).getAll());
  db.close();
  return rows.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export async function storeWorkspace(workspace: StoredWorkspace, preserveLibraryMetadata = false): Promise<void> {
  const db = await database();
  try {
    const tx = db.transaction(WORKSPACES, 'readwrite');
    const complete = done(tx);
    const store = tx.objectStore(WORKSPACES);
    const previous = preserveLibraryMetadata ? await request<StoredWorkspace | undefined>(store.get(workspace.id)) : undefined;
    store.put(previous ? { ...workspace, openedAt: previous.openedAt, pinned: previous.pinned } : workspace);
    await complete;
  } finally { db.close(); }
}

export async function markWorkspaceOpened(id: string): Promise<void> {
  const db = await database();
  try {
    const tx = db.transaction(WORKSPACES, 'readwrite');
    const complete = done(tx);
    const store = tx.objectStore(WORKSPACES);
    const row = await request<StoredWorkspace | undefined>(store.get(id));
    if (row) store.put({ ...row, openedAt: Date.now() });
    await complete;
  } finally { db.close(); }
}

export async function readLibraryBackup(): Promise<{ workspaces: StoredWorkspace[]; sources: (StoredSourceMeta & { data: ArrayBuffer })[] }> {
  const db = await database();
  try {
    const tx = db.transaction([WORKSPACES, SOURCES, META], 'readonly');
    const complete = done(tx);
    const [workspaces, blobs, metadata] = await Promise.all([
      request<StoredWorkspace[]>(tx.objectStore(WORKSPACES).getAll()),
      request<{ id: string; data: ArrayBuffer }[]>(tx.objectStore(SOURCES).getAll()),
      request<StoredSourceMeta[]>(tx.objectStore(META).getAll()),
    ]);
    await complete;
    const data = new Map(blobs.map((blob) => [blob.id, blob.data]));
    const sources = metadata.filter((meta) => data.has(meta.id)).map((meta) => ({ ...meta, data: data.get(meta.id)! }));
    return { workspaces, sources };
  } finally { db.close(); }
}

export async function restoreLibraryBackup(workspaces: StoredWorkspace[], sources: (StoredSourceMeta & { data: ArrayBuffer })[],
  reviews: [string, { due: number; interval: number }][] = []): Promise<void> {
  const db = await database();
  try {
    const tx = db.transaction([WORKSPACES, SOURCES, META, REVIEWS], 'readwrite');
    const complete = done(tx);
    const sourceIds = new Map<string, string>();
    for (const source of sources) {
      const id = crypto.randomUUID();
      sourceIds.set(source.id, id);
      const { data, ...meta } = source;
      tx.objectStore(SOURCES).add({ id, data });
      tx.objectStore(META).add({ ...meta, id });
    }
    for (const workspace of workspaces) {
      const chapters = workspace.chapters.map((chapter) => ({
        ...chapter, sourceId: chapter.sourceId ? sourceIds.get(chapter.sourceId) : undefined,
      }));
      tx.objectStore(WORKSPACES).add({ ...workspace, chapters, id: crypto.randomUUID() });
    }
    const reviewStore = tx.objectStore(REVIEWS);
    for (const [key, review] of reviews) {
      const existing = reviewStore.get(key);
      existing.onsuccess = () => { if (existing.result === undefined) reviewStore.add(review, key); };
    }
    await complete;
  } finally { db.close(); }
}

export async function loadTrainingReviews(): Promise<Map<string, { due: number; interval: number }>> {
  const db = await database();
  try {
    const tx = db.transaction(REVIEWS, 'readonly');
    const store = tx.objectStore(REVIEWS);
    const [keys, rows] = await Promise.all([
      request<IDBValidKey[]>(store.getAllKeys()),
      request<{ due: number; interval: number }[]>(store.getAll()),
    ]);
    return new Map(keys.map((key, index) => [String(key), rows[index]]));
  } finally { db.close(); }
}

export async function storeTrainingReview(key: string, review: { due: number; interval: number }): Promise<void> {
  const db = await database();
  try {
    const tx = db.transaction(REVIEWS, 'readwrite');
    tx.objectStore(REVIEWS).put(review, key);
    await done(tx);
  } finally { db.close(); }
}

export async function removeWorkspace(id: string): Promise<void> {
  const db = await database();
  const tx = db.transaction(WORKSPACES, 'readwrite');
  tx.objectStore(WORKSPACES).delete(id);
  await done(tx);
  db.close();
}

export async function trashWorkspace(id: string): Promise<void> {
  const db = await database();
  const tx = db.transaction([WORKSPACES, TRASH], 'readwrite');
  const workspace = await request<StoredWorkspace | undefined>(tx.objectStore(WORKSPACES).get(id));
  if (workspace) {
    tx.objectStore(TRASH).put({ ...workspace, deletedAt: Date.now() } satisfies DeletedWorkspace);
    tx.objectStore(WORKSPACES).delete(id);
  }
  await done(tx);
  db.close();
}

export const TRASH_DAYS = 30;

export async function listDeletedWorkspaces(now = Date.now()): Promise<DeletedWorkspace[]> {
  const db = await database();
  const tx = db.transaction(TRASH, 'readwrite');
  const store = tx.objectStore(TRASH);
  const rows = await request<DeletedWorkspace[]>(store.getAll());
  const kept = rows.filter((row) => now - row.deletedAt < TRASH_DAYS * 86_400_000);
  for (const row of rows) if (!kept.includes(row)) store.delete(row.id);
  await done(tx);
  db.close();
  return kept.sort((a, b) => b.deletedAt - a.deletedAt);
}

export async function emptyTrash(): Promise<void> {
  const db = await database();
  const tx = db.transaction(TRASH, 'readwrite');
  tx.objectStore(TRASH).clear();
  await done(tx);
  db.close();
}

export async function restoreDeletedWorkspace(id: string): Promise<void> {
  const db = await database();
  const tx = db.transaction([WORKSPACES, TRASH], 'readwrite');
  const deleted = await request<DeletedWorkspace | undefined>(tx.objectStore(TRASH).get(id));
  if (deleted) {
    const { deletedAt: _deletedAt, ...workspace } = deleted;
    tx.objectStore(WORKSPACES).put({ ...workspace, updatedAt: Date.now() });
    tx.objectStore(TRASH).delete(id);
  }
  await done(tx);
  db.close();
}

export async function permanentlyRemoveWorkspace(id: string): Promise<void> {
  const db = await database();
  const tx = db.transaction(TRASH, 'readwrite');
  tx.objectStore(TRASH).delete(id);
  await done(tx);
  db.close();
}

const STORES = [SOURCES, META, WORKSPACES, TRASH, REVIEWS];

export async function useProfile(profile: string): Promise<'same' | 'moved' | 'switched'> {
  if (profile === savedProfile()) return 'same';
  let moved = false;
  if (profile) {
    const [guest, own] = await Promise.all([database(GUEST_DB), database(databaseFor(profile))]);
    try {
      const ownCount = await request(own.transaction(WORKSPACES).objectStore(WORKSPACES).count());
      const guestCount = await request(guest.transaction(WORKSPACES).objectStore(WORKSPACES).count());
      if (!ownCount && guestCount) {
        const read = guest.transaction(STORES);
        const contents = await Promise.all(STORES.map(async (name) => {
          const store = read.objectStore(name);
          const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
          return { name, keys, values };
        }));
        const write = own.transaction(STORES, 'readwrite');
        for (const { name, keys, values } of contents) {
          const store = write.objectStore(name);
          values.forEach((value, index) => { if (store.keyPath) store.put(value); else store.put(value, keys[index]); });
        }
        await done(write);
        const clear = guest.transaction(STORES, 'readwrite');
        for (const name of STORES) clear.objectStore(name).clear();
        await done(clear);
        moved = true;
      }
    } finally { guest.close(); own.close(); }
  }
  try {
    if (profile) localStorage.setItem(PROFILE_KEY, profile); else localStorage.removeItem(PROFILE_KEY);
  } catch {}
  DB = databaseFor(profile);
  return moved ? 'moved' : 'switched';
}

export async function removeProfile(profile: string): Promise<void> {
  try { localStorage.removeItem(PROFILE_KEY); } catch { }
  DB = GUEST_DB;
  if (!profile) return;
  await new Promise<void>((resolve) => {
    const r = indexedDB.deleteDatabase(databaseFor(profile));
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
}
