export interface StoredSourceMeta {
  addedAt: number;
}

export interface StoredWorkspace {
  id: string;
  openedAt?: number;
  pinned?: boolean;
}

const GUEST_DB = 'pgnreader-local';
const VERSION = 3;
const DB = 'pgnreader-local';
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
  const meta: StoredSourceMeta = { addedAt: Date.now() };
  const tx = db.transaction([SOURCES, META], 'readwrite');
  tx.objectStore(SOURCES).put({ id, data });
  tx.objectStore(META).put(meta);
  await done(tx);
  db.close();
  return id;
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
