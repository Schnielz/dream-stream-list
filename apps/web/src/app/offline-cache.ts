import { Injectable, signal } from '@angular/core';
import type {
  AuthResponse,
  Entry,
  FolderState,
  OnlineCommand,
  ImageIndexResponse,
  StreamIcon,
  StreamPreview,
} from '@dream-stream/contracts';
import type { Stream } from './read-api';
import {
  NO_FOREIGN_CREATORS,
  serializeForeignCreators,
  type ForeignCreators,
} from './entry-creators';

/** Read-only copy of a stream as last confirmed by the server (ADR-24 §2). */
export interface CachedEntries {
  readonly entries: readonly Entry[];
  readonly savedAt: string;
  /**
   * #232: entry ID → username of entries other accounts added. Missing in
   * copies saved before (nothing marked until the next fresh read).
   */
  readonly creators?: Readonly<Record<string, string>>;
  /**
   * #237: own username, only in copies of an answer with creators. Missing
   * (older copies or servers): own entries show no name.
   */
  readonly ownName?: string;
}
export interface CachedStreams {
  readonly streams: readonly Stream[];
  readonly savedAt: string;
}
/**
 * ADR-36 (#283 part 2): the last-known folder state of one account, kept
 * offline so the folder view survives a reload without a connection.
 * Older caches simply lack this record (`readFolderState` then answers
 * `null`); nothing reads it as a stream or entry.
 */
export interface CachedFolderState {
  readonly state: FolderState;
  readonly savedAt: string;
}
/** ADR-40 (#284): the account's last-known archived stream IDs. */
export interface CachedArchivedStreams {
  readonly streamIds: readonly string[];
  readonly savedAt: string;
}
/** ADR-44 (#391): the account's last-known pinned stream IDs. */
export interface CachedPinnedStreams {
  readonly streamIds: readonly string[];
  readonly savedAt: string;
}
/** ADR-46 (#432): stream IDs whose open count the account hides. */
export interface CachedHiddenOpenCounts {
  readonly streamIds: readonly string[];
  readonly savedAt: string;
}
/** ADR-45 (#420): the account's last-known stream previews. */
export interface CachedStreamPreviews {
  readonly previews: readonly StreamPreview[];
  readonly savedAt: string;
}
/**
 * ADR-38 (#282 PR 1): the last-known shared stream icons of one account,
 * kept offline so the icon shows without a connection (§4 "online
 * first": only writes are disabled offline, reads still use the cache).
 * Older caches simply lack this record (`readStreamIcons` then answers
 * `null`). ADR-38 §7 (#282 PR 2): `thumbs` holds the `thumb` blob of
 * every icon image, keyed by `streamId`; a cache saved before this
 * change simply lacks the field (no IndexedDB version bump, read as
 * `undefined`).
 */
export interface CachedStreamIconThumb {
  readonly streamId: string;
  readonly imageId: string;
  readonly blob: Blob;
}
export interface CachedStreamIcons {
  readonly icons: readonly StreamIcon[];
  readonly savedAt: string;
  readonly thumbs?: readonly CachedStreamIconThumb[];
}

/** Format version of queued items; items of another version are never sent. */
export const OUTBOX_FORMAT = 1;

/** A queued change (ADR-24 §3). Only create and check are ever queued. */
export type OutboxItem = {
  readonly seq?: number;
  readonly v: number;
  readonly accountId: string;
  readonly streamId: string;
  readonly createdAt: string;
  /** `pending`: never sent. `inflight`: operationId stored, outcome open. */
  readonly phase: 'pending' | 'inflight';
  readonly operationId?: string;
} & (
  | {
      readonly kind: 'create';
      readonly command: Extract<OnlineCommand, { kind: 'create' }>;
    }
  | {
      readonly kind: 'check';
      readonly entryId: string;
      /** Text when it was ticked; a different server text means conflict. */
      readonly text: string;
      readonly from: boolean;
      readonly to: boolean;
    }
);

/** A queued change the server state did not allow; shown until dismissed. */
export interface OutboxNotice {
  readonly id?: number;
  readonly accountId: string;
  readonly streamId: string;
  readonly text: string;
  readonly reason: string;
  /** Present for rejected creations, so the user can add them again. */
  readonly command?: Extract<OnlineCommand, { kind: 'create' }>;
  /**
   * ADR-30 §7: sent, but access ended before the outcome was known; shown
   * under „Ausgang unklar“, never with „add again“.
   */
  readonly unclear?: true;
}

