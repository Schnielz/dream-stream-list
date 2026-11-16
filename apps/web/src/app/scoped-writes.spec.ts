import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  OnlineCommand,
  ScopedStreamEntriesResponse,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { ApiFailure, ReadApi } from './read-api';
import {
  SCOPED_BODY_BUDGET,
  buildMutation,
  isScopedRequest,
  readFreshPage,
  type ScopedTokens,
} from './scoped-writes';

/** ADR-30 §4 Phase 2 (#223): request building and route fallback. */
const tokens: ScopedTokens = {
  epoch: 'E1',
  orderPrecondition: 'O1',
  entryPreconditions: { a: 'Ta', b: 'Tb' },
};
const item = { text: 'Milch', checked: false };
const commands: Record<string, OnlineCommand> = {
  create: { kind: 'create', type: 'item', content: item },
  heading: { kind: 'create', type: 'heading', content: { text: 'H' } },
  undo: { kind: 'undo', deleteOperationId: 'del-1' },
  edit: { kind: 'edit', entryId: 'a', type: 'item', content: item },
  delete: { kind: 'delete', entryId: 'b' },
  deleteMany: { kind: 'deleteMany', entryIds: ['b', 'a'] },
  reorder: { kind: 'reorder', order: ['b', 'a'] },
};

describe('scoped request building', () => {
  it('pairs every command with the precondition of the ADR request table', () => {
    const build = (name: string) =>
      buildMutation('op', commands[name]!, 'stream-token', tokens).precondition;
    expect(build('create')).toEqual({ scope: 'epoch', epoch: 'E1' });
    expect(build('heading')).toEqual({ scope: 'epoch', epoch: 'E1' });
    expect(build('undo')).toEqual({ scope: 'epoch', epoch: 'E1' });
    expect(build('edit')).toEqual({ scope: 'entries', entries: { a: 'Ta' } });
    expect(build('delete')).toEqual({ scope: 'entries', entries: { b: 'Tb' } });
    expect(build('deleteMany')).toEqual({
      scope: 'entries',
      entries: { b: 'Tb', a: 'Ta' },
    });
    expect(build('reorder')).toEqual({ scope: 'order', order: 'O1' });
    const request = buildMutation('op', commands['edit']!, 'stream', tokens);
    expect(request).toEqual({
      operationId: 'op',
      precondition: { scope: 'entries', entries: { a: 'Ta' } },
      command: commands['edit'],
    });
    expect(isScopedRequest(request)).toBe(true);
  });

  it('uses the classic stream token without scoped tokens, for a classic undo and for unknown entries', () => {
    const classic = (request: unknown) =>
      expect(request).toEqual(
        expect.objectContaining({ precondition: 'stream-token' }),
      );
    classic(buildMutation('op', commands['edit']!, 'stream-token', null));
    classic(
      buildMutation('op', commands['undo']!, 'stream-token', tokens, true),
    );
    classic(
      buildMutation(
        'op',
        { kind: 'edit', entryId: 'zzz', type: 'item', content: item },
        'stream-token',
        tokens,
      ),
    );
    classic(
      buildMutation(
        'op',
        { kind: 'delete', entryId: 'toString' },
        'stream-token',
        tokens,
      ),
    );
  });

  it('keeps a large deleteMany below the body limit by using the classic route', () => {
    const ids = Array.from({ length: 400 }, () => crypto.randomUUID());
    const many: ScopedTokens = {
      ...tokens,
      entryPreconditions: Object.fromEntries(
        ids.map((id) => [id, 'x'.repeat(22)]),
      ),
    };
    const request = buildMutation(
      'op',
      { kind: 'deleteMany', entryIds: ids },
      'stream-token',
      many,
    );
    expect(request.precondition).toBe('stream-token');
    expect(JSON.stringify(request).length).toBeLessThan(16 * 1024);
    const small = buildMutation(
      'op',
      { kind: 'deleteMany', entryIds: ids.slice(0, 50) },
      'stream-token',
      many,
    );
    expect(isScopedRequest(small)).toBe(true);
    expect(JSON.stringify(small).length).toBeLessThan(SCOPED_BODY_BUDGET);
  });

  it('reads classic and scoped pages strictly and splits the tokens off', () => {
    const classic: StreamEntriesResponse = {
      precondition: 'p1',
      revision: '1',
      orderRevision: '1',
      order: ['a'],
      entries: [
        {
          entryId: 'a',
          streamId: 's',
          type: 'item',
          createdAt: '2030-01-01T00:00:00Z',
          content: item,
        },
      ],
    };
    const scoped: ScopedStreamEntriesResponse = {
      ...classic,
      epoch: 'E1',
      orderPrecondition: 'O1',
      entryPreconditions: { a: 'Ta' },
    };
    // #232: neither carries creators, so nothing is marked as foreign
    // (#237: and nobody is named).
    expect(readFreshPage(classic)).toEqual({
      page: classic,
      scoped: null,
      foreign: new Map(),
      attributed: false,
      ownName: null,
    });
    expect(readFreshPage(scoped)).toEqual({
      page: classic,
      scoped: {
        epoch: 'E1',
        orderPrecondition: 'O1',
        entryPreconditions: { a: 'Ta' },
      },
      foreign: new Map(),
      attributed: false,
      ownName: null,
    });
    expect(readFreshPage({ ...scoped, entryPreconditions: {} })).toBeNull();
    expect(readFreshPage({ ...classic, epoch: 'E1' })).toBeNull();
    expect(readFreshPage({ ...scoped, extra: 1 })).toBeNull();
  });
});

