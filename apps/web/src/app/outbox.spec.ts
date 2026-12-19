import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import type { Entry, OnlineResult } from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OUTBOX_FORMAT,
  OfflineCache,
  type OutboxItem,
  type OutboxNotice,
} from './offline-cache';
import { Outbox } from './outbox';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { isScopedRequest, type MutationRequest } from './scoped-writes';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';

const item = (
  streamId: string,
  entryId: string,
  text: string,
  checked = false,
): Extract<Entry, { type: 'item' }> => ({
  entryId,
  streamId,
  type: 'item',
  content: { text, checked },
  createdAt: '2030-01-01T00:00:00Z',
});

/** In-memory queue store with the owner rule of the real IndexedDB cache. */
class FakeQueueCache extends TransferCacheDouble {
  accountOwner = 'a';
  seq = 0;
  noticeId = 0;
  outbox = new Map<number, OutboxItem>();
  notices = new Map<number, OutboxNotice>();
  log: string[] = [];
  outboxList = vi.fn((accountId: string) =>
    Promise.resolve(
      [...this.outbox.values()]
        .filter((i) => i.accountId === accountId)
        .sort((x, y) => (x.seq ?? 0) - (y.seq ?? 0)),
    ),
  );
  outboxPut = vi.fn((value: OutboxItem) => {
    if (value.accountId !== this.accountOwner) return Promise.resolve(false);
    const seq = value.seq ?? ++this.seq;
    this.outbox.set(seq, { ...value, seq });
    this.log.push(`put:${seq}:${value.phase}:${value.operationId ?? ''}`);
    return Promise.resolve(true);
  });
  outboxDelete = vi.fn((accountId: string, seq: number) => {
    if (accountId !== this.accountOwner) return Promise.resolve(false);
    this.outbox.delete(seq);
    this.log.push(`delete:${seq}`);
    return Promise.resolve(true);
  });
  outboxReject = vi.fn((value: OutboxItem, notice: OutboxNotice) => {
    if (value.seq !== undefined) this.outbox.delete(value.seq);
    const id = ++this.noticeId;
    this.notices.set(id, { ...notice, id });
    this.log.push(`reject:${value.seq}`);
    return Promise.resolve(true);
  });
  /** Hook to run code between the sender's read and its swap. */
  beforeSwap: (() => void) | null = null;
  outboxSwap = vi.fn(
    (
      accountId: string,
      seq: number,
      check: (current: OutboxItem | undefined) => boolean,
      next: OutboxItem | null,
      notice?: OutboxNotice,
    ) => {
      const hook = this.beforeSwap;
      this.beforeSwap = null;
      hook?.();
      if (accountId !== this.accountOwner) return Promise.resolve(false);
      if (!check(this.outbox.get(seq))) {
        this.log.push(`swap-refused:${seq}`);
        return Promise.resolve(false);
      }
      if (next) this.outbox.set(seq, next);
      else this.outbox.delete(seq);
      if (notice) {
        const id = ++this.noticeId;
        this.notices.set(id, { ...notice, id });
      }
      this.log.push(
        next
          ? `swap:${seq}:${next.phase}:${next.operationId ?? ''}`
          : `swap-delete:${seq}`,
      );
      return Promise.resolve(true);
    },
  );
  queuedCount = vi.fn(() => Promise.resolve(this.outbox.size));
  noticeList = vi.fn(() => Promise.resolve([...this.notices.values()]));
  noticeDelete = vi.fn((_a: string, id: number) => {
    this.notices.delete(id);
    return Promise.resolve(true);
  });
  // Read-cache part used by SessionState (owner fixed to account 'a').
  ownerValue = {
    accountId: 'a',
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01T00:00:00Z',
  };
  owner = vi.fn(() => Promise.resolve(this.ownerValue));
  claim = vi.fn(() => Promise.resolve());
  saveStreams = vi.fn(() => Promise.resolve());
  readStreams = vi.fn(() => Promise.resolve(null));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
  removeStream = vi.fn(() => Promise.resolve());
  retainStreams = vi.fn(() => Promise.resolve());
  wipe = vi.fn(() => Promise.resolve());
  foreignQueued = vi.fn(() => Promise.resolve(0));
  add(value: Record<string, unknown>) {
    const seq = ++this.seq;
    this.outbox.set(seq, {
      ...value,
      seq,
      v: OUTBOX_FORMAT,
      accountId: 'a',
      createdAt: '2030-01-01T00:00:00Z',
    } as unknown as OutboxItem);
    return seq;
  }
}

