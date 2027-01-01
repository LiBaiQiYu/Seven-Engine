export const CACHE_SCHEMA_VERSION = 'sw-bake-v1';
const DB_NAME = 'seven-world-baked-assets';
const STORE_NAME = 'blobs';
const IDB_TIMEOUT_MS = 1500;

function withTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), IDB_TIMEOUT_MS);
    promise.then(
      (value) => {
        if (timer !== undefined) clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (timer !== undefined) clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * Resilient version-keyed IndexedDB binary blob cache for procedural textures and baked IBL.
 * Gracefully degrades to a silent no-op in Node/Vitest, private browsing, or quota exhaustion.
 */
export class TexCacheDb {
  private db: IDBDatabase | null = null;
  private openPromise: Promise<boolean> | null = null;

  public isOpen(): boolean {
    return this.db !== null;
  }

  public open(): Promise<boolean> {
    if (this.db) return Promise.resolve(true);
    if (this.openPromise) return this.openPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(false);
    }
    const raw = new Promise<boolean>((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => {
          this.db = req.result;
          this.db.onversionchange = () => {
            this.db?.close();
            this.db = null;
          };
          resolve(true);
        };
        req.onerror = () => resolve(false);
        req.onblocked = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
    this.openPromise = withTimeout(raw, false);
    return this.openPromise;
  }

  public async get<T>(key: string): Promise<T | null> {
    if (!this.db) return null;
    const fullKey = `${CACHE_SCHEMA_VERSION}|${key}`;
    const db = this.db;
    const raw = new Promise<T | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(fullKey);
        req.onsuccess = () => {
          const val: unknown = req.result;
          resolve(val !== undefined ? (val as T) : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return withTimeout(raw, null);
  }

  public async put(key: string, value: unknown): Promise<void> {
    if (!this.db) return;
    const fullKey = `${CACHE_SCHEMA_VERSION}|${key}`;
    const db = this.db;
    const raw = new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(value, fullKey);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    await withTimeout(raw, undefined);
  }

  public close(): void {
    try {
      this.db?.close();
    } catch {
      // Ignore close errors.
    }
    this.db = null;
    this.openPromise = null;
  }
}
