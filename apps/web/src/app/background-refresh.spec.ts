import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import type { Entry, StreamEntriesResponse } from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineCache, type CachedEntries } from './offline-cache';
import { ItemTransferApi } from './item-transfer-api';
import { ItemTransferState } from './item-transfer-state';
import { ApiFailure, NetworkFailure, ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';

/**
 * ADR-30 §5/§6: background refresh and polling of the open stream. Never
 * touches ready/precondition/needsReview/messages before it applies, waits
 * while something is open, drops late answers, and ends a lost stream.
 */

const item = (entryId: string, text: string): Entry => ({
  entryId,
  streamId: 'shared',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false },
});
const stream = (streamId: string, revision: string, role = 'editor'): Stream =>
  ({
    streamId,
    name: streamId === 'home' ? 'Standardstream' : 'Einkauf',
    createdAt: '2030-01-01T00:00:00Z',
    lastActivityAt: '2030-01-01T00:00:00.000Z',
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
  entries: Entry[] = [item('e1', 'Milch')];
  listed = true;
  pending: ((value: StreamEntriesResponse) => void)[] = [];
  hold = false;
  page(id: string): StreamEntriesResponse {
    const entries =
      id === 'shared'
        ? this.entries.map((entry) => ({ ...entry, streamId: id }))
        : [];
    return {
      precondition: `p${this.revision}`,
      revision: String(this.revision),
      orderRevision: String(this.revision),
      entries,
      order: entries.map((entry) => entry.entryId),
    };
  }
  api = {
    entries: vi.fn((id: string) => {
      const page = this.page(id);
      if (!this.hold) return Promise.resolve(page);
      return new Promise<StreamEntriesResponse>((resolve) =>
        this.pending.push(() => resolve(page)),
      );
    }),
    streams: vi.fn(() =>
      Promise.resolve({
        streams: [
          stream('home', '0', 'owner'),
          ...(this.listed ? [stream('shared', String(this.revision))] : []),
        ],
      }),
    ),
    mutate: vi.fn<
      (streamId: string, input: { operationId: string }) => Promise<unknown>
    >(() => Promise.reject(new ApiFailure(409))),
  };
  release(): void {
    for (const resolve of this.pending.splice(0)) resolve(undefined as never);
  }
}

class Cache extends TransferCacheDouble {
  saveEntries = vi.fn(() => Promise.resolve());
  saveStreams = vi.fn(() => Promise.resolve());
  retainStreams = vi.fn(() => Promise.resolve());
  removeStream = vi.fn(() => Promise.resolve());
  readEntries = vi.fn<() => Promise<CachedEntries | null>>(() =>
    Promise.resolve(null),
  );
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
}

async function setup() {
  const server = new Server();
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

beforeEach(() => {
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
  vi.unstubAllGlobals();
});

describe('background refresh (ADR-30 §5)', () => {
  it.each(['background', 'reload', 'cache'] as const)(
    'confirmed transfer fences an older %s read before a failed source reload',
    async (read) => {
      const { session, server, cache } = await setup();
      const api = TestBed.inject(ItemTransferApi);
      vi.spyOn(api, 'targets').mockResolvedValue({
        sourceStreamId: 'shared',
        targets: [
          {
            streamId: 'home',
            name: 'Home',
            role: 'owner',
            shared: false,
            precondition: 'target',
          },
        ],
      });
      vi.spyOn(api, 'imageEntries').mockResolvedValue(new Set());
      vi.spyOn(api, 'prepare').mockImplementation((_id, request) =>
        Promise.resolve({
          operationId: request.operationId,
          outcome: 'prepared',
          prepareToken: 'token',
          expiresAt: '2030-01-01T00:00:00Z',
          imageCopies: 0,
        }),
      );
      vi.spyOn(api, 'commit').mockImplementation((_id, operationId) =>
        Promise.resolve({
          operationId,
          outcome: 'applied',
        }),
      );
      vi.spyOn(session, 'transferTokens').mockReturnValue({
        epoch: 'epoch',
        orderPrecondition: 'order',
        entryPreconditions: { e1: 'entry' },
      });
      const transfer = TestBed.inject(ItemTransferState);
      await transfer.start({
        sourceStreamId: 'shared',
        sourceName: 'Einkauf',
        entryIds: ['e1'],
        withDue: false,
      });
      transfer.toggle('home');
      transfer.review();
      server.hold = true;
      let releaseCache: (value: CachedEntries) => void = () => undefined;
      if (read === 'cache') {
        server.api.entries.mockRejectedValueOnce(new NetworkFailure('offline'));
        cache.readEntries.mockReturnValueOnce(
          new Promise<CachedEntries>((resolve) => {
            releaseCache = resolve;
          }),
        );
      }
      const late =
        read === 'background'
          ? session.refreshInBackground()
          : session.reloadEntries();
      if (read === 'cache') {
        await Promise.resolve();
        await Promise.resolve();
        expect(cache.readEntries).toHaveBeenCalled();
      }
      vi.spyOn(session, 'reloadEntries').mockRejectedValue(
        new Error('offline'),
      );
      vi.spyOn(session, 'pollStreams').mockResolvedValue();
      cache.saveEntries.mockClear();
      await transfer.run();
      expect(transfer.phase()).toBe('done');
      expect(cache.transferFenceSettle).toHaveBeenCalledWith(
        'a',
        expect.any(String),
        'applied',
      );
      expect(session.entries()).toEqual([]);
      expect(session.ready()).toBe(false);
      server.release();
      releaseCache({
        entries: [item('e1', 'Milch')],
        savedAt: '2030-01-01T00:00:00Z',
      });
      await late;
      expect(session.entries()).toEqual([]);
      expect(session.selectedPrecondition()).toBeNull();
      expect(cache.saveEntries).not.toHaveBeenCalled();
    },
  );

  it('drops an old displayed-cache validation after the session was cleared', async () => {
    const { session, cache } = await setup();
    const ticket = {
      accountId: 'a',
      streamId: 'shared',
      incarnation: 'db',
      epoch: 1,
    };
    cache.captureTicket.mockResolvedValue(ticket);
    await session.reloadEntries();
    TestBed.tick();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    let release!: (valid: boolean) => void;
    cache.ticketValid.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        release = resolve;
      }),
    );
    cache.changes.update((version) => version + 1);
    TestBed.tick();
    await Promise.resolve();
    expect(session.rejectSession(session.sessionGeneration())).toBe(true);
    const message = session.message();
    release(false);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(session.account()).toBeNull();
    expect(session.message()).toBe(message);
  });

  it('applies a foreign change in one step without loading state or messages', async () => {
    const { session, server, cache } = await setup();
    expect(session.selectedPrecondition()).toBe('p1');
    server.revision = 2;
    server.entries = [item('e1', 'Milch'), item('e2', 'Brot')];
    const readySeen: boolean[] = [];
    const messages: string[] = [];
    server.hold = true;
    const refresh = session.pollStreams();
    await vi.waitFor(() => expect(server.pending).toHaveLength(1));
    readySeen.push(session.ready());
    messages.push(session.message());
    server.release();
    await refresh;
    expect(readySeen).toEqual([true]);
    expect(messages).toEqual(['']);
    expect(session.entries().map((e) => e.content.text)).toEqual([
      'Milch',
      'Brot',
    ]);
    expect(session.selectedPrecondition()).toBe('p2');
    expect(session.needsReview()).toBe(false);
    expect(session.message()).toBe('');
    expect(session.writeMessage()).toBe('');
    expect(session.externalChanges()).toBe(1);
    expect(cache.saveEntries).toHaveBeenLastCalledWith(
      'a',
      'shared',
      session.entries(),
      new Map(),
      // #237: no creators in this answer, so no own name either.
      null,
      null, // no durable cache in this controlled state test
    );
  });

  it('does not read the entries again while the revisions are unchanged', async () => {
    const { session, server } = await setup();
    const reads = server.api.entries.mock.calls.length;
    await session.pollStreams();
    await session.pollStreams();
    expect(server.api.entries.mock.calls.length).toBe(reads);
    expect(session.externalChanges()).toBe(0);
  });

  it('refreshes the stream list after a confirmed create, without a full reload (#283 part 1)', async () => {
    const { session, server } = await setup();
    const before = server.api.streams.mock.calls.length;
    server.api.mutate.mockImplementation(
      (_streamId: string, input: { operationId: string }) =>
        Promise.resolve({
          operationId: input.operationId,
          outcome: 'applied',
          precondition: 'p-after-create',
          undo: null,
        }),
    );
    session.beginCreate('item');
    session.setDraftText('Neue Sache');
    await session.saveDraft();
    expect(server.api.streams.mock.calls.length).toBeGreaterThan(before);
  });

  it.each([
    ['an inline draft', (s: SessionState) => s.beginCreate('item')],
    ['an edit draft', (s: SessionState) => s.beginEdit(s.entries()[0]!)],
    [
      'a drag or dialog hold',
      (s: SessionState) => void s.holdBackgroundRefresh(),
    ],
  ])(
    'waits while %s is open and applies the newest state afterwards',
    async (_name, open) => {
      const { session, server } = await setup();
      open(session);
      const reads = server.api.entries.mock.calls.length;
      server.revision = 2;
      server.entries = [item('e9', 'Neu')];
      await session.pollStreams();
      expect(server.api.entries.mock.calls.length).toBe(reads);
      expect(session.entries().map((e) => e.entryId)).toEqual(['e1']);
      expect(session.refreshPending()).toBe(true);
      expect(session.needsReview()).toBe(false);
      expect(session.selectedPrecondition()).toBe('p1');
    },
  );

  it('runs the deferred refresh once the hold is released', async () => {
    const { session, server } = await setup();
    const release = session.holdBackgroundRefresh();
    server.revision = 3;
    server.entries = [item('e3', 'Käse')];
    await session.pollStreams();
    expect(session.refreshPending()).toBe(true);
    release();
    expect(session.refreshBlocked()).toBe(false);
    await session.refreshInBackground();
    expect(session.entries().map((e) => e.entryId)).toEqual(['e3']);
    expect(session.refreshPending()).toBe(false);
  });

  it.each(['logout', 'switch', 'newer', 'write'] as const)(
    'drops a refresh answer that arrives after %s',
    async (interrupt) => {
      const { session, server } = await setup();
      server.revision = 2;
      server.entries = [item('late', 'Spät')];
      server.hold = true;
      const late = session.refreshInBackground();
      await Promise.resolve();
      server.hold = false;
      if (interrupt === 'logout') session['clear']();
      else if (interrupt === 'switch') await session.select('home');
      else if (interrupt === 'newer') {
        server.revision = 3;
        server.entries = [item('newest', 'Neuer')];
        await session.refreshInBackground();
      } else {
        // An own write succeeds while the refresh runs; its own reload is
        // newer than the late refresh answer.
        server.revision = 3;
        server.entries = [item('own', 'Eigen')];
        server.api.mutate.mockImplementationOnce((_s, input) =>
          Promise.resolve({
            operationId: input.operationId,
            outcome: 'applied',
            precondition: 'p3',
            undo: null,
          }),
        );
        session.beginCreate('item');
        session.setDraftText('Eigen');
        await session.saveDraft();
        // Nothing stays open that would defer the late answer anyway.
        if (session.draft()) session.discardDraft();
        expect(session.refreshBlocked()).toBe(false);
        expect(session.entries().map((e) => e.entryId)).toEqual(['own']);
      }
      const before = session.entries();
      const changes = session.externalChanges();
      server.release();
      await late;
      expect(session.entries()).toBe(before);
      expect(session.externalChanges()).toBe(changes);
      if (interrupt === 'logout') expect(session.entries()).toEqual([]);
      if (interrupt === 'newer')
        expect(session.entries().map((e) => e.entryId)).toEqual(['newest']);
    },
  );

  it('ends a lost stream: default stream, message, draft text kept, cache dropped', async () => {
    const { session, server, cache } = await setup();
    session.beginCreate('item');
    session.setDraftText('Noch nicht gespeichert');
    server.listed = false;
    await session.pollStreams();
    expect(session.selected()).toBe('home');
    expect(session.message()).toBe('Kein Zugriff mehr auf ‚Einkauf‘');
    expect(session.lostAccess()).toEqual({
      streamName: 'Einkauf',
      draftText: 'Noch nicht gespeichert',
    });
    expect(session.draft()).toBeNull();
    expect(cache.removeStream).toHaveBeenCalledWith('a', 'shared');
    expect(cache.retainStreams).toHaveBeenLastCalledWith('a', ['home']);
    session.dismissLostAccess();
    expect(session.lostAccess()).toBeNull();
  });
});