/** Minimal server: one stream, rotating token, receipts by operation id. */
class FakeServer {
  token = 0;
  entries: Entry[] = [];
  receipts = new Map<string, OnlineResult['outcome']>();
  posts: MutationRequest[] = [];
  /** ADR-30 Phase 2: answer `scoped-entries` and check scoped tokens. */
  scoped = false;
  entryToken = (entry: Entry) =>
    `${entry.entryId}-${entry.type === 'item' ? Number(entry.content.checked) : 0}-${entry.content.text.length}`;
  failNextPost: Error | null = null;
  conflictsLeft = 0;
  entriesCalls = 0;
  entriesFail: Error | null = null;
  streamsList = [{ streamId: 's', role: 'owner' }];
  api = {
    entries: vi.fn(() => {
      this.entriesCalls++;
      if (this.entriesFail) return Promise.reject(this.entriesFail);
      const page = {
        precondition: `t${this.token}`,
        revision: String(this.token),
        orderRevision: String(this.token),
        entries: this.entries,
        order: this.entries.map((e) => e.entryId),
      };
      return Promise.resolve(
        this.scoped
          ? {
              ...page,
              epoch: 'E',
              orderPrecondition: `o${this.token}`,
              entryPreconditions: Object.fromEntries(
                this.entries.map((e) => [e.entryId, this.entryToken(e)]),
              ),
            }
          : page,
      );
    }),
    mutate: vi.fn((_s: string, input: MutationRequest) => {
      this.posts.push(input);
      if (this.failNextPost) {
        const error = this.failNextPost;
        this.failNextPost = null;
        return Promise.reject(error);
      }
      if (this.conflictsLeft > 0) {
        this.conflictsLeft--;
        this.token++;
        return Promise.reject(new ApiFailure(409));
      }
      if (isScopedRequest(input)) {
        const { precondition } = input;
        const stale =
          precondition.scope === 'epoch'
            ? precondition.epoch !== 'E'
            : precondition.scope === 'entries'
              ? Object.entries(precondition.entries).some(([id, token]) => {
                  const entry = this.entries.find((e) => e.entryId === id);
                  return !entry || this.entryToken(entry) !== token;
                })
              : precondition.order !== `o${this.token}`;
        if (stale) return Promise.reject(new ApiFailure(409));
      } else if (input.precondition !== `t${this.token}`)
        return Promise.reject(new ApiFailure(409));
      const command = input.command;
      if (command.kind === 'create')
        this.entries = [
          ...this.entries,
          {
            entryId: `n${this.posts.length}`,
            streamId: 's',
            type: command.type,
            createdAt: '2030-01-02T00:00:00Z',
            content: command.content,
          } as Entry,
        ];
      if (command.kind === 'edit')
        this.entries = this.entries.map((e) =>
          e.entryId === command.entryId
            ? ({ ...e, content: command.content } as Entry)
            : e,
        );
      this.token++;
      this.receipts.set(input.operationId, 'applied');
      return Promise.resolve({
        operationId: input.operationId,
        outcome: 'applied' as const,
        precondition: `t${this.token}`,
        undo: null,
      });
    }),
    resolveMutation: vi.fn((_s: string, operationId: string) => {
      const outcome = this.receipts.get(operationId) ?? 'cancelled';
      this.receipts.set(operationId, outcome);
      return Promise.resolve({
        operationId,
        outcome,
        precondition: `t${this.token}`,
        undo: null,
      });
    }),
    streams: vi.fn(() => Promise.resolve({ streams: this.streamsList })),
  };
}

let current = true;
let online = true;
function setup(cache = new FakeQueueCache(), server = new FakeServer()) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: server.api },
      { provide: OfflineCache, useValue: cache },
    ],
  });
  const outbox = TestBed.inject(Outbox);
  TestBed.inject(I18n).setLanguage('de');
  return { outbox, cache, server };
}
async function attached(cache?: FakeQueueCache, server?: FakeServer) {
  const ctx = setup(cache, server);
  await ctx.outbox.attach({ accountId: 'a', isCurrent: () => current });
  return ctx;
}
const create = (text: string) =>
  ({
    kind: 'create',
    type: 'item',
    content: { text, checked: false },
  }) as const;

