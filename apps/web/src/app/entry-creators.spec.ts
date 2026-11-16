import { TestBed } from '@angular/core/testing';
import type {
  AttributedStreamEntriesResponse,
  Entry,
  EntryCreator,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NO_FOREIGN_CREATORS,
  foreignCreatorsOf,
  readCachedForeignCreators,
  serializeForeignCreators,
} from './entry-creators';
import { OfflineCache, type CachedEntries } from './offline-cache';
import { ApiFailure, NetworkFailure, ReadApi, type Stream } from './read-api';
import { readFreshPage } from './scoped-writes';
import { SessionState } from './session-state';

/**
 * #232: own/foreign classification, the opt-in read with its fallbacks,
 * background refresh and the read cache keep the marking.
 */

const item = (entryId: string, text: string): Entry => ({
  entryId,
  streamId: 'shared',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false },
});
const own: EntryCreator = { self: true, name: 'nils' };
const ben: EntryCreator = { self: false, name: 'Ben' };

function attributed(
  entries: Entry[],
  creators: Record<string, EntryCreator>,
  revision = 1,
): AttributedStreamEntriesResponse {
  const order = entries.map((entry) => entry.entryId);
  return {
    precondition: `p${revision}`,
    revision: String(revision),
    orderRevision: String(revision),
    order,
    entries,
    epoch: 'E1',
    orderPrecondition: `${revision}-O`,
    entryPreconditions: Object.fromEntries(order.map((id) => [id, `1-${id}`])),
    creators,
  };
}
/** The same page as an older server sends it (no `creators`). */
function plain(page: AttributedStreamEntriesResponse) {
  const copy: Partial<AttributedStreamEntriesResponse> = { ...page };
  delete copy.creators;
  return copy;
}

describe('classification (pure)', () => {
  it('keeps only entries of other accounts, never own ones', () => {
    const foreign = foreignCreatorsOf({ e1: own, e2: ben, e3: own });
    expect([...foreign]).toEqual([['e2', 'Ben']]);
  });

  it('stores and restores the names of entries still on the page only', () => {
    const foreign = new Map([
      ['e2', 'Ben'],
      ['gone', 'Carla'],
    ]);
    const stored = serializeForeignCreators(foreign, ['e1', 'e2']);
    expect(stored).toEqual({ e2: 'Ben' });
    expect([...readCachedForeignCreators(stored, ['e1', 'e2'])]).toEqual([
      ['e2', 'Ben'],
    ]);
  });

  it('ignores missing or malformed cached creators (copies from before)', () => {
    expect(readCachedForeignCreators(undefined, ['e1'])).toBe(
      NO_FOREIGN_CREATORS,
    );
    expect(
      [
        ...readCachedForeignCreators(
          { e1: 42, e2: '', e3: 'x'.repeat(33), e4: 'Ben', toString: 'x' },
          ['e1', 'e2', 'e3', 'e4', 'toString', 'constructor'],
        ),
      ].map(([id]) => id),
    ).toEqual(['e4', 'toString']);
  });

  it('reads an attributed page; a plain scoped or classic page marks nothing', () => {
    const page = attributed([item('e1', 'Milch'), item('e2', 'Brot')], {
      e1: own,
      e2: ben,
    });
    const fresh = readFreshPage(page)!;
    expect([...fresh.foreign]).toEqual([['e2', 'Ben']]);
    expect(fresh.scoped?.entryPreconditions).toEqual(page.entryPreconditions);
    expect(Object.keys(fresh.page)).not.toContain('creators');
    expect(readFreshPage(plain(page))!.foreign.size).toBe(0);
    const classic: Partial<AttributedStreamEntriesResponse> = plain(page);
    delete classic.epoch;
    delete classic.orderPrecondition;
    delete classic.entryPreconditions;
    expect(readFreshPage(classic)!.foreign.size).toBe(0);
    // Creators that do not match the live entries make the page invalid.
    expect(readFreshPage({ ...page, creators: { e1: own } })).toBeNull();
  });
});

