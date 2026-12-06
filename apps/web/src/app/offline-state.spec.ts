import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import type { AuthResponse, Entry } from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import { ApiFailure, NetworkFailure, ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';

const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const stream = (streamId: string): Stream => ({
  streamId,
  name: streamId,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});
const entry = (streamId: string, text: string): Entry => ({
  entryId: `${streamId}-${text}`,
  streamId,
  type: 'item',
  content: { text, checked: false },
  createdAt: '2030-01-01T00:00:00Z',
});
const page = (streamId: string, text = 'Server') => ({
  precondition: `p-${streamId}`,
  revision: '1',
  orderRevision: '1',
  entries: [entry(streamId, text)],
  order: [`${streamId}-${text}`],
});

/** In-memory stand-in with the same owner rules as the IndexedDB cache. */
class FakeCache extends TransferCacheDouble {
  ownerValue: AuthResponse | null = null;
  streams = new Map<string, { streams: Stream[]; savedAt: string }>();
  entries = new Map<string, { entries: Entry[]; savedAt: string }>();
  owner = vi.fn(() => Promise.resolve(this.ownerValue));
  claim = vi.fn((next: AuthResponse) => {
    if (this.ownerValue && this.ownerValue.accountId !== next.accountId) {
      this.streams.clear();
      this.entries.clear();
    }
    this.ownerValue = next;
    return Promise.resolve();
  });
  saveStreams = vi.fn((id: string, streams: Stream[]) => {
    if (this.ownerValue?.accountId === id)
      this.streams.set(id, { streams, savedAt: '2030-01-01T10:00:00Z' });
    return Promise.resolve();
  });
  readStreams = vi.fn((id: string) =>
    Promise.resolve(this.streams.get(id) ?? null),
  );
  saveEntries = vi.fn((id: string, sid: string, entries: Entry[]) => {
    if (this.ownerValue?.accountId === id)
      this.entries.set(`${id}/${sid}`, {
        entries,
        savedAt: '2030-01-01T10:00:00Z',
      });
    return Promise.resolve();
  });
  readEntries = vi.fn((id: string, sid: string) =>
    Promise.resolve(this.entries.get(`${id}/${sid}`) ?? null),
  );
  removeStream = vi.fn((id: string, sid: string) => {
    this.entries.delete(`${id}/${sid}`);
    return Promise.resolve();
  });
  retainStreams = vi.fn((id: string, keep: readonly string[]) => {
    for (const key of [...this.entries.keys()])
      if (key.startsWith(`${id}/`) && !keep.includes(key.slice(id.length + 1)))
        this.entries.delete(key);
    return Promise.resolve();
  });
  wipe = vi.fn(() => {
    this.ownerValue = null;
    this.streams.clear();
    this.entries.clear();
    return Promise.resolve();
  });
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  foreignQueued = vi.fn(() => Promise.resolve(0));
  outboxPut = vi.fn(() => Promise.resolve(true));
  outboxDelete = vi.fn(() => Promise.resolve(true));
  outboxReject = vi.fn(() => Promise.resolve(true));
  noticeDelete = vi.fn(() => Promise.resolve(true));
  outboxSwap = vi.fn(() => Promise.resolve(true));
  queuedCount = vi.fn(() => Promise.resolve(0));
  seed(): this {
    this.ownerValue = account;
    this.streams.set('a', {
      streams: [stream('s'), stream('t')],
      savedAt: '2030-01-01T09:00:00Z',
    });
    this.entries.set('a/s', {
      entries: [entry('s', 'Milch')],
      savedAt: '2030-01-01T09:30:00Z',
    });
    return this;
  }
}

function setup(api: Partial<ReadApi>, cache = new FakeCache()) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      { provide: OfflineCache, useValue: cache },
    ],
  });
  return { state: TestBed.inject(SessionState), cache };
}
const offline = () =>
  Promise.reject(new NetworkFailure(new TypeError('Failed to fetch')));
