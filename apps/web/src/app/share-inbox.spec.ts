import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IndexedDbShareInbox,
  SHARE_INBOX_DB,
  SHARE_INBOX_MAX_AGE_MS,
  SHARE_INBOX_STORE,
  SHARE_INBOX_VERSION,
  type ShareInboxRecord,
} from './share-inbox';

interface FakeRequest {
  result: unknown;
  error: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded: (() => void) | null;
  onblocked: (() => void) | null;
}

function request(): FakeRequest {
  return {
    result: undefined,
    error: null,
    onsuccess: null,
    onerror: null,
    onupgradeneeded: null,
    onblocked: null,
  };
}

/** Tiny IndexedDB fake for the page-side read/delete/prune boundary. */
function fakeIndexedDb(records: Map<string, ShareInboxRecord>) {
  const db = {
    objectStoreNames: {
      contains: (name: string) => name === SHARE_INBOX_STORE,
    },
    createObjectStore: (_name: string, _options: { keyPath: string }) => ({}),
    close: vi.fn(),
    transaction: (_name: string, _mode: string) => transaction,
  };
  const transaction = {
    oncomplete: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onabort: null as (() => void) | null,
    objectStore: () => store,
  };
  const complete = () => transaction.oncomplete?.();
  const store = {
    get: (id: string) => {
      const result = request();
      queueMicrotask(() => {
        result.result = records.get(id);
        result.onsuccess?.();
        complete();
      });
      return result;
    },
    getAll: () => {
      const result = request();
      queueMicrotask(() => {
        result.result = [...records.values()];
        result.onsuccess?.();
        complete();
      });
      return result;
    },
    delete: (id: string) => {
      records.delete(id);
      queueMicrotask(complete);
    },
    put: (record: ShareInboxRecord) => {
      records.set(record.id, record);
      queueMicrotask(complete);
    },
  };
  return {
    open: vi.fn((_name: string, _version: number) => {
      const result = request();
      queueMicrotask(() => {
        result.result = db;
        result.onupgradeneeded?.();
        result.onsuccess?.();
      });
      return result;
    }),
  };
}

function record(id: string, createdAt: number): ShareInboxRecord {
  return {
    id,
    createdAt,
    files: [{ blob: new Blob(['photo'], { type: 'image/png' }), type: 'image/png', size: 5 }],
    dropped: 0,
    skipped: false,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2030-01-02T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('IndexedDbShareInbox', () => {
  it('pins the service-worker database contract and reads a fresh record', async () => {
    expect(SHARE_INBOX_DB).toBe('dream-stream-share-inbox');
    expect(SHARE_INBOX_STORE).toBe('shares');
    expect(SHARE_INBOX_VERSION).toBe(1);
    expect(SHARE_INBOX_MAX_AGE_MS).toBe(24 * 60 * 60 * 1000);
    const records = new Map([['fresh', record('fresh', Date.now())]]);
    vi.stubGlobal('indexedDB', fakeIndexedDb(records));
    const inbox = new IndexedDbShareInbox();
    await expect(inbox.readShare('fresh')).resolves.toEqual(records.get('fresh'));
    await expect(inbox.readShare('missing')).resolves.toBeNull();
  });

  it('does not return an expired record', async () => {
    const records = new Map([
      ['old', record('old', Date.now() - SHARE_INBOX_MAX_AGE_MS - 1)],
    ]);
    vi.stubGlobal('indexedDB', fakeIndexedDb(records));
    await expect(new IndexedDbShareInbox().readShare('old')).resolves.toBeNull();
  });

  it('deletes a record and prunes only records older than 24 hours', async () => {
    const records = new Map([
      ['old', record('old', Date.now() - SHARE_INBOX_MAX_AGE_MS - 1)],
      ['fresh', record('fresh', Date.now())],
      ['delete', record('delete', Date.now())],
    ]);
    vi.stubGlobal('indexedDB', fakeIndexedDb(records));
    const inbox = new IndexedDbShareInbox();
    await inbox.deleteShare('delete');
    expect(records.has('delete')).toBe(false);
    await inbox.pruneShares();
    expect([...records.keys()].sort()).toEqual(['fresh']);
  });

  it('is harmless when IndexedDB is unavailable or blocked', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const inbox = new IndexedDbShareInbox();
    await expect(inbox.readShare('x')).resolves.toBeNull();
    await expect(inbox.deleteShare('x')).resolves.toBeUndefined();
    await expect(inbox.pruneShares()).resolves.toBeUndefined();
  });
});