/**
 * Per-account read cache. Never stores passwords, cookies, CSRF values or
 * precondition tokens; the cache is never the base of a write. Exactly one
 * account owns the cache at a time: claiming it for another account wipes it.
 * Cache methods degrade to no-ops when IndexedDB is unavailable. Transfer
 * recovery methods instead report failures so callers can fail closed.
 */
const ALL_STORES = [
  'meta',
  'streams',
  'folders',
  'archivedStreams',
  'pinnedStreams',
  'hiddenOpenCounts',
  'streamPreviews',
  'streamIcons',
  'entries',
  'outbox',
  'notices',
  'imageIndexes',
  'thumbnails',
];
/** Durable recovery metadata; contains no entry text or authorization tokens. */
export interface TransferFence {
  readonly accountId: string;
  readonly operationId: string;
  readonly sourceStreamId: string;
  readonly targetStreamIds: readonly string[];
  readonly outcome?: 'applied' | 'cancelled';
}

export interface CacheTicket {
  readonly accountId: string;
  readonly streamId: string;
  readonly incarnation: string;
  readonly epoch: number;
}
interface CacheClock {
  readonly incarnation: string;
  readonly epoch: number;
}

export const THUMBNAIL_BUDGET = 50_000_000;
interface CachedThumbnail {
  accountId: string;
  streamId: string;
  imageId: string;
  blob: Blob;
  savedAt: number;
}

@Injectable({ providedIn: 'root' })
export class OfflineCache {
  private static readonly dbName = 'dream-stream-offline';
  private static readonly version = 11;
  private opening: Promise<IDBDatabase | null> | null = null;

  /** Notifications accelerate invalidation; transactions enforce correctness. */
  readonly changes = signal(0);
  private readonly channel =
    typeof BroadcastChannel === 'undefined'
      ? null
      : new BroadcastChannel('dream-stream-transfer-cache');
  private readonly resume = () => {
    if (document.visibilityState === 'visible')
      this.changes.update((n) => n + 1);
  };
  constructor() {
    if (this.channel)
      this.channel.onmessage = () => this.changes.update((n) => n + 1);
    window.addEventListener('focus', this.resume);
    document.addEventListener('visibilitychange', this.resume);
  }
  ngOnDestroy(): void {
    this.channel?.close();
    window.removeEventListener('focus', this.resume);
    document.removeEventListener('visibilitychange', this.resume);
  }
  private announce(): void {
    this.changes.update((n) => n + 1);
    this.channel?.postMessage('changed');
  }
  private advanceClock(tx: IDBTransaction): void {
    const store = tx.objectStore('transferClock');
    const read = store.get('clock');
    read.onsuccess = () => {
      const clock = read.result as CacheClock;
      store.put({ ...clock, epoch: clock.epoch + 1 }, 'clock');
    };
  }