let online = true;
beforeEach(() => {
  online = true;
  localStorage.clear();
  vi.stubGlobal('navigator', {
    get onLine() {
      return online;
    },
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('offline read cache (ADR-24 phase 1)', () => {
  it('starts offline from the cache of the last confirmed account, read-only and marked', async () => {
    const mutate = vi.fn();
    const { state } = setup(
      { session: vi.fn(offline), entries: vi.fn(offline), mutate },
      new FakeCache().seed(),
    );
    await state.restore();
    expect(state.account()?.accountId).toBe('a');
    expect(state.offlineUnconfirmed()).toBe(true);
    expect(state.offlineSince()).toBe('2030-01-01T09:30:00Z');
    expect(state.entries().map((e) => e.content.text)).toEqual(['Milch']);
    expect(state.locked()).toBe(false);
    expect(state.ready()).toBe(false);
    expect(state.streamsEditable()).toBe(false);
    expect(state.canSwitch()).toBe(true);
    state.beginCreate('item');
    state.setDraftText('Neu');
    await state.saveDraft();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('skips the network entirely when the device reports offline', async () => {
    online = false;
    const session = vi.fn(offline);
    const { state } = setup(
      { session, entries: vi.fn(offline) },
      new FakeCache().seed(),
    );
    await state.restore();
    expect(session).not.toHaveBeenCalled();
    expect(state.offlineUnconfirmed()).toBe(true);
  });

  it('keeps the existing lock when there is no cache to show', async () => {
    const { state } = setup({ session: vi.fn(offline) });
    await state.restore();
    expect(state.account()).toBeNull();
    expect(state.locked()).toBe(true);
  });

  it('does not use the cache when the server rejects the session (401)', async () => {
    const { state } = setup(
      { session: vi.fn().mockRejectedValue(new ApiFailure(401)) },
      new FakeCache().seed(),
    );
    await state.restore();
    expect(state.account()).toBeNull();
    expect(state.offlineUnconfirmed()).toBe(false);
  });

  it('falls back to the cached stream when a confirmed read fails, and recovers', async () => {
    const entries = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('slow', 'TimeoutError'))
      .mockResolvedValue(page('s'));
    const { state, cache } = setup(
      {
        session: vi.fn().mockResolvedValue(account),
        streams: vi.fn().mockResolvedValue({ streams: [stream('s')] }),
        entries,
      },
      new FakeCache().seed(),
    );
    await state.restore();
    expect(state.offlineUnconfirmed()).toBe(false);
    expect(state.offlineSince()).toBe('2030-01-01T09:30:00Z');
    expect(state.entries()[0]?.content.text).toBe('Milch');
    expect(state.ready()).toBe(false);
    await state.reconnect();
    expect(state.offlineSince()).toBeNull();
    expect(state.ready()).toBe(true);
    expect(state.entries()[0]?.content.text).toBe('Server');
    expect(cache.entries.get('a/s')?.entries[0]?.content.text).toBe('Server');
  });

  it('claims the cache for a confirmed account before reading, even if the list then fails', async () => {
    const cache = new FakeCache().seed();
    cache.ownerValue = { ...account, accountId: 'b' };
    cache.streams.set('b', {
      streams: [stream('secret')],
      savedAt: '2030-01-01T09:00:00Z',
    });
    const { state } = setup(
      {
        session: vi.fn().mockResolvedValue(account),
        streams: vi
          .fn()
          .mockRejectedValue(new DOMException('slow', 'TimeoutError')),
      },
      cache,
    );
    await state.restore();
    expect(cache.ownerValue?.accountId).toBe('a');
    expect(cache.streams.has('b')).toBe(false);
    expect(state.streams().map((s) => s.streamId)).not.toContain('secret');
  });

  it('keeps the offline mark until the cached stream list is fresh again', async () => {
    const streams = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('slow', 'TimeoutError'))
      .mockResolvedValue({ streams: [stream('s'), stream('u')] });
    const entries = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('slow', 'TimeoutError'))
      .mockResolvedValue(page('s'));
    const { state, cache } = setup(
      { session: vi.fn().mockResolvedValue(account), streams, entries },
      new FakeCache().seed(),
    );
    await state.restore();
    expect(state.streams().map((s) => s.streamId)).toEqual(['s', 't']);
    expect(state.offlineSince()).not.toBeNull();
    await state.reconnect();
    await vi.waitFor(() =>
      expect(state.streams().map((s) => s.streamId)).toEqual(['s', 'u']),
    );
    expect(state.offlineSince()).toBeNull();
    expect(state.streamsEditable()).toBe(true);
    expect(cache.streams.get('a')?.streams.map((s) => s.streamId)).toEqual([
      's',
      'u',
    ]);
  });

  it('forgets a stream the server forbids (403) instead of showing its copy', async () => {
    const { state, cache } = setup(
      {
        session: vi.fn().mockResolvedValue(account),
        streams: vi.fn().mockResolvedValue({ streams: [stream('s')] }),
        entries: vi.fn().mockRejectedValue(new ApiFailure(403)),
      },
      new FakeCache().seed(),
    );
    await state.restore();
    expect(cache.removeStream).toHaveBeenCalledWith('a', 's');
    expect(state.offlineSince()).toBeNull();
    expect(state.entries()).toEqual([]);
  });

  it('claims the cache for a confirmed login, saves the list and prefetches other streams', async () => {
    const cache = new FakeCache().seed();
    cache.ownerValue = { ...account, accountId: 'other' };
    const entries = vi.fn((id: string) => Promise.resolve(page(id)));
    const { state } = setup(
      {
        login: vi.fn().mockResolvedValue(account),
        streams: vi
          .fn()
          .mockResolvedValue({ streams: [stream('s'), stream('t')] }),
        entries,
      },
      cache,
    );
    await state.login({ username: 'nils', password: 'secret-secret' });
    await vi.waitFor(() => expect(cache.entries.has('a/t')).toBe(true));
    expect(cache.claim).toHaveBeenCalledWith(account);
    expect(cache.ownerValue?.accountId).toBe('a');
    expect(cache.streams.get('a')?.streams.map((s) => s.streamId)).toEqual([
      's',
      't',
    ]);
    expect(cache.entries.get('a/s')?.entries[0]?.content.text).toBe('Server');
  });

  it('wipes local data immediately on logout, before the server answers', async () => {
    let finish: (value: { loggedOut: true }) => void = () => undefined;
    const cache = new FakeCache().seed();
    const { state } = setup(
      {
        logout: vi.fn(
          () =>
            new Promise<{ loggedOut: true }>((resolve) => (finish = resolve)),
        ),
      },
      cache,
    );
    state.account.set(account);
    const pending = state.logout();
    expect(cache.wipe).toHaveBeenCalled();
    finish({ loggedOut: true });
    await pending;
  });

  it('keeps the cache when the session expires (401 on read)', async () => {
    const cache = new FakeCache().seed();
    const { state } = setup(
      { entries: vi.fn().mockRejectedValue(new ApiFailure(401)) },
      cache,
    );
    state.account.set(account);
    await state.select('s');
    expect(state.account()).toBeNull();
    expect(cache.wipe).not.toHaveBeenCalled();
    expect(cache.entries.has('a/s')).toBe(true);
  });

  it('drops prefetch results that arrive after logout', async () => {
    const cache = new FakeCache().seed();
    let releaseT: (value: ReturnType<typeof page>) => void = () => undefined;
    const entries = vi.fn((id: string) =>
      id === 't'
        ? new Promise<ReturnType<typeof page>>(
            (resolve) => (releaseT = resolve),
          )
        : Promise.resolve(page(id)),
    );
    const { state } = setup(
      {
        session: vi.fn().mockResolvedValue(account),
        streams: vi
          .fn()
          .mockResolvedValue({ streams: [stream('s'), stream('t')] }),
        entries,
        logout: vi.fn().mockResolvedValue({ loggedOut: true }),
      },
      cache,
    );
    await state.restore();
    await vi.waitFor(() => expect(entries).toHaveBeenCalledWith('t'));
    await state.logout();
    releaseT(page('t', 'Spät'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cache.entries.has('a/t')).toBe(false);
    expect(cache.saveEntries.mock.calls.some(([, sid]) => sid === 't')).toBe(
      false,
    );
  });
});