describe('scoped routes with fallback (ReadApi)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  it('reads scoped entries and writes scoped requests over the new routes', async () => {
    const fetchMock = vi.fn((path: string) =>
      Promise.resolve(
        path.endsWith('/scoped-mutations')
          ? json(200, { operationId: 'op', outcome: 'applied' })
          : json(200, { page: path }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = new ReadApi();
    await api.entries('s 1');
    await api.mutate(
      's 1',
      buildMutation('op', commands['create']!, 'p', tokens),
    );
    await api.mutate(
      's 1',
      buildMutation('op', commands['create']!, 'p', null),
    );
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/v1/streams/s%201/scoped-entries?include=creators',
      '/v1/streams/s%201/scoped-mutations',
      '/v1/streams/s%201/mutations',
    ]);
  });

  it('falls back to the classic routes for the rest of the session after a 404', async () => {
    const fetchMock = vi.fn((path: string) =>
      Promise.resolve(
        path.includes('/scoped-')
          ? new Response('Not Found', { status: 404 })
          : json(200, { page: path }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = new ReadApi();
    expect(await api.entries('s')).toEqual({
      page: '/v1/streams/s/entries',
    });
    await api.entries('s');
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/v1/streams/s/scoped-entries?include=creators',
      '/v1/streams/s/entries',
      '/v1/streams/s/entries',
    ]);
  });

  it('remembers a 404 of the scoped write route and never falls back on other errors', async () => {
    let status = 409;
    const fetchMock = vi.fn((path: string) =>
      Promise.resolve(
        path.includes('/scoped-') ? json(status, {}) : json(200, { path }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const api = new ReadApi();
    const scoped = buildMutation('op', commands['create']!, 'p', tokens);
    await expect(api.mutate('s', scoped)).rejects.toMatchObject({
      status: 409,
    });
    // A 403/5xx of the scoped read is a real answer, not an old server.
    status = 503;
    await expect(api.entries('s')).rejects.toBeInstanceOf(ApiFailure);
    status = 404;
    await expect(api.mutate('s', scoped)).rejects.toMatchObject({
      status: 404,
    });
    expect(await api.entries('s')).toEqual({ path: '/v1/streams/s/entries' });
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/v1/streams/s/scoped-mutations',
      '/v1/streams/s/scoped-entries?include=creators',
      '/v1/streams/s/scoped-mutations',
      '/v1/streams/s/entries',
    ]);
  });
});