  private open(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (this.opening) return this.opening;
    const opening = new Promise<IDBDatabase | null>((resolve) => {
      let abandoned = false;
      const failed = () => {
        abandoned = true;
        queueMicrotask(() => {
          if (this.opening === opening) this.opening = null;
        });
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
        for (const store of [
          'meta',
          'streams',
          'entries',
          'imageIndexes',
          'thumbnails',
        ])
          if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
        // Version 6 (ADR-36, #283 part 2): the account's folder state.
        if (!db.objectStoreNames.contains('folders'))
          db.createObjectStore('folders');
        // Version 7 (ADR-38, #282 PR 1): the account's shared stream icons.
        if (!db.objectStoreNames.contains('streamIcons'))
          db.createObjectStore('streamIcons');
        // Version 8 (ADR-40, #284): the account's archived streams.
        if (!db.objectStoreNames.contains('archivedStreams'))
          db.createObjectStore('archivedStreams');
        // Version 9 (ADR-44, #391): the account's pinned streams.
        if (!db.objectStoreNames.contains('pinnedStreams'))
          db.createObjectStore('pinnedStreams');
        // Version 10 (ADR-45, #420): the account's stream previews.
        if (!db.objectStoreNames.contains('streamPreviews'))
          db.createObjectStore('streamPreviews');
        // Version 11 (ADR-46, #432): hidden open counts.
        if (!db.objectStoreNames.contains('hiddenOpenCounts'))
          db.createObjectStore('hiddenOpenCounts');
        if (!db.objectStoreNames.contains('transferClock')) {
          const clock = db.createObjectStore('transferClock');
          clock.put(
            { incarnation: crypto.randomUUID(), epoch: 0 } satisfies CacheClock,
            'clock',
          );
        }
        // Recovery records deliberately survive logout and account switches.
        if (!db.objectStoreNames.contains('transferFences'))
          db.createObjectStore('transferFences');
        // Version 2 (ADR-24 phase 2): the small queue and its notices.
        for (const store of ['outbox', 'notices'])
          if (!db.objectStoreNames.contains(store))
            db.createObjectStore(
              store,
              store === 'outbox'
                ? { keyPath: 'seq', autoIncrement: true }
                : { keyPath: 'id', autoIncrement: true },
            );
      };
      request.onsuccess = () => {
        const db = request.result;
        if (abandoned) {
          db.close();
          return;
        }
        // A newer app version upgrades the database: let it, and reopen later.
        db.onversionchange = () => {
          db.close();
          if (this.opening === opening) this.opening = null;
        };
        db.onclose = () => {
          if (this.opening === opening) this.opening = null;
        };
        resolve(db);
      };
      request.onerror = failed;
      request.onblocked = failed;
    });
    this.opening = opening;
    return opening;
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

  /** Atomically reserve one operation per current account; never overwrite it. */
  transferFenceCreate(fence: TransferFence): Promise<boolean> {
    return this.owned(
      fence.accountId,
      ['transferFences', 'transferClock'],
      (tx) => {
        tx.objectStore('transferFences').add(fence, fence.accountId);
        this.advanceClock(tx);
      },
    ).then((ok) => {
      if (ok) this.announce();
      return ok;
    });
  }

  /** Failure is distinct from no fence: callers must fail closed on error. */
  async transferFenceRead(accountId: string): Promise<TransferFence | null> {
    const db = await this.open();
    if (!db) throw new Error('Transfer recovery storage unavailable');
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(['meta', 'transferFences'], 'readonly');
        const owner = tx.objectStore('meta').get('owner');
        const record = tx.objectStore('transferFences').get(accountId);
        tx.oncomplete = () => {
          if (
            (owner.result as AuthResponse | undefined)?.accountId !== accountId
          ) {
            reject(new Error('Transfer recovery account mismatch'));
            return;
          }
          resolve((record.result as TransferFence | undefined) ?? null);
        };
        tx.onabort = () => reject(new Error('Transfer recovery read aborted'));
        tx.onerror = () => reject(new Error('Transfer recovery read failed'));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** Capture a network-read generation even if cache ownership could not be claimed. */
  async captureTicket(
    accountId: string,
    streamId: string,
  ): Promise<CacheTicket | null | false> {
    if (!(await this.open())) return null;
    return (
      (await this.guarded(
        accountId,
        streamId,
        undefined,
        [],
        'readonly',
        (_tx, clock) => ({ accountId, streamId, ...clock }),
        true,
      )) ?? null
    );
  }
  /** Fresh authorized server reads may be shown during recovery, never cached. */
  async ticketValid(
    ticket: CacheTicket | null | false,
    freshServerRead = false,
  ): Promise<boolean> {
    if (ticket === false) return false;
    if (ticket === null) {
      if (!(await this.open())) return true;
      if (!freshServerRead) return false;
      // A fresh authorized read remains usable while recovery storage itself
      // cannot be read, but is never cached. Once storage recovers, drop this
      // unticketed callback and require a newly captured read.
      const readable = await this.run<number>(
        ['meta', 'transferClock', 'transferFences'],
        'readonly',
        (tx) => {
          tx.objectStore('meta').get('owner');
          tx.objectStore('transferClock').get('clock');
          tx.objectStore('transferFences').get('probe');
          return tx.objectStore('transferFences').count();
        },
      );
      return readable === undefined;
    }
    return (
      (await this.guarded(
        ticket.accountId,
        ticket.streamId,
        ticket,
        [],
        'readonly',
        () => true,
        freshServerRead,
      )) === true
    );
  }
  /** Gate and actual data work share the same transaction and lock scope. */
  private async guarded<T>(
    accountId: string,
    streamId: string,
    ticket: CacheTicket | null | false | undefined,
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction, clock: CacheClock) => T | IDBRequest<T>,
    freshServerRead = false,
  ): Promise<T | undefined> {
    const db = await this.open();
    if (!db || ticket === false || ticket === null) return undefined;
    return new Promise((resolve) => {
      let tx: IDBTransaction;
      let result: T | IDBRequest<T> | undefined;
      try {
        tx = db.transaction(
          [...new Set(['meta', 'transferFences', 'transferClock', ...stores])],
          mode,
        );
        const owner = tx.objectStore('meta').get('owner');
        const fence = tx.objectStore('transferFences').get(accountId);
        const clock = tx.objectStore('transferClock').get('clock');
        clock.onsuccess = () => {
          const state = clock.result as CacheClock;
          const pending = fence.result as TransferFence | undefined;
          if (
            (!freshServerRead &&
              (owner.result as AuthResponse | undefined)?.accountId !==
                accountId) ||
            (!freshServerRead &&
              pending &&
              (streamId === '' ||
                pending.sourceStreamId === streamId ||
                pending.targetStreamIds.includes(streamId))) ||
            (ticket &&
              (ticket.accountId !== accountId ||
                ticket.streamId !== streamId ||
                ticket.incarnation !== state.incarnation ||
                ticket.epoch !== state.epoch))
          ) {
            return;
          }
          try {
            result = work(tx, state);
          } catch {
            tx.abort();
          }
        };
      } catch {
        resolve(undefined);
        return;
      }
      tx.oncomplete = () =>
        resolve(result instanceof IDBRequest ? result.result : result);
      tx.onabort = tx.onerror = () => resolve(undefined);
    });
  }
  /** Record terminal proof before cleanup; cleanup failure retains this proof. */
  transferFenceMark(
    accountId: string,
    operationId: string,
    outcome: 'applied' | 'cancelled',
  ): Promise<boolean> {
    return this.owned(accountId, ['transferFences'], (tx) => {
      const store = tx.objectStore('transferFences');
      const read = store.get(accountId);
      read.onsuccess = () => {
        const fence = read.result as TransferFence | undefined;
        if (!fence || fence.operationId !== operationId) {
          tx.abort();
          return;
        }
        store.put({ ...fence, outcome }, accountId);
      };
    });
  }
  /** Purge every affected snapshot and remove ONLY this fence atomically. */
  async transferFenceSettle(
    accountId: string,
    operationId: string,
    outcome: 'applied' | 'cancelled',
  ): Promise<boolean> {
    const ok = await this.owned(
      accountId,
      [
        'transferFences',
        'transferClock',
        'entries',
        'streams',
        'imageIndexes',
        'thumbnails',
        'streamPreviews',
      ],
      (tx) => {
        const fences = tx.objectStore('transferFences');
        const settledKey = `settled/${accountId}/${operationId}`;
        const settled = tx.objectStore('transferClock').get(settledKey);
        const read = fences.get(accountId);
        read.onsuccess = () => {
          const fence = read.result as TransferFence | undefined;
          if (
            (!fence || fence.operationId !== operationId) &&
            settled.result === outcome
          )
            return;
          if (
            !fence ||
            fence.operationId !== operationId ||
            (fence.outcome && fence.outcome !== outcome)
          ) {
            tx.abort();
            return;
          }
          try {
            const ids = new Set([
              fence.sourceStreamId,
              ...fence.targetStreamIds,
            ]);
            for (const id of ids) {
              tx.objectStore('entries').delete(
                OfflineCache.entriesKey(accountId, id),
              );
              tx.objectStore('imageIndexes').delete(
                OfflineCache.entriesKey(accountId, id),
              );
            }
            tx.objectStore('streams').delete(accountId);
            tx.objectStore('streamPreviews').delete(accountId);
            const thumbs = tx.objectStore('thumbnails');
            const keys = thumbs.getAllKeys();
            keys.onsuccess = () => {
              try {
                for (const key of keys.result) {
                  if (
                    typeof key === 'string' &&
                    key.startsWith(`${accountId}/`) &&
                    ids.has(key.slice(accountId.length + 1).split('/')[0]!)
                  )
                    thumbs.delete(key);
                }
                this.advanceClock(tx);
                tx.objectStore('transferClock').put(outcome, settledKey);
                fences.delete(accountId);
              } catch {
                tx.abort();
              }
            };
          } catch {
            tx.abort();
          }
        };
      },
    );
    if (ok) this.announce();
    return ok;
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
    await this.run([...ALL_STORES, 'transferClock'], 'readwrite', (tx) => {
      const meta = tx.objectStore('meta');
      const read = meta.get('owner');
      read.onsuccess = () => {
        const previous = read.result as AuthResponse | undefined;
        if (previous?.accountId !== account.accountId) this.advanceClock(tx);
        if (previous && previous.accountId !== account.accountId) {
          for (const store of ALL_STORES.filter((store) => store !== 'meta'))
            tx.objectStore(store).clear();
        }
        meta.put(account, 'owner');
      };
    });
    this.announce();
  }

  /**
   * Writes only while `accountId` still owns the cache, checked in the same
   * transaction: a late response after logout or an account switch is dropped.
   */
  private async putOwned(
    accountId: string,
    store:
      | 'streams'
      | 'entries'
      | 'imageIndexes'
      | 'folders'
      | 'archivedStreams'
      | 'pinnedStreams'
      | 'hiddenOpenCounts'
      | 'streamPreviews'
      | 'streamIcons',
    key: string,
    value: unknown,
    streamId = '',
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    await this.guarded(
      accountId,
      streamId,
      ticket,
      [store],
      'readwrite',
      (tx) => {
        tx.objectStore(store).put(value, key);
      },
    );
  }

  async saveStreams(
    accountId: string,
    streams: readonly Stream[],
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    const value: CachedStreams = { streams, savedAt: new Date().toISOString() };
    await this.putOwned(accountId, 'streams', accountId, value, '', ticket);
  }

  async readStreams(accountId: string): Promise<CachedStreams | null> {
    return (
      (await this.guarded<CachedStreams>(
        accountId,
        '',
        undefined,
        ['streams'],
        'readonly',
        (tx) => tx.objectStore('streams').get(accountId),
      )) ?? null
    );
  }

  /** ADR-36 §4: offline-cached so the folder view survives without a connection. */
  async saveFolderState(
    accountId: string,
    state: FolderState,
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    const value: CachedFolderState = {
      state,
      savedAt: new Date().toISOString(),
    };
    await this.putOwned(accountId, 'folders', accountId, value, '', ticket);
  }

  async readFolderState(accountId: string): Promise<CachedFolderState | null> {
    return (
      (await this.guarded<CachedFolderState>(
        accountId,
        '',
        undefined,
        ['folders'],
        'readonly',
        (tx) => tx.objectStore('folders').get(accountId),
      )) ?? null
    );
  }

  /** ADR-40 §4: lets the offline search leave out archived streams. */
  async saveArchivedStreams(
    accountId: string,
    streamIds: readonly string[],
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    const value: CachedArchivedStreams = {
      streamIds,
      savedAt: new Date().toISOString(),
    };
    await this.putOwned(
      accountId,
      'archivedStreams',
      accountId,
      value,
      '',
      ticket,
    );
  }

  async readArchivedStreams(
    accountId: string,
  ): Promise<CachedArchivedStreams | null> {
    return (
      (await this.guarded<CachedArchivedStreams>(
        accountId,
        '',
        undefined,
        ['archivedStreams'],
        'readonly',
        (tx) => tx.objectStore('archivedStreams').get(accountId),
      )) ?? null
    );
  }

  /** ADR-44 §4: pins stay visible without a connection. */
  async savePinnedStreams(
    accountId: string,
    streamIds: readonly string[],
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    const value: CachedPinnedStreams = {
      streamIds,
      savedAt: new Date().toISOString(),
    };
    await this.putOwned(
      accountId,
      'pinnedStreams',
      accountId,
      value,
      '',
      ticket,
    );
  }

  async readPinnedStreams(
    accountId: string,
  ): Promise<CachedPinnedStreams | null> {
    return (
      (await this.guarded<CachedPinnedStreams>(
        accountId,
        '',
        undefined,
        ['pinnedStreams'],
        'readonly',
        (tx) => tx.objectStore('pinnedStreams').get(accountId),
      )) ?? null
    );
  }

  /** ADR-46 §3: hidden counts stay hidden without a connection. */
  async saveHiddenOpenCounts(
    accountId: string,
    streamIds: readonly string[],
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    const value: CachedHiddenOpenCounts = {
      streamIds,
      savedAt: new Date().toISOString(),
    };
    await this.putOwned(
      accountId,
      'hiddenOpenCounts',
      accountId,
      value,
      '',
      ticket,
    );
  }

  async readHiddenOpenCounts(
    accountId: string,
  ): Promise<CachedHiddenOpenCounts | null> {
    return (
      (await this.guarded<CachedHiddenOpenCounts>(
        accountId,
        '',
        undefined,
        ['hiddenOpenCounts'],
        'readonly',
        (tx) => tx.objectStore('hiddenOpenCounts').get(accountId),
      )) ?? null
    );
  }

  /** ADR-45 §2: previews stay visible without a connection. */
  async saveStreamPreviews(
    accountId: string,
    previews: readonly StreamPreview[],
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    const value: CachedStreamPreviews = {
      previews,
      savedAt: new Date().toISOString(),
    };
    await this.putOwned(
      accountId,
      'streamPreviews',
      accountId,
      value,
      '',
      ticket,
    );
  }

  async readStreamPreviews(
    accountId: string,
  ): Promise<CachedStreamPreviews | null> {
    return (
      (await this.guarded<CachedStreamPreviews>(
        accountId,
        '',
        undefined,
        ['streamPreviews'],
        'readonly',
        (tx) => tx.objectStore('streamPreviews').get(accountId),
      )) ?? null
    );
  }

  /** Previews carry entry text: forget those of streams no longer readable. */
  private static keepPreviews(
    tx: IDBTransaction,
    accountId: string,
    keep: (streamId: string) => boolean,
  ): void {
    const store = tx.objectStore('streamPreviews');
    const read = store.get(accountId);
    read.onsuccess = () => {
      const cached = read.result as CachedStreamPreviews | undefined;
      if (cached)
        store.put(
          {
            ...cached,
            previews: cached.previews.filter((p) => keep(p.streamId)),
          },
          accountId,
        );
    };
  }

  /** ADR-38 §4: offline-cached so the icon shows without a connection. */
  async saveStreamIcons(
    accountId: string,
    icons: readonly StreamIcon[],
    thumbs: readonly CachedStreamIconThumb[] = [],
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    const value: CachedStreamIcons = {
      icons,
      thumbs,
      savedAt: new Date().toISOString(),
    };
    await this.putOwned(accountId, 'streamIcons', accountId, value, '', ticket);
  }

  async readStreamIcons(accountId: string): Promise<CachedStreamIcons | null> {
    return (
      (await this.guarded<CachedStreamIcons>(
        accountId,
        '',
        undefined,
        ['streamIcons'],
        'readonly',
        (tx) => tx.objectStore('streamIcons').get(accountId),
      )) ?? null
    );
  }

  async saveEntries(
    accountId: string,
    streamId: string,
    entries: readonly Entry[],
    foreign: ForeignCreators = NO_FOREIGN_CREATORS,
    ownName: string | null = null,
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    const value: CachedEntries = {
      entries,
      savedAt: new Date().toISOString(),
      creators: serializeForeignCreators(
        foreign,
        entries.map((entry) => entry.entryId),
      ),
      ...(ownName === null ? {} : { ownName }),
    };
    await this.putOwned(
      accountId,
      'entries',
      OfflineCache.entriesKey(accountId, streamId),
      value,
      streamId,
      ticket,
    );
  }

  async readEntries(
    accountId: string,
    streamId: string,
  ): Promise<CachedEntries | null> {
    return (
      (await this.guarded<CachedEntries>(
        accountId,
        streamId,
        undefined,
        ['entries'],
        'readonly',
        (tx) =>
          tx
            .objectStore('entries')
            .get(OfflineCache.entriesKey(accountId, streamId)),
      )) ?? null
    );
  }

  /** Forgets one stream and its entries, e.g. after the server answered 403. */
  async removeStream(accountId: string, streamId: string): Promise<void> {
    await this.owned(
      accountId,
      ['streams', 'entries', 'imageIndexes', 'thumbnails', 'streamPreviews'],
      (tx) => {
        OfflineCache.keepPreviews(tx, accountId, (id) => id !== streamId);
        tx.objectStore('entries').delete(
          OfflineCache.entriesKey(accountId, streamId),
        );
        tx.objectStore('imageIndexes').delete(
          OfflineCache.entriesKey(accountId, streamId),
        );
        const thumbnails = tx.objectStore('thumbnails');
        const keys = thumbnails.getAllKeys();
        keys.onsuccess = () => {
          for (const key of keys.result)
            if (
              typeof key === 'string' &&
              key.startsWith(`${accountId}/${streamId}/`)
            )
              thumbnails.delete(key);
        };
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
      },
    );
  }

  /**
   * ADR-30 §7: after every fresh stream list, cached entries of streams that
   * are no longer listed (left, removed, deleted) are dropped.
   */
  async retainStreams(
    accountId: string,
    streamIds: readonly string[],
  ): Promise<void> {
    await this.removeImages(accountId, streamIds, true);
    const keep = new Set(
      streamIds.map((id) => OfflineCache.entriesKey(accountId, id)),
    );
    const prefix = OfflineCache.entriesKey(accountId, '');
    await this.run(['entries', 'streamPreviews'], 'readwrite', (tx) => {
      OfflineCache.keepPreviews(tx, accountId, (id) => streamIds.includes(id));
      const store = tx.objectStore('entries');
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result)
          if (
            typeof key === 'string' &&
            key.startsWith(prefix) &&
            !keep.has(key)
          )
            store.delete(key);
      };
    });
  }

  /** Metadata and previews only; full images never reach IndexedDB. */
  async saveImageIndex(
    accountId: string,
    streamId: string,
    index: ImageIndexResponse,
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    await this.guarded(
      accountId,
      streamId,
      ticket,
      ['streams', 'imageIndexes'],
      'readwrite',
      (tx) => {
        const read = tx.objectStore('streams').get(accountId);
        read.onsuccess = () => {
          const list = read.result as CachedStreams | undefined;
          if (list?.streams.some((stream) => stream.streamId === streamId))
            tx.objectStore('imageIndexes').put(
              index,
              OfflineCache.entriesKey(accountId, streamId),
            );
        };
      },
    );
  }
  async readImageIndex(
    accountId: string,
    streamId: string,
  ): Promise<ImageIndexResponse | null> {
    return (
      (await this.guarded<ImageIndexResponse>(
        accountId,
        streamId,
        undefined,
        ['imageIndexes'],
        'readonly',
        (tx) =>
          tx
            .objectStore('imageIndexes')
            .get(OfflineCache.entriesKey(accountId, streamId)),
      )) ?? null
    );
  }
  async readThumbnail(
    accountId: string,
    streamId: string,
    imageId: string,
  ): Promise<Blob | null> {
    const row = await this.guarded<CachedThumbnail>(
      accountId,
      streamId,
      undefined,
      ['thumbnails'],
      'readonly',
      (tx) =>
        tx.objectStore('thumbnails').get(`${accountId}/${streamId}/${imageId}`),
    );
    return row?.accountId === accountId ? row.blob : null;
  }
  async saveThumbnail(
    accountId: string,
    streamId: string,
    imageId: string,
    blob: Blob,
    ticket?: CacheTicket | null | false,
  ): Promise<void> {
    if (blob.size > THUMBNAIL_BUDGET) return;
    await this.guarded(
      accountId,
      streamId,
      ticket,
      ['streams', 'thumbnails'],
      'readwrite',
      (tx) => {
        const list = tx.objectStore('streams').get(accountId);
        list.onsuccess = () => {
          const streams = list.result as CachedStreams | undefined;
          if (!streams?.streams.some((stream) => stream.streamId === streamId))
            return;
          const store = tx.objectStore('thumbnails');
          const key = `${accountId}/${streamId}/${imageId}`;
          store.put(
            {
              accountId,
              streamId,
              imageId,
              blob,
              savedAt: Date.now(),
            } satisfies CachedThumbnail,
            key,
          );
          // Oldest-first eviction reads all rows per save (O(n) records).
          // The 50 MB budget bounds Blob bytes, not the number of tiny
          // thumbnails: many small images can still make this expensive.
          // Defer the running-size/savedAt-index optimization: it needs a
          // schema upgrade and self-healing accounting, outside #272.
          const all = store.getAll();
          all.onsuccess = () => {
            const rows = all.result as CachedThumbnail[];
            let bytes = rows.reduce((sum, row) => sum + row.blob.size, 0);
            for (const row of rows.sort((a, b) => a.savedAt - b.savedAt)) {
              if (bytes <= THUMBNAIL_BUDGET) break;
              store.delete(`${row.accountId}/${row.streamId}/${row.imageId}`);
              bytes -= row.blob.size;
            }
          };
        };
      },
    );
  }
  private async removeImages(
    accountId: string,
    streamIds: readonly string[],
    retain = false,
  ): Promise<void> {
    const ids = new Set(streamIds);
    await this.run(['thumbnails', 'imageIndexes'], 'readwrite', (tx) => {
      for (const name of ['thumbnails', 'imageIndexes']) {
        const store = tx.objectStore(name);
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          for (const key of keys.result) {
            if (typeof key !== 'string' || !key.startsWith(`${accountId}/`))
              continue;
            const stream = key.slice(accountId.length + 1).split('/')[0] ?? '';
            if (ids.has(stream) !== retain) store.delete(key);
          }
        };
      }
    });
  }

  /** Removes everything (logout). */
  async wipe(): Promise<void> {
    await this.run([...ALL_STORES, 'transferClock'], 'readwrite', (tx) => {
      this.advanceClock(tx);
      for (const store of ALL_STORES) tx.objectStore(store).clear();
    });
    this.announce();
  }

  /**
   * Runs `work` in one transaction that first checks the owner. Resolves true
   * only when the transaction committed with `accountId` as owner; queue
   * writes must know this before anything is sent.
   */
  private async owned(
    accountId: string,
    stores: string[],
    work: (tx: IDBTransaction) => void,
  ): Promise<boolean> {
    const db = await this.open();
    if (!db) return false;
    return new Promise((resolve) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(['meta', ...stores], 'readwrite');
        const read = tx.objectStore('meta').get('owner');
        read.onsuccess = () => {
          const owner = read.result as AuthResponse | undefined;
          if (owner?.accountId !== accountId) {
            tx.abort();
            return;
          }
          try {
            work(tx);
          } catch {
            tx.abort();
          }
        };
      } catch {
        resolve(false);
        return;
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  }

  /** Queued items of one account in capture order. */
  async outboxList(accountId: string): Promise<OutboxItem[]> {
    const all = await this.run<OutboxItem[]>(['outbox'], 'readonly', (tx) =>
      tx.objectStore('outbox').getAll(),
    );
    return (all ?? [])
      .filter((item) => item.accountId === accountId)
      .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  }

  /** Adds or replaces (same `seq`) a queued item; false if not stored. */
  outboxPut(item: OutboxItem): Promise<boolean> {
    return this.owned(item.accountId, ['outbox'], (tx) => {
      tx.objectStore('outbox').put(item);
    });
  }

  /**
   * Compare-and-swap on one queued item: `check` sees the stored value in the
   * same transaction; only if it agrees is `next` written (null deletes) and
   * the optional notice added. Resolves false when nothing was written.
   */
  outboxSwap(
    accountId: string,
    seq: number,
    check: (current: OutboxItem | undefined) => boolean,
    next: OutboxItem | null,
    notice?: OutboxNotice,
  ): Promise<boolean> {
    return this.owned(
      accountId,
      notice ? ['outbox', 'notices'] : ['outbox'],
      (tx) => {
        const store = tx.objectStore('outbox');
        const read = store.get(seq);
        read.onsuccess = () => {
          try {
            if (!check(read.result as OutboxItem | undefined)) {
              tx.abort();
              return;
            }
            if (next) store.put(next);
            else store.delete(seq);
            if (notice) tx.objectStore('notices').add(notice);
          } catch {
            tx.abort();
          }
        };
      },
    );
  }

  /** Queued items of all accounts (logout must not drop them unasked). */
  async queuedCount(): Promise<number> {
    const all = await this.run<OutboxItem[]>(['outbox'], 'readonly', (tx) =>
      tx.objectStore('outbox').getAll(),
    );
    return all?.length ?? 0;
  }

  outboxDelete(accountId: string, seq: number): Promise<boolean> {
    return this.owned(accountId, ['outbox'], (tx) => {
      tx.objectStore('outbox').delete(seq);
    });
  }

  /** Replaces a queued item by a notice in one transaction. */
  outboxReject(item: OutboxItem, notice: OutboxNotice): Promise<boolean> {
    return this.owned(item.accountId, ['outbox', 'notices'], (tx) => {
      if (item.seq !== undefined) tx.objectStore('outbox').delete(item.seq);
      tx.objectStore('notices').add(notice);
    });
  }

  async noticeList(accountId: string): Promise<OutboxNotice[]> {
    const all = await this.run<OutboxNotice[]>(['notices'], 'readonly', (tx) =>
      tx.objectStore('notices').getAll(),
    );
    return (all ?? []).filter((notice) => notice.accountId === accountId);
  }

  noticeDelete(accountId: string, id: number): Promise<boolean> {
    return this.owned(accountId, ['notices'], (tx) => {
      tx.objectStore('notices').delete(id);
    });
  }

  /** Number of queued items that belong to another account than `accountId`. */
  async foreignQueued(accountId: string): Promise<number> {
    const all = await this.run<OutboxItem[]>(['outbox'], 'readonly', (tx) =>
      tx.objectStore('outbox').getAll(),
    );
    return (all ?? []).filter((item) => item.accountId !== accountId).length;
  }
}