beforeEach(() => {
  current = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  online = true;
  vi.stubGlobal('navigator', {
    get onLine() {
      return online;
    },
    locks: {
      request: (
        _name: string,
        _options: unknown,
        callback: (lock: unknown) => Promise<unknown>,
      ) => callback({ name: 'dream-stream-outbox' }),
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Session tests share the CPU with the API suite in `npm run check`. */
const LOADED = { timeout: 10_000 };

describe('outbox sender (ADR-24 phase 2)', () => {
  it('rebases every queued creation on a fresh token, in capture order', async () => {
    const { outbox, server, cache } = await attached();
    await outbox.enqueueCreate('s', create('Milch'));
    await outbox.enqueueCreate('s', create('Brot'));
    expect(await outbox.flush()).toBe(true);
    expect(server.posts.map((p) => p.precondition)).toEqual(['t0', 't1']);
    expect(server.entries.map((e) => e.content.text)).toEqual([
      'Milch',
      'Brot',
    ]);
    expect(cache.outbox.size).toBe(0);
    expect(outbox.count()).toBe(0);
  });

  it('stores the new operation id before sending it', async () => {
    const { outbox, server, cache } = await attached();
    await outbox.enqueueCreate('s', create('Milch'));
    server.api.mutate.mockImplementationOnce((_s, input) => {
      expect(cache.outbox.get(1)).toMatchObject({
        phase: 'inflight',
        operationId: input.operationId,
      });
      return Promise.reject(new NetworkFailure('lost'));
    });
    await outbox.flush();
    expect(cache.outbox.get(1)?.phase).toBe('inflight');
    expect(outbox.stopReason()).toBe('offline');
  });

  it('resolves an open outcome first and never applies it twice', async () => {
    const { outbox, server, cache } = await attached();
    await outbox.enqueueCreate('s', create('Milch'));
    const base = server.api.mutate.getMockImplementation()!;
    // The server applies, but the answer is lost.
    server.api.mutate.mockImplementationOnce(async (s, input) => {
      await base(s, input);
      throw new NetworkFailure('ack lost');
    });
    await outbox.flush();
    expect(cache.outbox.get(1)?.phase).toBe('inflight');
    // Someone else changes the stream meanwhile; the token moves on.
    server.token += 5;
    server.api.mutate.mockClear();
    await outbox.flush();
    expect(server.api.resolveMutation).toHaveBeenCalledOnce();
    expect(server.api.mutate).not.toHaveBeenCalled();
    expect(
      server.entries.filter((e) => e.content.text === 'Milch'),
    ).toHaveLength(1);
    expect(cache.outbox.size).toBe(0);
  });

  it('sends with a new id after resolve proved the old one cancelled', async () => {
    const cache = new FakeQueueCache();
    cache.add({
      phase: 'inflight',
      operationId: 'old',
      streamId: 's',
      kind: 'create',
      command: create('Milch'),
    });
    const { outbox, server } = await attached(cache);
    await outbox.flush();
    expect(server.api.resolveMutation).toHaveBeenCalledWith('s', 'old');
    expect(server.posts).toHaveLength(1);
    expect(server.posts[0]?.operationId).not.toBe('old');
    expect(server.entries).toHaveLength(1);
  });

  it('retries a 409 on a fresh read and pauses after three without a conflict notice', async () => {
    const server = new FakeServer();
    server.conflictsLeft = 2;
    const { outbox, cache } = await attached(undefined, server);
    await outbox.enqueueCreate('s', create('Milch'));
    await outbox.flush();
    expect(server.entries).toHaveLength(1);
    expect(server.entriesCalls).toBe(3);

    server.conflictsLeft = 3;
    await outbox.enqueueCreate('s', create('Brot'));
    await outbox.flush();
    expect(outbox.stopReason()).toBe('contention');
    expect(cache.notices.size).toBe(0);
    expect([...cache.outbox.values()][0]).toMatchObject({ phase: 'pending' });
  });

  it('ticks only if text and old checkbox are unchanged; otherwise keeps a visible notice', async () => {
    const server = new FakeServer();
    server.entries = [item('s', 'e1', 'Milch'), item('s', 'e2', 'Brot')];
    const { outbox, cache } = await attached(undefined, server);
    await outbox.enqueueCheck('s', item('s', 'e1', 'Milch'));
    await outbox.enqueueCheck('s', item('s', 'e2', 'Brot'));
    // Another device renames e1 before we reconnect.
    server.entries = [item('s', 'e1', 'Hafermilch'), item('s', 'e2', 'Brot')];
    await outbox.flush();
    expect(server.entries.map((e) => e.content)).toEqual([
      { text: 'Hafermilch', checked: false },
      { text: 'Brot', checked: true },
    ]);
    expect([...cache.notices.values()][0]).toMatchObject({
      reason: 'Eintrag wurde inzwischen geändert',
    });
    expect(cache.outbox.size).toBe(0);
  });

  it('keeps the price of an entry when a waiting tick is sent, and the price of a waiting creation', async () => {
    const server = new FakeServer();
    const priced: Extract<Entry, { type: 'item' }> = {
      ...item('s', 'e1', 'Milch'),
      content: {
        text: 'Milch',
        checked: false,
        price: { amountMinor: 199, currency: 'EUR' },
      },
    };
    server.entries = [priced];
    const { outbox } = await attached(undefined, server);
    await outbox.enqueueCheck('s', priced);
    await outbox.enqueueCreate('s', {
      kind: 'create',
      type: 'item',
      content: {
        text: 'Brot',
        checked: false,
        price: { amountMinor: 349, currency: 'CHF' },
      },
    });
    await outbox.flush();
    expect(server.entries.map((e) => e.content)).toEqual([
      {
        text: 'Milch',
        checked: true,
        price: { amountMinor: 199, currency: 'EUR' },
      },
      {
        text: 'Brot',
        checked: false,
        price: { amountMinor: 349, currency: 'CHF' },
      },
    ]);
    // The tick is replayed from the fresh read: a price changed meanwhile
    // by another device is sent back unchanged, never reset.
    expect(server.posts[0]!.command).toMatchObject({
      kind: 'edit',
      content: { price: { amountMinor: 199, currency: 'EUR' } },
    });
  });

  it('keeps the due date of an entry when a waiting tick is sent (#125)', async () => {
    const server = new FakeServer();
    const due = { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' };
    const dated: Extract<Entry, { type: 'item' }> = {
      ...item('s', 'e1', 'Arzt'),
      content: { text: 'Arzt', checked: false, due },
    };
    server.entries = [dated];
    const { outbox } = await attached(undefined, server);
    await outbox.enqueueCheck('s', dated);
    await outbox.flush();
    expect(server.posts[0]!.command).toEqual({
      kind: 'edit',
      entryId: 'e1',
      type: 'item',
      content: { text: 'Arzt', checked: true, due },
    });
    expect(server.entries[0]!.content).toEqual({
      text: 'Arzt',
      checked: true,
      due,
    });
  });

  it('keeps the shared reminder of an entry when a waiting tick is sent (#262)', async () => {
    const server = new FakeServer();
    const due = { date: '2026-11-20' };
    const remind = {
      before: { value: 1, unit: 'days' as const },
      zone: 'America/Los_Angeles',
    };
    const dated: Extract<Entry, { type: 'item' }> = {
      ...item('s', 'e1', 'Arzt'),
      content: { text: 'Arzt', checked: false, due, remind },
    };
    server.entries = [dated];
    const { outbox } = await attached(undefined, server);
    await outbox.enqueueCheck('s', dated);
    await outbox.flush();
    expect(server.posts[0]!.command).toEqual({
      kind: 'edit',
      entryId: 'e1',
      type: 'item',
      content: { text: 'Arzt', checked: true, due, remind },
    });
  });

  it('sends the price a device changed meanwhile, not the stale one', async () => {
    const server = new FakeServer();
    server.entries = [item('s', 'e1', 'Milch')];
    const { outbox } = await attached(undefined, server);
    await outbox.enqueueCheck('s', item('s', 'e1', 'Milch'));
    server.entries = [
      {
        ...item('s', 'e1', 'Milch'),
        content: {
          text: 'Milch',
          checked: false,
          price: { amountMinor: 250, currency: 'EUR' },
        },
      },
    ];
    await outbox.flush();
    expect(server.entries[0]!.content).toEqual({
      text: 'Milch',
      checked: true,
      price: { amountMinor: 250, currency: 'EUR' },
    });
  });

  it('treats an already ticked entry as done without writing', async () => {
    const server = new FakeServer();
    server.entries = [item('s', 'e1', 'Milch', true)];
    const { outbox } = await attached(undefined, server);
    await outbox.enqueueCheck('s', item('s', 'e1', 'Milch'));
    await outbox.flush();
    expect(server.posts).toHaveLength(0);
    expect(outbox.count()).toBe(0);
  });

  it('removes a waiting tick again when it is ticked back', async () => {
    const { outbox, cache } = await attached();
    const entry = item('s', 'e1', 'Milch');
    await outbox.enqueueCheck('s', entry);
    await outbox.enqueueCheck('s', entry, undefined, false);
    expect(cache.outbox.size).toBe(0);
  });

  it('does not discard or change a change that was already sent', async () => {
    const cache = new FakeQueueCache();
    cache.add({
      phase: 'inflight',
      operationId: 'x',
      streamId: 's',
      kind: 'create',
      command: create('Milch'),
    });
    const { outbox } = await attached(cache);
    const [queued] = outbox.items();
    await outbox.discard(queued!);
    await outbox.setQueuedChecked(queued!, true);
    expect(cache.outbox.get(1)).toMatchObject({
      phase: 'inflight',
      command: { content: { checked: false } },
    });
  });

  it('turns 403 into notices only when the stream is really gone, and continues', async () => {
    const server = new FakeServer();
    const { outbox, cache } = await attached(undefined, server);
    await outbox.enqueueCreate('gone', create('Alt'));
    await outbox.enqueueCreate('s', create('Neu'));
    server.api.entries.mockImplementationOnce(() =>
      Promise.reject(new ApiFailure(403)),
    );
    await outbox.flush();
    // ADR-30 §7: never sent, so it can be added again elsewhere.
    expect([...cache.notices.values()][0]).toMatchObject({
      text: 'Alt',
      reason: 'kein Zugriff mehr auf diesen Stream',
      command: create('Alt'),
    });
    expect(server.entries.map((e) => e.content.text)).toEqual(['Neu']);
  });

  it('stops on a 403 that may be CSRF and keeps the change', async () => {
    const server = new FakeServer();
    const { outbox, cache } = await attached(undefined, server);
    await outbox.enqueueCreate('s', create('Milch'));
    server.failNextPost = new ApiFailure(403);
    await outbox.flush();
    expect(outbox.stopReason()).toBe('forbidden');
    expect(cache.notices.size).toBe(0);
    expect(cache.outbox.size).toBe(1);
  });

  it('stops for login on 401 and keeps the queue', async () => {
    const server = new FakeServer();
    server.entriesFail = new ApiFailure(401);
    const { outbox, cache } = await attached(undefined, server);
    await outbox.enqueueCreate('s', create('Milch'));
    await outbox.flush();
    expect(outbox.stopReason()).toBe('auth');
    expect(cache.outbox.size).toBe(1);
  });

  it('records an invalid creation (400) as notice and sends the next one', async () => {
    const server = new FakeServer();
    const { outbox, cache } = await attached(undefined, server);
    await outbox.enqueueCreate('s', create('Ungültig'));
    await outbox.enqueueCreate('s', create('Gut'));
    server.failNextPost = new ApiFailure(400);
    await outbox.flush();
    expect(cache.notices.size).toBe(1);
    expect(server.entries.map((e) => e.content.text)).toEqual(['Gut']);
    // The same content would fail again: no "add again".
    expect(outbox.notices()[0]?.command).toBeUndefined();
  });

  it('writes nothing for answers that arrive after logout', async () => {
    const server = new FakeServer();
    const { outbox, cache } = await attached(undefined, server);
    await outbox.enqueueCreate('s', create('Milch'));
    const base = server.api.mutate.getMockImplementation()!;
    server.api.mutate.mockImplementationOnce((s, input) => {
      current = false;
      return base(s, input);
    });
    await outbox.flush();
    expect(cache.log.filter((l) => l.includes('delete'))).toEqual([]);
  });

  it('retries automatically with backoff after going offline', async () => {
    const server = new FakeServer();
    server.entriesFail = new NetworkFailure('down');
    const { outbox } = await attached(undefined, server);
    await outbox.enqueueCreate('s', create('Milch'));
    await outbox.flush();
    expect(outbox.stopReason()).toBe('offline');
    server.entriesFail = null;
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => expect(server.entries).toHaveLength(1), LOADED);
  });

  it('does not send an item that was discarded right before sending', async () => {
    const { outbox, server, cache } = await attached();
    await outbox.enqueueCreate('s', create('Milch'));
    // The user discards it while the sender reads the stream.
    server.api.entries.mockImplementationOnce(async () => {
      await outbox.discard(outbox.items()[0]!);
      return server.api.entries.getMockImplementation()!();
    });
    await outbox.flush();
    expect(server.posts).toHaveLength(0);
    expect(cache.outbox.size).toBe(0);
  });

  it('cannot discard an item while it is being sent (another tab, stale view)', async () => {
    const { outbox, server, cache } = await attached();
    await outbox.enqueueCreate('s', create('Milch'));
    const stale = outbox.items()[0]!;
    const base = server.api.mutate.getMockImplementation()!;
    server.api.mutate.mockImplementationOnce(async (s, input) => {
      // The stale view still says 'pending'; the store says 'inflight'.
      await outbox.discard(stale);
      expect(cache.outbox.size).toBe(1);
      await base(s, input);
      throw new NetworkFailure('ack lost');
    });
    await outbox.flush();
    expect(cache.outbox.get(1)?.phase).toBe('inflight');
    await outbox.flush();
    expect(server.entries).toHaveLength(1);
    expect(cache.outbox.size).toBe(0);
  });

  it('sends the changed checkbox of a waiting creation, not the old copy', async () => {
    const { outbox, server } = await attached();
    await outbox.enqueueCreate('s', create('Milch'));
    server.api.entries.mockImplementationOnce(async () => {
      await outbox.setQueuedChecked(outbox.items()[0]!, true);
      return server.api.entries.getMockImplementation()!();
    });
    await outbox.flush();
    expect(server.entries[0]?.content).toEqual({
      text: 'Milch',
      checked: true,
    });
  });

  it('also sends items captured while a run is active', async () => {
    const { outbox, server } = await attached();
    await outbox.enqueueCreate('s', create('Milch'));
    const base = server.api.mutate.getMockImplementation()!;
    server.api.mutate.mockImplementationOnce(async (s, input) => {
      await outbox.enqueueCreate('s', create('Eier'));
      void outbox.flush();
      return base(s, input);
    });
    await outbox.flush();
    expect(server.entries.map((e) => e.content.text)).toEqual([
      'Milch',
      'Eier',
    ]);
    expect(outbox.count()).toBe(0);
  });

  it('retries soon when another tab holds the sender lock', async () => {
    const { outbox, server } = await attached();
    await outbox.enqueueCreate('s', create('Milch'));
    vi.stubGlobal('navigator', {
      onLine: true,
      locks: {
        request: (_n: string, _o: unknown, cb: (lock: unknown) => unknown) =>
          cb(null),
      },
    });
    await outbox.flush();
    expect(server.posts).toHaveLength(0);
    vi.stubGlobal('navigator', {
      onLine: true,
      locks: {
        request: (_n: string, _o: unknown, cb: (lock: unknown) => unknown) =>
          cb({}),
      },
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() => expect(server.entries).toHaveLength(1), LOADED);
  });

  it('reports 401 once and does not retry on its own', async () => {
    const server = new FakeServer();
    server.entriesFail = new ApiFailure(401);
    const ctx = setup(undefined, server);
    const onUnauthorized = vi.fn();
    await ctx.outbox.attach({
      accountId: 'a',
      isCurrent: () => current,
      onUnauthorized,
    });
    await ctx.outbox.enqueueCreate('s', create('Milch'));
    await ctx.outbox.flush();
    expect(onUnauthorized).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(server.entriesCalls).toBe(1);
  });

  it('offers no re-add for an open item of a stream that became read-only', async () => {
    const cache = new FakeQueueCache();
    cache.add({
      phase: 'inflight',
      operationId: 'x',
      streamId: 's',
      kind: 'create',
      command: create('Milch'),
    });
    const server = new FakeServer();
    server.streamsList = [{ streamId: 's', role: 'viewer' }];
    server.api.resolveMutation.mockImplementationOnce(() =>
      Promise.reject(new ApiFailure(403)),
    );
    const { outbox } = await attached(cache, server);
    await outbox.flush();
    expect(outbox.notices()[0]).toMatchObject({
      reason: 'Keine Schreibrechte mehr (Ausgang unklar)',
    });
    expect(outbox.notices()[0]?.command).toBeUndefined();
  });

  it('sends a queued creation with only the epoch and a tick with its entry token from the same read (ADR-30 Phase 2)', async () => {
    const server = new FakeServer();
    server.scoped = true;
    const bread = item('s', 'e2', 'Brot');
    server.entries = [item('s', 'e1', 'Milch'), bread];
    const { outbox } = await attached(undefined, server);
    await outbox.enqueueCreate('s', create('Käse'));
    await outbox.enqueueCheck('s', bread, undefined, true);
    // Another member edits a different entry between read and send.
    const read = server.api.entries.getMockImplementation()!;
    server.api.entries.mockImplementation(async () => {
      const page = await read();
      server.token++;
      server.entries = server.entries.map((e) =>
        e.entryId === 'e1' ? item('s', 'e1', 'Hafermilch') : e,
      );
      return page;
    });
    expect(await outbox.flush()).toBe(true);
    expect(server.posts.map((p) => p.precondition)).toEqual([
      { scope: 'epoch', epoch: 'E' },
      { scope: 'entries', entries: { e2: 'e2-0-4' } },
    ]);
    expect(server.entries.map((e) => e.content.text)).toEqual([
      'Hafermilch',
      'Brot',
      'Käse',
    ]);
    expect(server.entries[1]).toMatchObject({ content: { checked: true } });
    expect(outbox.count()).toBe(0);
    expect(outbox.stopReason()).toBeNull();
  });

  it('rebases on a fresh read after a 404 of the scoped route (older server), never twice the same id', async () => {
    const server = new FakeServer();
    server.scoped = true;
    const { outbox } = await attached(undefined, server);
    await outbox.enqueueCreate('s', create('Milch'));
    server.api.mutate.mockImplementationOnce((_s, input) => {
      server.posts.push(input);
      server.scoped = false;
      return Promise.reject(new ApiFailure(404));
    });
    expect(await outbox.flush()).toBe(true);
    expect(server.posts.map((p) => p.precondition)).toEqual([
      { scope: 'epoch', epoch: 'E' },
      't0',
    ]);
    expect(server.posts[0]!.operationId).not.toBe(server.posts[1]!.operationId);
    expect(server.entries.map((e) => e.content.text)).toEqual(['Milch']);
  });

  it('never sends items of an unknown format', async () => {
    const cache = new FakeQueueCache();
    const seq = cache.add({
      phase: 'pending',
      streamId: 's',
      kind: 'create',
      command: create('Zukunft'),
    });
    cache.outbox.set(seq, { ...cache.outbox.get(seq)!, v: 99 });
    const { outbox, server } = await attached(cache);
    await outbox.flush();
    expect(server.posts).toHaveLength(0);
    expect(outbox.stopReason()).toBe('format');
    expect(cache.outbox.size).toBe(1);
  });
});

// The first SessionState test of a cold run also pays for lazy imports.
describe('session with queue (ADR-24 phase 2)', { timeout: 20_000 }, () => {
  async function session(server = new FakeServer()) {
    const cache = new FakeQueueCache();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ReadApi,
          useValue: {
            ...server.api,
            session: vi.fn().mockResolvedValue(cache.ownerValue),
            streams: vi.fn().mockResolvedValue({
              streams: [
                {
                  streamId: 's',
                  name: 'S',
                  createdAt: '2030-01-01T00:00:00Z',
                  role: 'owner',
                  revision: '0',
                  orderRevision: '0',
                },
              ],
            }),
          },
        },
        { provide: OfflineCache, useValue: cache },
      ],
    });
    const state = TestBed.inject(SessionState);
    TestBed.inject(I18n).setLanguage('de');
    await state.restore();
    // Under load the first stream read can finish after restore() returns.
    await vi.waitFor(() => expect(state.ready()).toBe(true), LOADED);
    return { state, cache, server };
  }
  const goOffline = (state: SessionState) => {
    online = false;
    state.online.set(false);
  };
  const goOnline = (state: SessionState) => {
    online = true;
    state.online.set(true);
  };

  it('queues new entries offline and sends them once back online', async () => {
    const { state, server } = await session();
    expect([
      state.message(),
      state.locked(),
      state.account()?.accountId,
      state.selected(),
    ]).toEqual(['', false, 'a', 's']);
    expect(state.ready()).toBe(true);
    goOffline(state);
    expect(state.queueMode()).toBe(true);
    state.beginCreate('item');
    state.setDraftText('Milch');
    await state.saveDraft();
    expect(state.draft()).toBeNull();
    expect(server.posts).toHaveLength(0);
    expect(state.outbox.count()).toBe(1);
    goOnline(state);
    await state.flushOutbox();
    expect(server.entries.map((e) => e.content.text)).toEqual(['Milch']);
    expect(state.outbox.count()).toBe(0);
    expect(state.entries().map((e) => e.content.text)).toEqual(['Milch']);
  });

  it('moves an unclear online creation into the queue instead of locking the stream', async () => {
    const server = new FakeServer();
    const { state } = await session(server);
    const base = server.api.mutate.getMockImplementation()!;
    server.api.mutate.mockImplementationOnce(async (s, input) => {
      await base(s, input);
      throw new NetworkFailure('ack lost');
    });
    state.beginCreate('item');
    state.setDraftText('Brot');
    await state.saveDraft();
    expect(state.uncertain()).toBeNull();
    expect(state.draft()).toBeNull();
    await vi.waitFor(() => expect(state.outbox.count()).toBe(0), LOADED);
    expect(server.api.resolveMutation).toHaveBeenCalled();
    expect(
      server.entries.filter((e) => e.content.text === 'Brot'),
    ).toHaveLength(1);
  });

  it('moves an unclear online tick into the queue and resolves it once', async () => {
    const server = new FakeServer();
    server.entries = [item('s', 'e1', 'Milch')];
    const { state } = await session(server);
    const base = server.api.mutate.getMockImplementation()!;
    server.api.mutate.mockImplementationOnce(async (s, input) => {
      await base(s, input);
      throw new NetworkFailure('ack lost');
    });
    await state.toggle(state.entries()[0]!);
    expect(state.uncertain()).toBeNull();
    await vi.waitFor(() => expect(state.outbox.count()).toBe(0), LOADED);
    expect(server.api.resolveMutation).toHaveBeenCalled();
    expect(server.posts).toHaveLength(1);
    expect(server.entries[0]?.content).toEqual({
      text: 'Milch',
      checked: true,
    });
  });

  it('keeps a typed new entry across an expired session (401) for the same account', async () => {
    const server = new FakeServer();
    const { state } = await session(server);
    server.failNextPost = new ApiFailure(401);
    state.beginCreate('item');
    state.setDraftText('Nicht verlieren');
    await state.saveDraft();
    expect(state.account()).toBeNull();
    expect(state.message()).toContain('Entwurf');
    await state.restore();
    await vi.waitFor(() => expect(state.ready()).toBe(true), LOADED);
    expect(state.draft()).toMatchObject({
      kind: 'create',
      content: { text: 'Nicht verlieren' },
    });
    expect(server.entries).toHaveLength(0);
  });

  it('never shows a kept entry to another account', async () => {
    const server = new FakeServer();
    const { state } = await session(server);
    server.failNextPost = new ApiFailure(401);
    state.beginCreate('item');
    state.setDraftText('Privat');
    await state.saveDraft();
    expect(state.account()).toBeNull();
    const api = TestBed.inject(ReadApi) as unknown as {
      session: ReturnType<typeof vi.fn>;
    };
    api.session.mockResolvedValueOnce({
      accountId: 'b',
      defaultStreamId: 's',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01T00:00:00Z',
    });
    await state.restore();
    await vi.waitFor(
      () => expect(state.account()?.accountId).toBe('b'),
      LOADED,
    );
    await vi.waitFor(() => expect(state.ready()).toBe(true), LOADED);
    expect(state.draft()).toBeNull();
  });

  it('queues a checkbox change offline and applies it on reconnect', async () => {
    const server = new FakeServer();
    server.entries = [item('s', 'e1', 'Milch')];
    const { state } = await session(server);
    goOffline(state);
    await state.toggle(state.entries()[0]!);
    expect(state.outbox.pendingCheck('e1')?.to).toBe(true);
    expect(server.posts).toHaveLength(0);
    goOnline(state);
    await state.flushOutbox();
    expect(server.entries[0]?.content).toEqual({
      text: 'Milch',
      checked: true,
    });
  });
});