describe('ReadApi opt-in (#232)', () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  afterEach(() => vi.unstubAllGlobals());

  it('asks for creators and keeps asking while the server answers', async () => {
    const fetchMock = vi.fn((path: string) =>
      Promise.resolve(json(200, { path })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = new ReadApi();
    await api.entries('s');
    await api.entries('s');
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/v1/streams/s/scoped-entries?include=creators',
      '/v1/streams/s/scoped-entries?include=creators',
    ]);
  });

  it('falls back to the plain scoped read for the page lifetime after a 400', async () => {
    const fetchMock = vi.fn((path: string) =>
      Promise.resolve(
        path.includes('include=creators')
          ? json(400, { error: { code: 'INVALID_REQUEST' } })
          : json(200, { path }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = new ReadApi();
    expect(await api.entries('s')).toEqual({
      path: '/v1/streams/s/scoped-entries',
    });
    await api.entries('s');
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/v1/streams/s/scoped-entries?include=creators',
      '/v1/streams/s/scoped-entries',
      '/v1/streams/s/scoped-entries',
    ]);
  });

  it('keeps asking for creators when the plain retry after a 400 fails too', async () => {
    // A 400 that the plain read shares (e.g. a bad stream id) is no sign of
    // an old server: the error goes to the caller and the opt-in stays on.
    const fetchMock = vi.fn((path: string) =>
      Promise.resolve(json(400, { error: { code: 'INVALID_REQUEST' }, path })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = new ReadApi();
    await expect(api.entries('s')).rejects.toMatchObject({ status: 400 });
    await expect(api.entries('s')).rejects.toMatchObject({ status: 400 });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/v1/streams/s/scoped-entries?include=creators',
      '/v1/streams/s/scoped-entries',
      '/v1/streams/s/scoped-entries?include=creators',
      '/v1/streams/s/scoped-entries',
    ]);
  });

  it('keeps the opt-in after 401, 500 and network errors', async () => {
    const outcomes: (number | Error)[] = [
      401,
      500,
      new TypeError('network'),
      200,
    ];
    const fetchMock = vi.fn((path: string) => {
      const outcome = outcomes.shift()!;
      return outcome instanceof Error
        ? Promise.reject(outcome)
        : Promise.resolve(json(outcome, { path }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const api = new ReadApi();
    await expect(api.entries('s')).rejects.toMatchObject({ status: 401 });
    await expect(api.entries('s')).rejects.toMatchObject({ status: 500 });
    await expect(api.entries('s')).rejects.toBeInstanceOf(NetworkFailure);
    expect(await api.entries('s')).toEqual({
      path: '/v1/streams/s/scoped-entries?include=creators',
    });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(
      Array(4).fill('/v1/streams/s/scoped-entries?include=creators'),
    );
  });

  it('goes straight to the classic read after a 404 and passes other errors on', async () => {
    let status = 403;
    const fetchMock = vi.fn((path: string) =>
      Promise.resolve(
        path.includes('/scoped-') ? json(status, {}) : json(200, { path }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = new ReadApi();
    await expect(api.entries('s')).rejects.toMatchObject({ status: 403 });
    status = 404;
    expect(await api.entries('s')).toEqual({ path: '/v1/streams/s/entries' });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/v1/streams/s/scoped-entries?include=creators',
      '/v1/streams/s/scoped-entries?include=creators',
      '/v1/streams/s/entries',
    ]);
    expect(new ApiFailure(400).status).toBe(400);
  });
});

const stream = (streamId: string, revision: string, role = 'editor'): Stream =>
  ({
    streamId,
    name: streamId === 'home' ? 'Standardstream' : 'Einkauf',
    createdAt: '2030-01-01T00:00:00Z',
    role,
    revision,
    orderRevision: revision,
  }) as Stream;
const account = {
  accountId: 'a',
  defaultStreamId: 'home',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};

class Server {
  revision = 1;
  entries: Entry[] = [item('e1', 'Milch'), item('e2', 'Brot')];
  creators: Record<string, EntryCreator> = { e1: own, e2: ben };
  /** An older server: same page without `creators`. */
  old = false;
  page(id: string) {
    const entries =
      id === 'shared'
        ? this.entries.map((entry) => ({ ...entry, streamId: id }))
        : [];
    const creators = Object.fromEntries(
      entries.map((entry) => [entry.entryId, this.creators[entry.entryId]!]),
    );
    const page = attributed(entries, creators, this.revision);
    return this.old ? plain(page) : page;
  }
  api = {
    entries: vi.fn((id: string) => Promise.resolve(this.page(id))),
    streams: vi.fn(() =>
      Promise.resolve({
        streams: [
          stream('home', '0', 'owner'),
          stream('shared', String(this.revision)),
        ],
      }),
    ),
    mutate: vi.fn((_streamId: string, input: { operationId: string }) => {
      this.revision++;
      this.entries = [...this.entries, item('e3', 'Eigenes')];
      this.creators = { ...this.creators, e3: own };
      return Promise.resolve({
        operationId: input.operationId,
        outcome: 'applied' as const,
        precondition: `p${this.revision}`,
        undo: null,
      });
    }),
  };
}

class Cache {
  saved: CachedEntries | null = null;
  saveEntries = vi.fn(
    (
      _account: string,
      _stream: string,
      entries: readonly Entry[],
      foreign: ReadonlyMap<string, string> = NO_FOREIGN_CREATORS,
    ) => {
      this.saved = {
        entries,
        savedAt: '2030-01-01T09:30:00Z',
        creators: serializeForeignCreators(
          foreign,
          entries.map((entry) => entry.entryId),
        ),
      };
      return Promise.resolve();
    },
  );
  saveStreams = vi.fn(() => Promise.resolve());
  retainStreams = vi.fn(() => Promise.resolve());
  removeStream = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(this.saved));
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
}

let online = true;
async function setup(configure: (server: Server) => void = () => undefined) {
  const server = new Server();
  configure(server);
  const cache = new Cache();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: server.api },
      { provide: OfflineCache, useValue: cache },
    ],
  });
  const session = TestBed.inject(SessionState);
  session.account.set(account);
  session.setConfirmedStreams([
    stream('home', '0', 'owner'),
    stream('shared', '1'),
  ]);
  await session.select('shared');
  return { session, server, cache };
}
const marked = (session: SessionState) => [...session.foreignCreators()];

