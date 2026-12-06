import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import type { StreamEntriesResponse } from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import type { OutboxItem } from './offline-cache';
import { ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';
import { StreamAdmin } from './stream-admin';

/**
 * ADR-30 §5/§6/§7 (review #212): a poll answer read before a stream was
 * created or joined must never end access to it, and a stream only counts
 * as gone once a second fresh list confirms it.
 */

const stream = (streamId: string, role = 'owner'): Stream =>
  ({
    streamId,
    name: streamId === 'home' ? 'Standardstream' : streamId,
    createdAt: '2030-01-01T00:00:00Z',
    lastActivityAt: '2030-01-01T00:00:00.000Z',
    role,
    revision: '0',
    orderRevision: '0',
  }) as Stream;
const page = (): StreamEntriesResponse => ({
  precondition: 'p',
  revision: '0',
  orderRevision: '0',
  entries: [],
  order: [],
});
const queued = (streamId: string): OutboxItem =>
  ({ streamId, kind: 'create', state: 'queued' }) as unknown as OutboxItem;

/** `GET /v1/streams` answers are released by the test, oldest first. */
class Lists {
  pending: (() => void)[] = [];
  /** Server state when a request is read. */
  server: Stream[] = [stream('home')];
  auto = false;
  streams = vi.fn(() => {
    const snapshot = [...this.server];
    if (this.auto) return Promise.resolve({ streams: snapshot });
    return new Promise<{ streams: Stream[] }>((resolve) =>
      this.pending.push(() => resolve({ streams: snapshot })),
    );
  });
  async release(): Promise<void> {
    this.pending.shift()?.();
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }
}

class Cache extends TransferCacheDouble {
  saveEntries = vi.fn(() => Promise.resolve());
  saveStreams = vi.fn(() => Promise.resolve());
  retainStreams = vi.fn(() => Promise.resolve());
  removeStream = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
}

async function setup(initial: Stream[] = [stream('home')]) {
  const lists = new Lists();
  lists.server = [...initial];
  const cache = new Cache();
  const api = {
    entries: vi.fn(() => Promise.resolve(page())),
    streams: lists.streams,
    createStream: vi.fn((name: string) =>
      Promise.resolve({ stream: stream(name) }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      { provide: OfflineCache, useValue: cache },
    ],
  });
  const session = TestBed.inject(SessionState);
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01T00:00:00Z',
  });
  session.setConfirmedStreams(initial);
  await session.select(initial.at(-1)!.streamId);
  const streamGone = vi
    .spyOn(session.outbox, 'streamGone')
    .mockResolvedValue(undefined);
  return { session, lists, cache, api, streamGone };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

