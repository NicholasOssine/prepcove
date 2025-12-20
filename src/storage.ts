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
