const DB_NAME = 'otoconte_storyboard_db';
const DB_VERSION = 1;
const STORE_NAME = 'project_storyboards';

function openStoryboardDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveProjectStoryboards(
  projectId: string,
  frames: Record<string, [string, string, string]>
): Promise<void> {
  const db = await openStoryboardDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(frames, projectId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadProjectStoryboards(
  projectId: string
): Promise<Record<string, [string, string, string]> | null> {
  const db = await openStoryboardDb();
  if (!db) return null;
  return new Promise<Record<string, [string, string, string]> | null>(
    (resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(projectId);
        req.onsuccess = () => {
          const res = req.result;
          resolve(
            res && typeof res === 'object'
              ? (res as Record<string, [string, string, string]>)
              : null
          );
        };
        req.onerror = () => resolve(null);
        tx.oncomplete = () => db.close();
        tx.onabort = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    }
  );
}

export async function deleteProjectStoryboards(
  projectId: string
): Promise<void> {
  const db = await openStoryboardDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(projectId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
