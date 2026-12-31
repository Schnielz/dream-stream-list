import { TestBed } from '@angular/core/testing';
import type { Entry, StreamEntriesResponse } from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundSync, POLL_INTERVAL_MS } from './background-sync';
import { OfflineCache } from './offline-cache';
import { NetworkFailure, ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';
import { StreamPreviewState } from './stream-preview-state';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';

/**
 * ADR-45 §2: the previews are read after the cache claim and afterwards only
 * when the stream list or an own confirmed write says something changed.
 */
const stream = (revision = '1', extra: Partial<Stream> = {}): Stream => ({
  streamId: 's',
  name: 'Groceries',
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'owner',
  revision,
  orderRevision: '1',
  ...extra,
});
const entry: Entry = {
  entryId: 'e1',
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: 'Milk', checked: false },
};
const page: StreamEntriesResponse = {
  precondition: 'p1',
  revision: '1',
  orderRevision: '1',
  entries: [entry],
  order: ['e1'],
};
const account = (accountId: string) => ({
  accountId,
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
});

function setup() {
  let list = [stream()];
  const streamPreviews = vi.fn(() =>
    Promise.resolve({
      previews: [{ streamId: 's', openCount: 1, last: null }],
    }),
  );
  const empty = () => Promise.resolve({ streamIds: [] });
  const api = {
    streamPreviews,
    streams: vi.fn(() => Promise.resolve({ streams: list })),
    entries: vi.fn(() => Promise.resolve(page)),
    mutate: vi.fn((_stream: string, input: { operationId: string }) =>
      Promise.resolve({
        operationId: input.operationId,
        outcome: 'applied',
        precondition: 'p2',
        undo: null,
      }),
    ),
    folders: () =>
      Promise.resolve({ revision: '0', folders: [], assignments: [] }),
    archivedStreams: empty,
    pinnedStreams: empty,
    hiddenOpenCounts: empty,
    streamIcons: () => Promise.resolve({ icons: [] }),
    sharing: () => Promise.resolve({ streams: [], joined: [] }),
    preferences: () => Promise.resolve({ language: null }),
    putPreference: () => Promise.resolve({ language: 'en' }),
  };
  // A polled list is also written to the read cache.
  const cache = Object.assign(new TransferCacheDouble(), {
    saveStreams: () => Promise.resolve(),
    retainStreams: () => Promise.resolve(),
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      { provide: OfflineCache, useValue: cache },
    ],
  });
  const session = TestBed.inject(SessionState);
  const previews = TestBed.inject(StreamPreviewState);
  TestBed.inject(BackgroundSync);
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(0);
    }
  };
  const claim = async (accountId = 'a') => {
    session.account.set(account(accountId));
    session.cacheAccountId.set(accountId);
    session.streams.set(list);
    await settle();
  };
  const serverList = (next: Stream[]) => (list = next);
  return {
    session,
    previews,
    cache,
    api,
    streamPreviews,
    settle,
    claim,
    serverList,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe('ADR-45: background preview sync', () => {
  it('reads the cache and asks once after the claim, not on unchanged polls', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    await t.settle();
    expect(t.streamPreviews).not.toHaveBeenCalled();
    await t.claim();
    expect(t.cache.readStreamPreviews).toHaveBeenCalledExactlyOnceWith('a');
    expect(t.streamPreviews).toHaveBeenCalledTimes(1);
    expect(t.previews.previews().get('s')?.openCount).toBe(1);
    await vi.advanceTimersByTimeAsync(4 * POLL_INTERVAL_MS);
    await t.settle();
    expect(t.api.streams.mock.calls.length).toBeGreaterThan(2);
    expect(t.streamPreviews).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['revision', stream('2')],
    ['order revision', stream('1', { orderRevision: '2' })],
    [
      'last activity',
      stream('1', { lastActivityAt: '2030-01-02T00:00:00.000Z' }),
    ],
  ])('asks again after a polled change of the %s', async (_name, next) => {
    const t = setup();
    await t.claim();
    t.serverList([next]);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    await t.settle();
    expect(t.streamPreviews).toHaveBeenCalledTimes(2);
  });

  it.each(['check', 'edit', 'delete'] as const)(
    'asks again right after an own %s, before the next poll',
    async (kind) => {
      const t = setup();
      await t.claim();
      await t.session.select('s');
      await t.settle();
      expect(t.streamPreviews).toHaveBeenCalledTimes(1);
      if (kind === 'check') await t.session.toggle(entry);
      else if (kind === 'delete') await t.session.deleteEntry(entry);
      else {
        t.session.beginEdit(entry);
        t.session.setDraftText('Oat milk');
        await t.session.saveDraft();
      }
      await t.settle();
      expect(t.api.mutate).toHaveBeenCalledTimes(1);
      expect(t.api.streams).not.toHaveBeenCalled();
      expect(t.streamPreviews).toHaveBeenCalledTimes(2);
    },
  );

  it('reads only the cache on an offline start', async () => {
    const t = setup();
    t.session.offlineUnconfirmed.set(true);
    await t.claim();
    await vi.advanceTimersByTimeAsync(120_000);
    await t.settle();
    expect(t.cache.readStreamPreviews).toHaveBeenCalledWith('a');
    expect(t.streamPreviews).not.toHaveBeenCalled();
  });

  it('does not count a failed preview read as a failed poll', async () => {
    const t = setup();
    t.streamPreviews.mockRejectedValue(new NetworkFailure(undefined));
    await t.claim();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(t.api.streams).toHaveBeenCalledTimes(2);
  });

  it('retries a failed read after the next good poll, then stops', async () => {
    const t = setup();
    t.streamPreviews.mockRejectedValueOnce(new NetworkFailure(undefined));
    await t.claim();
    expect(t.previews.previews().size).toBe(0);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    await t.settle();
    expect(t.streamPreviews).toHaveBeenCalledTimes(2);
    expect(t.previews.previews().size).toBe(1);
    await vi.advanceTimersByTimeAsync(3 * POLL_INTERVAL_MS);
    await t.settle();
    expect(t.streamPreviews).toHaveBeenCalledTimes(2);
  });

  it('empties on logout and asks again for the next session', async () => {
    const t = setup();
    await t.claim();
    t.session.account.set(null);
    t.session.cacheAccountId.set(null);
    t.session.streams.set([]);
    await t.settle();
    expect(t.previews.previews().size).toBe(0);
    await t.claim();
    expect(t.streamPreviews).toHaveBeenCalledTimes(2);
    expect(t.previews.previews().size).toBe(1);
  });
});