describe('409 after a parallel write (ADR-30 §4 Phase 1)', () => {
  it('offers „Erneut speichern“ only when the target is unchanged, and sends only on confirmation', async () => {
    const { session, server } = await setup();
    session.beginEdit(session.entries()[0]!);
    session.setDraftText('Hafermilch');
    server.revision = 2;
    server.entries = [item('e1', 'Milch'), item('e2', 'Brot')];
    await session.saveDraft();
    expect(session.needsReview()).toBe(true);
    expect(session.retryAvailable()).toBe(true);
    expect(server.api.mutate).toHaveBeenCalledTimes(1);
    server.api.mutate.mockImplementationOnce((_s, input) =>
      Promise.resolve({
        operationId: input.operationId,
        outcome: 'applied',
        precondition: 'p3',
        undo: null,
      }),
    );
    await session.retrySave();
    expect(server.api.mutate).toHaveBeenCalledTimes(2);
    expect((server.api.mutate.mock.calls[1] as unknown[])[1]).toMatchObject({
      precondition: 'p2',
    });
  });

  it('does not offer it when someone changed the same entry', async () => {
    const { session, server } = await setup();
    session.beginEdit(session.entries()[0]!);
    session.setDraftText('Hafermilch');
    server.revision = 2;
    server.entries = [item('e1', 'Sojamilch')];
    await session.saveDraft();
    expect(session.needsReview()).toBe(true);
    expect(session.retryAvailable()).toBe(false);
    await session.retrySave();
    expect(server.api.mutate).toHaveBeenCalledTimes(1);
  });
});
