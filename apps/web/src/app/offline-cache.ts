import { Injectable } from '@angular/core';
import type { AuthResponse, Entry } from '@dream-stream/contracts';
import type { Stream } from './read-api';

/** Read-only copy of a stream as last confirmed by the server (ADR-24 §2). */
export interface CachedEntries {
  readonly entries: readonly Entry[];
  readonly savedAt: string;
}
export interface CachedStreams {
  readonly streams: readonly Stream[];
  readonly savedAt: string;
}

/**
 * Per-account read cache. Never stores passwords, cookies, CSRF values or
 * precondition tokens; the cache is never the base of a write. Exactly one
 * account owns the cache at a time: claiming it for another account wipes it.
 * Every method degrades to a no-op when IndexedDB is unavailable.
 */
@Injectable({ providedIn: 'root' })
export class OfflineCache {
  private static readonly dbName = 'dream-stream-offline';
  private static readonly version = 1;
  private opening: Promise<IDBDatabase | null> | null = null;

  private open(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    this.opening ??= new Promise((resolve) => {
      const failed = () => {
        // Allow a later attempt instead of disabling the cache until reload.
        this.opening = null;
        resolve(null);
      };
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(OfflineCache.dbName, OfflineCache.version);
      } catch {
        failed();
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const store of ['meta', 'streams', 'entries'])
          if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
      };
      request.onsuccess = () => {
        const db = request.result;
        // A newer app version upgrades the database: let it, and reopen later.
        db.onversionchange = () => {
          db.close();
          this.opening = null;
        };
        db.onclose = () => {
          this.opening = null;
        };
        resolve(db);
      };
      request.onerror = failed;
      request.onblocked = failed;
    });
    return this.opening;
  }

  private async run<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => IDBRequest<T> | void,
  ): Promise<T | undefined> {
    const db = await this.open();
    if (!db) return undefined;
    return new Promise((resolve) => {
      let tx: IDBTransaction;
      let request: IDBRequest<T> | void;
      try {
        tx = db.transaction(stores, mode);
        request = work(tx);
      } catch {
        resolve(undefined);
        return;
      }
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    });
  }

  private static entriesKey(accountId: string, streamId: string): string {
    return `${accountId}/${streamId}`;
  }

  /** Last server-confirmed account on this device, if any. */
  async owner(): Promise<AuthResponse | null> {
    const owner = await this.run<AuthResponse>(['meta'], 'readonly', (tx) =>
      tx.objectStore('meta').get('owner'),
    );
    return owner ?? null;
  }

  /**
   * Makes `account` the owner after a server-confirmed session. Another
   * account's data is removed in the same transaction before anything else is
   * written, so it can never be shown to this account.
   */
  async claim(account: AuthResponse): Promise<void> {
    await this.run(['meta', 'streams', 'entries'], 'readwrite', (tx) => {
      const meta = tx.objectStore('meta');
      const read = meta.get('owner');
      read.onsuccess = () => {
        const previous = read.result as AuthResponse | undefined;
        if (previous && previous.accountId !== account.accountId) {
          tx.objectStore('streams').clear();
          tx.objectStore('entries').clear();
        }
        meta.put(account, 'owner');
      };
    });
  }

  /**
   * Writes only while `accountId` still owns the cache, checked in the same
   * transaction: a late response after logout or an account switch is dropped.
   */
  private async putOwned(
    accountId: string,
    store: 'streams' | 'entries',
    key: string,
    value: unknown,
  ): Promise<void> {
    await this.run(['meta', store], 'readwrite', (tx) => {
      const read = tx.objectStore('meta').get('owner');
      read.onsuccess = () => {
        const owner = read.result as AuthResponse | undefined;
        if (owner?.accountId === accountId)
          tx.objectStore(store).put(value, key);
      };
    });
  }

  async saveStreams(
    accountId: string,
    streams: readonly Stream[],
  ): Promise<void> {
    const value: CachedStreams = { streams, savedAt: new Date().toISOString() };
    await this.putOwned(accountId, 'streams', accountId, value);
  }

  async readStreams(accountId: string): Promise<CachedStreams | null> {
    return (
      (await this.run<CachedStreams>(['streams'], 'readonly', (tx) =>
        tx.objectStore('streams').get(accountId),
      )) ?? null
    );
  }

  async saveEntries(
    accountId: string,
    streamId: string,
    entries: readonly Entry[],
  ): Promise<void> {
    const value: CachedEntries = { entries, savedAt: new Date().toISOString() };
    await this.putOwned(
      accountId,
      'entries',
      OfflineCache.entriesKey(accountId, streamId),
      value,
    );
  }

  async readEntries(
    accountId: string,
    streamId: string,
  ): Promise<CachedEntries | null> {
    return (
      (await this.run<CachedEntries>(['entries'], 'readonly', (tx) =>
        tx
          .objectStore('entries')
          .get(OfflineCache.entriesKey(accountId, streamId)),
      )) ?? null
    );
  }

  /** Forgets one stream and its entries, e.g. after the server answered 403. */
  async removeStream(accountId: string, streamId: string): Promise<void> {
    await this.run(['streams', 'entries'], 'readwrite', (tx) => {
      tx.objectStore('entries').delete(
        OfflineCache.entriesKey(accountId, streamId),
      );
      const lists = tx.objectStore('streams');
      const read = lists.get(accountId);
      read.onsuccess = () => {
        const cached = read.result as CachedStreams | undefined;
        if (cached)
          lists.put(
            {
              ...cached,
              streams: cached.streams.filter((s) => s.streamId !== streamId),
            },
            accountId,
          );
      };
    });
  }

  /** Removes everything (logout). */
  async wipe(): Promise<void> {
    await this.run(['meta', 'streams', 'entries'], 'readwrite', (tx) => {
      for (const store of ['meta', 'streams', 'entries'])
        tx.objectStore(store).clear();
    });
  }
}
