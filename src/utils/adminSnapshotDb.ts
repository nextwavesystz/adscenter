const ADMIN_IDB_NAME = 'adscenter_admin_cache_v1';
const ADMIN_IDB_STORE = 'snapshots';
const ADMIN_IDB_VERSION = 1;
const LEGACY_LOCAL_PREFIX = 'adscenter:admin_snapshot_v3:';

let dbPromise: Promise<IDBDatabase | null> | null = null;
let legacyCleaned = false;

export function clearLegacyAdminLocalSnapshots(): void {
  if (legacyCleaned || typeof window === 'undefined') return;
  legacyCleaned = true;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(LEGACY_LOCAL_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors cleanly
  }
}

function openSnapshotDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(ADMIN_IDB_NAME, ADMIN_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ADMIN_IDB_STORE)) {
          db.createObjectStore(ADMIN_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => resolve(null);
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export async function idbGetAdminSnapshot<T>(uid: string): Promise<T | null> {
  const db = await openSnapshotDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(ADMIN_IDB_STORE, 'readonly');
      const store = tx.objectStore(ADMIN_IDB_STORE);
      const req = store.get(uid);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSetAdminSnapshot<T>(uid: string, value: T): Promise<void> {
  clearLegacyAdminLocalSnapshots();
  const db = await openSnapshotDb();
  if (!db) return;
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(ADMIN_IDB_STORE, 'readwrite');
      const store = tx.objectStore(ADMIN_IDB_STORE);
      store.put(value, uid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
