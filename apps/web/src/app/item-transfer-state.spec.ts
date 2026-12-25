import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ItemTransferPrepareRequest,
  ItemTransferTarget,
} from '@dream-stream/contracts';
import { ItemTransferApi } from './item-transfer-api';
import { ItemTransferState } from './item-transfer-state';
import { OfflineCache, type TransferFence } from './offline-cache';
import { ArchivedStreamsState } from './archived-streams-state';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';

/**
 * #273 (ADR-34 §6): the transfer state service with a controlled API.
 * Covers the synchronous lock, unclear outcomes without retry, stale
 * refusals, fencing of late answers and cache invalidation.
 */
const SOURCE = 'stream-src';
const targets: ItemTransferTarget[] = [
  {
    streamId: SOURCE,
    name: 'Einkauf',
    role: 'owner',
    shared: false,
    precondition: 'p-src',
  },
  {
    streamId: 'stream-a',
    name: 'Äpfel',
    role: 'editor',
    shared: true,
    precondition: 'p-a',
  },
  {
    streamId: 'stream-b',
    name: 'Baumarkt',
    role: 'owner',
    shared: false,
    precondition: 'p-b',
  },
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function setup(storage = true) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => undefined)),
  );
  const api = {
    targets: vi.fn(() => Promise.resolve({ sourceStreamId: SOURCE, targets })),
    imageEntries: vi.fn(() => Promise.resolve(new Set<string>(['a']))),
    prepare: vi.fn(),
    commit: vi.fn(),
    resolve: vi.fn(),
    abort: vi.fn((_source: string, operationId: string) =>
      Promise.resolve({ operationId, outcome: 'cancelled' as const }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [{ provide: ItemTransferApi, useValue: api }],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('de');
  session.account.set({
    accountId: 'acc-1',
    username: 'test',
    defaultStreamId: SOURCE,
    authenticationGeneration: '1',
    sessionExpiresAt: '2030-01-01T00:00:00Z',
  });
  session.selected.set(SOURCE);
  let generation = 7;
  vi.spyOn(session, 'sessionGeneration').mockImplementation(() => generation);
  vi.spyOn(session, 'transferTokens').mockReturnValue({
    epoch: 'e',
    orderPrecondition: '3-order',
    entryPreconditions: { a: '1-a', b: '2-b', c: '3-c' },
  });
  const reload = vi.spyOn(session, 'reloadEntries').mockResolvedValue();
  const poll = vi.spyOn(session, 'pollStreams').mockResolvedValue();
  const reject = vi.spyOn(session, 'rejectSession').mockReturnValue(true);
  const removeStream = vi
    .spyOn(TestBed.inject(OfflineCache), 'removeStream')
    .mockResolvedValue();
  const cache = TestBed.inject(OfflineCache);
  let fence: TransferFence | null = null;
  const fenceRead = vi.spyOn(cache, 'transferFenceRead');
  const fenceSettle = vi.spyOn(cache, 'transferFenceSettle');
  if (storage) {
    vi.spyOn(cache, 'transferFenceCreate').mockImplementation((next) => {
      if (fence) return Promise.resolve(false);
      fence = next;
      return Promise.resolve(true);
    });
    fenceRead.mockImplementation((accountId) =>
      Promise.resolve(fence?.accountId === accountId ? fence : null),
    );
    vi.spyOn(cache, 'transferFenceMark').mockImplementation(
      (_a, _op, outcome) => {
        if (!fence) return Promise.resolve(false);
        fence = { ...fence, outcome };
        return Promise.resolve(true);
      },
    );
    fenceSettle.mockImplementation(() => {
      fence = null;
      return Promise.resolve(true);
    });
  }
  api.resolve.mockImplementation((_s: string, operationId: string) =>
    Promise.resolve({ operationId, outcome: 'cancelled' }),
  );
  const state = TestBed.inject(ItemTransferState);
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const start = async (entryIds = ['a', 'c']) => {
    expect(
      await state.start({
        sourceStreamId: SOURCE,
        sourceName: 'Einkauf',
        entryIds,
        withDue: false,
      }),
    ).toBe(true);
  };
  const choose = async (...ids: string[]) => {
    await start();
    for (const id of ids) state.toggle(id);
    state.review();
    expect(state.phase()).toBe('confirming');
  };
  return {
    api,
    cache,
    fenceRead,
    fenceSettle,
    session,
    state,
    settle,
    start,
    choose,
    reload,
    poll,
    reject,
    removeStream,
    bumpGeneration: () => generation++,
  };
}

describe('ItemTransferState', () => {
  beforeEach(() => TestBed.resetTestingModule());
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [[], [SOURCE, 'stream-a', 'stream-b']],
    [['stream-a'], [SOURCE, 'stream-b']],
    // An archived source stays usable, „behalten“ included (ADR-40).
    [
      [SOURCE, 'stream-b'],
      [SOURCE, 'stream-a'],
    ],
  ])(
    'offers no archived stream as a target (archived: %j)',
    async (archived, expected) => {
      const t = setup();
      Object.assign(TestBed.inject(ReadApi), {
        archivedStreams: vi.fn(() => Promise.resolve({ streamIds: archived })),
      });
      const archive = TestBed.inject(ArchivedStreamsState);
      archive.setAccount('acc-1');
      await archive.refresh('acc-1');
      await t.start();
      expect(t.state.phase()).toBe('choosing');
      expect(
        t.state
          .targets()
          .map((each) => each.streamId)
          .sort(),
      ).toEqual([...expected].sort());
    },
  );

  it.each([false, true])(
    'refuses a selected entry with retained images (detached: %s) before loading transfer targets',
    async (detached) => {
      const t = setup();
      const images = t.session.imageOperations;
      URL.createObjectURL = vi.fn(() => 'blob:integration');
      images.bind({
        capture: (stream) => ({
          accountId: 'acc-1',
          generation: 7,
          stream,
          tokens: t.session.transferTokens()!,
        }),
        current: () => true,
        changed: vi.fn(),
        expired: vi.fn(),
      });
      images.stage(SOURCE, 'a').add(new Blob(['photo']));
      if (detached) {
        expect(
          images.start(SOURCE, { kind: 'attach', entryId: 'a', imageId: '' }),
        ).toBe(true);
        expect(images.operations()).toHaveLength(1);
        expect(t.session.imageEntryPending('a')).toBe(true);
        expect(t.session.imageEntryPending('b')).toBe(false);
      }
      expect(
        await t.state.start({
          sourceStreamId: SOURCE,
          sourceName: 'Einkauf',
          entryIds: ['a'],
          withDue: false,
        }),
      ).toBe(false);
      expect(t.api.targets).not.toHaveBeenCalled();
    },
  );

  it('rechecks image fences for source and target at confirmation without blocking unrelated streams', async () => {
    const t = setup();
    const images = t.session.imageOperations;
    URL.createObjectURL = vi.fn(() => 'blob:integration');
    images.bind({
      capture: (stream) => ({
        accountId: 'acc-1',
        generation: 7,
        stream,
        tokens: t.session.transferTokens()!,
      }),
      current: () => true,
      changed: vi.fn(),
      expired: vi.fn(),
    });
    images.stage('unrelated', 'a').add(new Blob(['photo']));
    await t.choose('stream-a');
    images.stage('stream-a').add(new Blob(['target photo']));
    t.api.prepare.mockResolvedValue({ outcome: 'applied' });
    await t.state.run();
    expect(t.api.prepare).not.toHaveBeenCalled();
    expect(t.state.message()).toMatch(/Bild/);
    images.discardSelection('stream-a');
    images.stage(SOURCE, 'a').add(new Blob(['source photo']));
    await t.state.run();
    expect(t.api.prepare).not.toHaveBeenCalled();
    images.discardSelection(SOURCE, 'a');
    t.api.prepare.mockResolvedValue({ outcome: 'applied' });
    await t.state.run();
    expect(t.api.prepare).toHaveBeenCalledOnce();
    expect(t.state.phase()).toBe('done');
  });

  it('blocks transfer before any request when durable recovery storage is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const t = setup(false);
    await t.choose('stream-a');
    t.api.prepare.mockRejectedValue(new NetworkFailure(new Error('down')));
    await t.state.run();
    expect(t.api.prepare).not.toHaveBeenCalled();
    expect(t.api.commit).not.toHaveBeenCalled();
    expect(t.state.message()).toMatch(/speicher/i);
  });

  it('restores the original operation without tokens and never replays a mutation', async () => {
    const t = setup();
    t.fenceRead.mockResolvedValue({
      accountId: 'acc-1',
      operationId: 'original-op',
      sourceStreamId: SOURCE,
      targetStreamIds: ['stream-a'],
    });
    TestBed.tick();
    await t.settle();
    expect(t.state.phase()).toBe('unclear');
    await t.state.resolve();
    expect(t.api.resolve).toHaveBeenCalledWith(SOURCE, 'original-op');
    expect(t.api.prepare).not.toHaveBeenCalled();
    expect(t.api.commit).not.toHaveBeenCalled();
  });

  it('retains recovery until failed local cleanup can be retried without resolve or commit', async () => {
    const t = setup();
    await t.choose('stream-a');
    t.api.prepare.mockResolvedValue({ outcome: 'applied' });
    t.fenceSettle.mockResolvedValueOnce(false);
    await t.state.run();
    expect(t.state.phase()).toBe('unclear');
    expect(t.state.message()).toMatch(/Speicher/);
    await t.state.resolve();
    expect(t.state.phase()).toBe('done');
    expect(t.api.resolve).not.toHaveBeenCalled();
    expect(t.api.commit).not.toHaveBeenCalled();
  });

  it('keeps failed prepare unresolved if the sealing request is unreachable', async () => {
    const t = setup();
    await t.choose('stream-a');
    t.api.prepare.mockRejectedValue(new NetworkFailure('down'));
    t.api.resolve.mockRejectedValue(new NetworkFailure('down'));
    await t.state.run();
    expect(t.state.phase()).toBe('unclear');
    expect(await t.cache.transferFenceRead('acc-1')).not.toBeNull();
    expect(t.api.commit).not.toHaveBeenCalled();
  });

  it.each([401, 403])(
    'keeps recovery unresolved on resolve authority failure %s',
    async (status) => {
      const t = setup();
      await t.choose('stream-a');
      t.api.prepare.mockRejectedValue(new ApiFailure(status));
      t.api.resolve.mockRejectedValue(new ApiFailure(status));
      await t.state.run();
      expect(t.state.phase()).toBe('unclear');
      expect(await t.cache.transferFenceRead('acc-1')).not.toBeNull();
      expect(t.state.message()).not.toContain('Nichts verschoben');
      expect(t.api.commit).not.toHaveBeenCalled();
    },
  );

  it('uses terminal proof rather than a refusal to describe a possibly applied operation', async () => {
    const t = setup();
    await t.choose('stream-a');
    t.api.prepare.mockRejectedValue(new ApiFailure(409));
    t.api.resolve.mockResolvedValue({ outcome: 'applied' });
    await t.state.run();
    expect(t.state.phase()).toBe('done');
    expect(t.state.message()).toContain('vom Server bestätigt');
    expect(t.state.message()).not.toContain('Nichts verschoben');
  });

  it('drops a denied-install recovery read that finishes after an account change', async () => {
    const t = setup();
    await t.choose('stream-a');
    vi.spyOn(t.cache, 'transferFenceCreate').mockResolvedValue(false);
    const read = deferred<TransferFence | null>();
    t.fenceRead.mockReturnValue(read.promise);
    const running = t.state.run();
    await t.settle();
    t.bumpGeneration();
    t.session.account.set(null);
    TestBed.tick();
    read.resolve(null);
    await running;
    expect(t.state.phase()).toBe('idle');
    expect(t.state.message()).toBe('');
    expect(t.api.prepare).not.toHaveBeenCalled();
  });

  it('lists the writable streams and keeps chosen ones while filtered out', async () => {
    const t = setup();
    await t.start();
    expect(t.state.phase()).toBe('choosing');
    expect(t.state.withImages()).toBe(true);
    t.state.toggle('stream-a');
    t.state.setQuery('BAU');
    expect(t.state.shown().map((x) => x.streamId)).toEqual(['stream-b']);
    expect([...t.state.chosen()]).toEqual(['stream-a']);
    t.state.toggle('stream-b');
    t.state.setQuery('');
    expect(t.state.chosenTargets().map((x) => x.streamId)).toEqual([
      'stream-a',
      'stream-b',
    ]);
    t.state.resetChosen();
    expect(t.state.chosen().size).toBe(0);
    t.state.review();
    expect(t.state.phase()).toBe('choosing');
  });

  it('orders targets by the same activity as the overview (#283 part 1)', async () => {
    const t = setup();
    t.session.streams.set([
      {
        streamId: SOURCE,
        name: 'Einkauf',
        createdAt: '2029-01-01T00:00:00Z',
        lastActivityAt: '2029-01-01T00:00:00.000Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
      {
        streamId: 'stream-a',
        name: 'Äpfel',
        createdAt: '2029-01-02T00:00:00Z',
        lastActivityAt: '2030-06-01T00:00:00.000Z',
        role: 'editor',
        revision: '0',
        orderRevision: '0',
      },
      {
        streamId: 'stream-b',
        name: 'Baumarkt',
        createdAt: '2029-01-03T00:00:00Z',
        lastActivityAt: '2029-06-01T00:00:00.000Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    ]);
    await t.start();
    expect(t.state.targets().map((x) => x.streamId)).toEqual([
      'stream-a',
      'stream-b',
      SOURCE,
    ]);
  });

  it('sends one prepare and one commit for a double click, then refreshes', async () => {
    const t = setup();
    await t.choose(SOURCE, 'stream-a');
    const prepare = deferred<unknown>();
    t.api.prepare.mockReturnValue(prepare.promise);
    t.api.commit.mockImplementation((_s: string, operationId: string) =>
      Promise.resolve({ operationId, outcome: 'applied' }),
    );
    const first = t.state.run();
    const second = t.state.run();
    await t.settle();
    expect(t.api.prepare).toHaveBeenCalledTimes(1);
    const request = t.api.prepare.mock
      .calls[0]![1] as ItemTransferPrepareRequest;
    expect(request).toMatchObject({
      entryIds: ['a', 'c'],
      sourceOrderPrecondition: '3-order',
      entryPreconditions: { a: '1-a', c: '3-c' },
      includeSource: true,
      targets: [{ streamId: 'stream-a', precondition: 'p-a' }],
    });
    expect(t.state.phase()).toBe('preparing');
    prepare.resolve({
      operationId: request.operationId,
      outcome: 'prepared',
      prepareToken: 'tok',
      expiresAt: '2026-11-21T10:15:00.000Z',
      imageCopies: 0,
    });
    await Promise.all([first, second]);
    expect(t.api.commit).toHaveBeenCalledTimes(1);
    expect(t.api.commit).toHaveBeenCalledWith(
      SOURCE,
      request.operationId,
      'tok',
    );
    expect(t.state.phase()).toBe('done');
    // Both source and target copies are dropped before the fresh source read.
    expect(t.fenceSettle).toHaveBeenCalledWith(
      'acc-1',
      request.operationId,
      'applied',
    );
    expect(t.fenceSettle.mock.invocationCallOrder[0]).toBeLessThan(
      t.reload.mock.invocationCallOrder[0]!,
    );
    expect(t.reload).toHaveBeenCalledTimes(1);
    expect(t.poll).toHaveBeenCalledTimes(1);
  });

  it('keeps an unclear commit visible, never retries, and resolves on request', async () => {
    const t = setup();
    await t.choose('stream-b');
    t.api.prepare.mockImplementation(
      (_s: string, request: ItemTransferPrepareRequest) =>
        Promise.resolve({
          operationId: request.operationId,
          outcome: 'prepared',
          prepareToken: 'tok',
          expiresAt: 'x',
          imageCopies: 1,
        }),
    );
    t.api.commit.mockRejectedValue(new NetworkFailure(new Error('lost')));
    await t.state.run();
    expect(t.state.phase()).toBe('unclear');
    expect(t.state.unsettled()).toBe(true);
    expect(t.api.commit).toHaveBeenCalledTimes(1);
    // Closing is no rollback and no new transfer can start.
    expect(t.state.dismiss()).toBe(false);
    expect(
      await t.state.start({
        sourceStreamId: SOURCE,
        sourceName: 'Einkauf',
        entryIds: ['b'],
        withDue: false,
      }),
    ).toBe(false);
    await t.settle();
    expect(t.api.commit).toHaveBeenCalledTimes(1);
    const operationId = (
      t.api.prepare.mock.calls[0]![1] as ItemTransferPrepareRequest
    ).operationId;
    t.api.resolve.mockRejectedValueOnce(new NetworkFailure(new Error('x')));
    await t.state.resolve();
    expect(t.state.phase()).toBe('unclear');
    t.api.resolve.mockResolvedValueOnce({ operationId, outcome: 'applied' });
    await t.state.resolve();
    expect(t.api.resolve).toHaveBeenCalledWith(SOURCE, operationId);
    expect(t.state.phase()).toBe('done');
    expect(t.fenceSettle).toHaveBeenCalledWith('acc-1', operationId, 'applied');
    expect(t.api.commit).toHaveBeenCalledTimes(1);
  });

  it('treats a 409 as definitive: nothing moved, reload and confirm anew', async () => {
    const t = setup();
    await t.choose('stream-a');
    t.api.prepare.mockRejectedValue(new ApiFailure(409));
    await t.state.run();
    expect(t.state.phase()).toBe('failed');
    expect(t.state.stale()).toBe(true);
    expect(t.state.message()).toContain('Nichts verschoben');
    expect(t.api.commit).not.toHaveBeenCalled();
    await t.state.reload();
    expect(t.reload).toHaveBeenCalledTimes(1);
    expect(t.state.phase()).toBe('idle');
  });

  it('reports a failed prepare as nothing moved and seals the plan', async () => {
    const t = setup();
    await t.choose('stream-a');
    t.api.prepare.mockRejectedValue(new NetworkFailure(new Error('down')));
    await t.state.run();
    expect(t.state.phase()).toBe('failed');
    expect(t.state.message()).toBe(
      'Vorbereitung unterbrochen. Nichts verschoben.',
    );
    expect(t.api.resolve).toHaveBeenCalledTimes(1);
    expect(t.api.commit).not.toHaveBeenCalled();
  });

  it('drops a late answer after logout or account switch', async () => {
    const t = setup();
    await t.choose('stream-a');
    const prepare = deferred<unknown>();
    t.api.prepare.mockReturnValue(prepare.promise);
    const running = t.state.run();
    await t.settle();
    // Logout elsewhere: generation moves, then the account changes.
    t.bumpGeneration();
    t.session.account.set({
      accountId: 'acc-2',
      username: 'other',
      defaultStreamId: 'x',
      authenticationGeneration: '1',
      sessionExpiresAt: '2030-01-01T00:00:00Z',
    });
    TestBed.tick();
    expect(t.state.phase()).toBe('idle');
    const request = t.api.prepare.mock
      .calls[0]![1] as ItemTransferPrepareRequest;
    prepare.resolve({
      operationId: request.operationId,
      outcome: 'prepared',
      prepareToken: 'tok',
      expiresAt: 'x',
      imageCopies: 0,
    });
    await running;
    expect(t.api.commit).not.toHaveBeenCalled();
    expect(t.state.phase()).toBe('idle');
    expect(t.removeStream).not.toHaveBeenCalled();
    expect(t.reload).not.toHaveBeenCalled();
  });

  it('drops a late answer after a re-login of the same account', async () => {
    const t = setup();
    await t.choose('stream-a');
    const prepare = deferred<unknown>();
    t.api.prepare.mockReturnValue(prepare.promise);
    const running = t.state.run();
    await t.settle();
    // Logout and login again as the same account: only the generation moves.
    t.bumpGeneration();
    const request = t.api.prepare.mock
      .calls[0]![1] as ItemTransferPrepareRequest;
    prepare.resolve({
      operationId: request.operationId,
      outcome: 'prepared',
      prepareToken: 'tok',
      expiresAt: 'x',
      imageCopies: 0,
    });
    await running;
    expect(t.api.commit).not.toHaveBeenCalled();
    // The outdated dialog ends; its lock never blocks the new session.
    expect(t.state.phase()).toBe('idle');
    expect(t.state.unsettled()).toBe(false);
    expect(t.removeStream).not.toHaveBeenCalled();
  });

  it('ends the session on 401 without claiming success', async () => {
    const t = setup();
    await t.choose('stream-a');
    t.api.prepare.mockRejectedValue(new ApiFailure(401));
    await t.state.run();
    expect(t.state.phase()).toBe('failed');
    expect(t.reject).toHaveBeenCalledWith(7);
  });

  it('refuses a selection that does not fit into one request', async () => {
    const t = setup();
    const many: ItemTransferTarget[] = Array.from({ length: 300 }, (_, i) => ({
      streamId: `stream-${crypto.randomUUID()}`,
      name: `Ziel ${i}`,
      role: 'owner',
      shared: false,
      precondition: crypto.randomUUID(),
    }));
    t.api.targets.mockResolvedValue({ sourceStreamId: SOURCE, targets: many });
    await t.start();
    for (const target of many) t.state.toggle(target.streamId);
    expect(t.state.tooLarge()).toBe(true);
    t.state.review();
    expect(t.state.phase()).toBe('choosing');
  });
});