describe('stale poll answer (review #212, P2-1)', () => {
  it('does not end access to a stream created while the poll was in flight', async () => {
    const { session, lists, cache, streamGone } = await setup();
    const admin = TestBed.inject(StreamAdmin);
    const poll = session.pollStreams(); // read before the create
    await vi.waitFor(() => expect(lists.pending).toHaveLength(1));
    expect(await admin.create('fresh')).toBe(true);
    lists.server = [stream('home'), stream('fresh')];
    session.outbox.items.set([queued('fresh')]);
    cache.retainStreams.mockClear();
    await lists.release();
    await poll;
    expect(session.lostAccess()).toBeNull();
    expect(session.selected()).toBe('fresh');
    expect(session.message()).toBe('');
    expect(session.streams().map((s) => s.streamId)).toEqual(['home', 'fresh']);
    expect(cache.retainStreams).not.toHaveBeenCalled();
    expect(cache.removeStream).not.toHaveBeenCalled();
    expect(streamGone).not.toHaveBeenCalled();
  });

  it('does not end access to a stream joined while the poll was in flight', async () => {
    const { session, lists, cache, streamGone } = await setup();
    const poll = session.pollStreams(); // read before the accept
    await vi.waitFor(() => expect(lists.pending).toHaveLength(1));
    // InvitationPanel.accept: fresh list, then the joined stream opens.
    session.setConfirmedStreams([stream('home'), stream('joined', 'editor')]);
    await session.select('joined');
    lists.server = [stream('home'), stream('joined', 'editor')];
    session.outbox.items.set([queued('joined')]);
    cache.retainStreams.mockClear();
    await lists.release();
    await poll;
    expect(session.lostAccess()).toBeNull();
    expect(session.selected()).toBe('joined');
    expect(session.streams().map((s) => s.streamId)).toContain('joined');
    expect(cache.retainStreams).not.toHaveBeenCalled();
    expect(cache.removeStream).not.toHaveBeenCalled();
    expect(streamGone).not.toHaveBeenCalled();
  });

  it('does not end access when a single list misses a stream that the confirming list shows', async () => {
    const { session, lists, streamGone } = await setup([
      stream('home'),
      stream('shared', 'editor'),
    ]);
    session.outbox.items.set([queued('shared')]);
    lists.server = [stream('home')]; // one replica answer without it
    const poll = session.pollStreams(); // first read misses it
    await vi.waitFor(() => expect(lists.pending).toHaveLength(1));
    lists.server = [stream('home'), stream('shared', 'editor')];
    await lists.release();
    expect(lists.streams).toHaveBeenCalledTimes(2);
    await lists.release(); // the confirming read lists it again
    await poll;
    expect(session.lostAccess()).toBeNull();
    expect(session.selected()).toBe('shared');
    expect(session.streams().map((s) => s.streamId)).toContain('shared');
    expect(streamGone).not.toHaveBeenCalled();
  });

  it('still ends a stream whose loss a second fresh list confirms', async () => {
    const { session, lists, cache, streamGone } = await setup([
      stream('home'),
      stream('shared', 'editor'),
    ]);
    session.outbox.items.set([queued('shared')]);
    lists.server = [stream('home')];
    lists.auto = true;
    await session.pollStreams();
    expect(lists.streams).toHaveBeenCalledTimes(2);
    expect(session.selected()).toBe('home');
    expect(session.lostAccess()?.streamName).toBe('shared');
    expect(session.message()).toBe('Kein Zugriff mehr auf ‚shared‘');
    expect(cache.removeStream).toHaveBeenCalledWith('a', 'shared');
    expect(cache.retainStreams).toHaveBeenLastCalledWith('a', ['home']);
    expect(streamGone).toHaveBeenCalledWith('shared');
  });

  it('confirms a lost queued stream that is not open the same way', async () => {
    const { session, lists, streamGone } = await setup([
      stream('home'),
      stream('shared', 'editor'),
    ]);
    await session.select('home');
    session.outbox.items.set([queued('shared')]);
    lists.server = [stream('home')];
    lists.auto = true;
    await session.pollStreams();
    expect(lists.streams).toHaveBeenCalledTimes(2);
    expect(streamGone).toHaveBeenCalledWith('shared');
    expect(session.lostAccess()).toBeNull();
  });
});

describe('unchanged stream list (review #212, P3-3)', () => {
  it('does not store the list or scan the cache when nothing changed', async () => {
    const { session, lists, cache } = await setup([
      stream('home'),
      stream('shared', 'editor'),
    ]);
    lists.auto = true;
    cache.saveStreams.mockClear();
    cache.retainStreams.mockClear();
    await session.pollStreams();
    await session.pollStreams();
    expect(lists.streams).toHaveBeenCalledTimes(2);
    expect(cache.saveStreams).not.toHaveBeenCalled();
    expect(cache.retainStreams).not.toHaveBeenCalled();
    lists.server = [stream('home'), { ...stream('shared'), name: 'Neu' }];
    await session.pollStreams();
    expect(cache.saveStreams).toHaveBeenCalledTimes(1);
    expect(cache.retainStreams).toHaveBeenCalledTimes(1);
  });
});
