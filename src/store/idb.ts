const DB = 'pgnreader';
const STORE = 'files';

const open = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
};

export interface CachedFile { name: string; bytes: ArrayBuffer }

export const putFile = async (name: string, bytes: ArrayBuffer): Promise<void> => {
  await tx('readwrite', (s) => s.put({ name, bytes }, 'last')).catch(() => undefined);
};

export const lastFile = async (): Promise<CachedFile | undefined> => {
  try {
    return (await tx<CachedFile | undefined>('readonly', (s) => s.get('last'))) ?? undefined;
  } catch {
    return undefined;
  }
};
