import { InjectionToken, Injectable, inject } from '@angular/core';

// These literals are shared with public/sw.js (ADR-31 §9, phase 3a).
export const SHARE_INBOX_DB = 'dream-stream-share-inbox';
export const SHARE_INBOX_STORE = 'shares';
export const SHARE_INBOX_VERSION = 1;
export const SHARE_INBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function idbError(error: DOMException | null): Error {
  return error instanceof Error
    ? error
    : new Error('IndexedDB operation failed');
}

export interface ShareInboxFile {
  readonly blob: Blob;
  readonly type: string;
  readonly size: number;
}

export interface ShareInboxRecord {
  readonly id: string;
  readonly createdAt: number;
  readonly files: readonly ShareInboxFile[];
  readonly dropped: number;
  readonly skipped: boolean;
}

/** Small injectable boundary; unit tests can use an in-memory implementation. */
export interface ShareInbox {
  readShare(id: string): Promise<ShareInboxRecord | null>;
  deleteShare(id: string): Promise<void>;
  pruneShares(): Promise<void>;
}

@Injectable({ providedIn: 'root' })
export class IndexedDbShareInbox implements ShareInbox {
  private async open(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return null;
    return new Promise((resolve) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(SHARE_INBOX_DB, SHARE_INBOX_VERSION);
      } catch {
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SHARE_INBOX_STORE)) {
          db.createObjectStore(SHARE_INBOX_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }

  async readShare(id: string): Promise<ShareInboxRecord | null> {
    const db = await this.open();
    if (!db) return null;
    try {
      const record = await new Promise<ShareInboxRecord | null>(
        (resolve, reject) => {
          const transaction = db.transaction(SHARE_INBOX_STORE, 'readonly');
          const request = transaction.objectStore(SHARE_INBOX_STORE).get(id);
          request.onsuccess = () =>
            resolve((request.result as ShareInboxRecord | undefined) ?? null);
          request.onerror = () => reject(idbError(request.error));
          transaction.onerror = () => reject(idbError(transaction.error));
          transaction.onabort = () => reject(idbError(transaction.error));
        },
      );
      if (record && record.createdAt < Date.now() - SHARE_INBOX_MAX_AGE_MS)
        return null;
      return record;
    } catch {
      return null;
    } finally {
      db.close();
    }
  }

  async deleteShare(id: string): Promise<void> {
    const db = await this.open();
    if (!db) return;
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(SHARE_INBOX_STORE, 'readwrite');
        transaction.objectStore(SHARE_INBOX_STORE).delete(id);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(idbError(transaction.error));
        transaction.onabort = () => reject(idbError(transaction.error));
      });
    } catch {
      // A blocked/private browser must not make the share view unusable.
    } finally {
      db.close();
    }
  }

  async pruneShares(): Promise<void> {
    const db = await this.open();
    if (!db) return;
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(SHARE_INBOX_STORE, 'readwrite');
        const store = transaction.objectStore(SHARE_INBOX_STORE);
        const request = store.getAll();
        request.onsuccess = () => {
          const cutoff = Date.now() - SHARE_INBOX_MAX_AGE_MS;
          for (const record of request.result as ShareInboxRecord[]) {
            if (record.createdAt < cutoff) store.delete(record.id);
          }
        };
        request.onerror = () => reject(idbError(request.error));
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(idbError(transaction.error));
        transaction.onabort = () => reject(idbError(transaction.error));
      });
    } catch {
      // Pruning is best-effort; the SW also prunes before each new share.
    } finally {
      db.close();
    }
  }
}

export const SHARE_INBOX = new InjectionToken<ShareInbox>('SHARE_INBOX', {
  providedIn: 'root',
  factory: () => inject(IndexedDbShareInbox),
});
