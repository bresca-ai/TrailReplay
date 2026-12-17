const DB_NAME = 'trailreplay-autosave';
const DB_VERSION = 1;
const STORE_NAME = 'drafts';
const LATEST_KEY = 'latest';

export interface SavedProjectDraft {
  blob: Blob;
  savedAt: number;
  trackCount: number;
  pictureCount: number;
}

function openDraftDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveProjectDraft(
  blob: Blob,
  metadata: { savedAt?: number; trackCount?: number; pictureCount?: number } = {},
): Promise<boolean> {
  const db = await openDraftDb();
  if (!db) return false;
  const record: SavedProjectDraft = {
    blob,
    savedAt: metadata.savedAt ?? Date.now(),
    trackCount: metadata.trackCount ?? 0,
    pictureCount: metadata.pictureCount ?? 0,
  };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, LATEST_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadProjectDraft(): Promise<SavedProjectDraft | null> {
  const db = await openDraftDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(LATEST_KEY);
      req.onsuccess = () => {
        db.close();
        const result = req.result as SavedProjectDraft | undefined;
        resolve(result && result.blob ? result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function clearProjectDraft(): Promise<void> {
  const db = await openDraftDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(LATEST_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