beforeEach(() => {
  online = true;
  localStorage.clear();
  vi.stubGlobal('navigator', {
    get onLine() {
      return online;
    },
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

describe('SessionState creators (#232)', () => {
  it('marks only entries of other accounts and caches the marking', async () => {
    const { session, cache } = await setup();
    expect(marked(session)).toEqual([['e2', 'Ben']]);
    expect(cache.saved?.creators).toEqual({ e2: 'Ben' });
  });

  it('shows an own create as own right after it was confirmed', async () => {
    const { session } = await setup();
    session.beginCreate('item');
    session.setDraftText('Eigenes');
    await session.saveDraft();
    expect(session.entries().map((entry) => entry.entryId)).toContain('e3');
    expect(session.foreignCreators().has('e3')).toBe(false);
    expect(marked(session)).toEqual([['e2', 'Ben']]);
  });

  it('marks a foreign entry from the background refresh at once', async () => {
    const { session, server, cache } = await setup();
    server.revision = 2;
    server.entries = [...server.entries, item('e4', 'Käse')];
    server.creators = {
      ...server.creators,
      e4: { self: false, name: 'Carla' },
    };
    await session.pollStreams();
    expect(session.entries().map((entry) => entry.entryId)).toContain('e4');
    expect(marked(session)).toEqual([
      ['e2', 'Ben'],
      ['e4', 'Carla'],
    ]);
    expect(cache.saved?.creators).toEqual({ e2: 'Ben', e4: 'Carla' });
  });

  it('keeps the marking in the offline view from the read cache', async () => {
    const { session } = await setup();
    online = false;
    await session.select('home');
    await session.select('shared');
    expect(session.offlineSince()).toBe('2030-01-01T09:30:00Z');
    expect(session.entries().map((entry) => entry.entryId)).toEqual([
      'e1',
      'e2',
    ]);
    expect(marked(session)).toEqual([['e2', 'Ben']]);
  });

  it('marks nothing when the server sends no creators (older server)', async () => {
    const { session, cache } = await setup((server) => {
      server.old = true;
    });
    expect(session.entries()).toHaveLength(2);
    expect(session.foreignCreators().size).toBe(0);
    expect(cache.saved?.creators).toEqual({});
  });

  it('drops the creators with the entries when another stream opens', async () => {
    const { session } = await setup();
    expect(session.foreignCreators().size).toBe(1);
    await session.select('home');
    expect(session.foreignCreators().size).toBe(0);
  });
});
