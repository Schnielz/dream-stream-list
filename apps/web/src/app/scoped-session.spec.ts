import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import type {
  Entry,
  OnlineResult,
  ScopedOnlineMutationRequest,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import { ApiFailure, ReadApi, type Stream } from './read-api';
import { type MutationRequest, isScopedRequest } from './scoped-writes';
import { SAVED_MESSAGE, SessionState } from './session-state';
import { I18n } from './i18n/i18n';

/**
 * ADR-30 §4 Phase 2 (#223) in the app: writes carry the narrow
 * precondition of one fresh read; a foreign change of another entry no
 * longer rejects them, one of the same entry still does (409 path as in
 * Phase 1).
 */
const item = (entryId: string, text: string): Entry => ({
  entryId,
  streamId: 'shared',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false },
});
const stream = (streamId: string, revision: string): Stream => ({
  streamId,
  name: 'Einkauf',
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'editor',
  revision,
  orderRevision: revision,
});

/** In-memory server with the scoped semantics of ADR-30 §4. */
class Server {
  epoch = 'E1';
  revision = 1;
  orderRevision = 1;
  scoped = true;
  entries: (Entry & { rev: number })[] = [
    { ...item('e1', 'Milch'), rev: 1 },
    { ...item('e2', 'Brot'), rev: 1 },
  ];
  deleted = new Map<string, { entry: Entry & { rev: number }; at: number }>();
  posts: MutationRequest[] = [];
  private token = (id: string, rev: number) => `${this.epoch}-${id}-${rev}`;
  private orderToken = () => `${this.epoch}-order-${this.orderRevision}`;
  page(): StreamEntriesResponse | Record<string, unknown> {
    const entries = this.entries.map(({ rev: _rev, ...entry }) => {
      void _rev;
      return entry;
    });
    const page = {
      precondition: `p${this.revision}`,
      revision: String(this.revision),
      orderRevision: String(this.orderRevision),
      entries,
      order: entries.map((entry) => entry.entryId),
    };
    if (!this.scoped) return page;
    return {
      ...page,
      epoch: this.epoch,
      orderPrecondition: this.orderToken(),
      entryPreconditions: Object.fromEntries(
        this.entries.map((entry) => [
          entry.entryId,
          this.token(entry.entryId, entry.rev),
        ]),
      ),
    };
  }
  /** Another member changes one entry (content only). */
  foreignEdit(id: string, text: string) {
    this.revision++;
    this.entries = this.entries.map((entry) =>
      entry.entryId === id
        ? { ...entry, rev: this.revision, content: { text, checked: false } }
        : entry,
    );
  }
  foreignCreate(id: string, text: string) {
    this.revision++;
    this.orderRevision++;
    this.entries = [...this.entries, { ...item(id, text), rev: this.revision }];
  }
  private stale(input: MutationRequest): boolean {
    if (!isScopedRequest(input))
      return input.precondition !== `p${this.revision}`;
    const precondition: ScopedOnlineMutationRequest['precondition'] =
      input.precondition;
    if (precondition.scope === 'epoch')
      return precondition.epoch !== this.epoch;
    if (precondition.scope === 'order')
      return precondition.order !== this.orderToken();
    return Object.entries(precondition.entries).some(([id, token]) => {
      const entry = this.entries.find((e) => e.entryId === id);
      return !entry || this.token(id, entry.rev) !== token;
    });
  }
  api = {
    entries: vi.fn(() => Promise.resolve(this.page())),
    streams: vi.fn(() =>
      Promise.resolve({ streams: [stream('shared', String(this.revision))] }),
    ),
    resolveMutation: vi.fn(),
    mutate: vi.fn((_stream: string, input: MutationRequest) => {
      this.posts.push(input);
      const { command } = input;
      if (this.stale(input)) return Promise.reject(new ApiFailure(409));
      if (command.kind === 'undo') {
        const undone = this.deleted.get(command.deleteOperationId);
        if (!undone || undone.at !== this.orderRevision)
          return Promise.reject(new ApiFailure(409));
        this.entries = [...this.entries, undone.entry];
      }
      this.revision++;
      let undo: OnlineResult['undo'] = null;
      if (command.kind === 'create') {
        this.orderRevision++;
        this.entries = [
          ...this.entries,
          {
            ...item(`n${this.revision}`, command.content.text),
            rev: this.revision,
          },
        ];
      } else if (command.kind === 'edit')
        this.entries = this.entries.map((entry) =>
          entry.entryId === command.entryId
            ? ({
                ...entry,
                rev: this.revision,
                content: command.content,
              } as Entry & { rev: number })
            : entry,
        );
      else if (command.kind === 'delete') {
        this.orderRevision++;
        const entry = this.entries.find((e) => e.entryId === command.entryId)!;
        this.entries = this.entries.filter((e) => e !== entry);
        this.deleted.set(input.operationId, { entry, at: this.orderRevision });
        undo = {
          deleteOperationId: input.operationId,
          expiresAt: new Date(Date.now() + 5000).toISOString(),
        };
      } else if (command.kind === 'reorder') {
        this.orderRevision++;
        this.entries = command.order.map((id) =>
          this.entries.find((e) => e.entryId === id)!,
        );
      } else if (command.kind === 'undo') this.orderRevision++;
      return Promise.resolve({
        operationId: input.operationId,
        outcome: 'applied' as const,
        precondition: `p${this.revision}`,
        undo,
      });
    }),
  };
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

async function setup(server = new Server()) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: server.api },
      { provide: OfflineCache, useValue: new Cache() },
    ],
  });
  const session = TestBed.inject(SessionState);
  // #352: these specs assert German texts; the catalog defaults to English.
  TestBed.inject(I18n).setLanguage('de');
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'shared',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01T00:00:00Z',
  });
  session.setConfirmedStreams([stream('shared', '1')]);
  await session.select('shared');
  return { session, server };
}
const entry = (session: SessionState, id: string) =>
  session.entries().find((e) => e.entryId === id)!;
const texts = (session: SessionState) =>
  session.entries().map((e) => e.content.text);
const lastPost = (server: Server) => server.posts.at(-1)!;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('scoped writes of the app (ADR-30 Phase 2)', () => {
  it('saves an edit although another member changed a different entry meanwhile', async () => {
    const { session, server } = await setup();
    session.beginEdit(entry(session, 'e1'));
    session.setDraftText('Hafermilch');
    server.foreignEdit('e2', 'Toast');
    await session.saveDraft();
    expect(lastPost(server).precondition).toEqual({
      scope: 'entries',
      entries: { e1: 'E1-e1-1' },
    });
    expect(session.writeMessage()).toBe(SAVED_MESSAGE);
    expect(session.needsReview()).toBe(false);
    expect(texts(session)).toEqual(['Hafermilch', 'Toast']);
  });

  it('creates with only the epoch and reorders with the order token', async () => {
    const { session, server } = await setup();
    server.foreignEdit('e1', 'Hafermilch');
    session.beginCreate('item');
    session.setDraftText('Käse');
    await session.saveDraft();
    expect(lastPost(server).precondition).toEqual({
      scope: 'epoch',
      epoch: 'E1',
    });
    expect(session.writeMessage()).toBe(SAVED_MESSAGE);
    const order = session
      .entries()
      .map((e) => e.entryId)
      .reverse();
    await session.reorder(order);
    expect(lastPost(server).precondition).toEqual({
      scope: 'order',
      order: 'E1-order-2',
    });
    expect(session.writeMessage()).toBe(SAVED_MESSAGE);
  });

  it('keeps the Phase 1 409 path for the same entry: reload, review, deliberate retry only when unchanged', async () => {
    const { session, server } = await setup();
    session.beginEdit(entry(session, 'e1'));
    session.setDraftText('Hafermilch');
    server.foreignEdit('e1', 'Sojamilch');
    await session.saveDraft();
    expect(session.needsReview()).toBe(true);
    expect(session.retryAvailable()).toBe(false);
    expect(session.writeMessage()).toContain('Änderung abgelehnt.');
    expect(session.draft()?.content.text).toBe('Hafermilch');
    expect(texts(session)).toEqual(['Sojamilch', 'Brot']);
    session.discardDraft();

    // Same entry touched without a visible change: „Erneut speichern“.
    session.beginEdit(entry(session, 'e2'));
    session.setDraftText('Toast');
    server.foreignEdit('e2', 'Brot');
    await session.saveDraft();
    expect(session.retryAvailable()).toBe(true);
    expect(session.writeMessage()).toContain('Erneut speichern');
    const posts = server.posts.length;
    await Promise.resolve();
    expect(server.posts.length).toBe(posts);
    await session.retrySave();
    expect(lastPost(server).precondition).toEqual({
      scope: 'entries',
      entries: { e2: 'E1-e2-3' },
    });
    expect(session.writeMessage()).toBe(SAVED_MESSAGE);
    expect(texts(session)).toEqual(['Sojamilch', 'Toast']);
  });

  it('undoes a scoped delete with the epoch although another entry changed meanwhile', async () => {
    const { session, server } = await setup();
    await session.deleteEntry(entry(session, 'e1'));
    expect(lastPost(server).precondition).toEqual({
      scope: 'entries',
      entries: { e1: 'E1-e1-1' },
    });
    expect(session.undo()).not.toBeNull();
    server.foreignEdit('e2', 'Toast');
    await session.undoDelete();
    expect(lastPost(server).precondition).toEqual({
      scope: 'epoch',
      epoch: 'E1',
    });
    expect(session.writeMessage()).toBe(SAVED_MESSAGE);
    expect(texts(session).sort()).toEqual(['Milch', 'Toast']);
  });

  it('reports an undo blocked by an order change exactly as before', async () => {
    const { session, server } = await setup();
    await session.deleteEntry(entry(session, 'e1'));
    server.foreignCreate('e3', 'Butter');
    await session.undoDelete();
    expect(session.writeMessage()).toBe(
      'Nicht mehr möglich: Stream wurde inzwischen geändert',
    );
    expect(texts(session)).toEqual(['Brot', 'Butter']);
  });

  it('keeps entry tokens current through the background refresh, in one step with the entries', async () => {
    const { session, server } = await setup();
    server.foreignEdit('e1', 'Hafermilch');
    await session.pollStreams();
    expect(texts(session)).toEqual(['Hafermilch', 'Brot']);
    session.beginEdit(entry(session, 'e1'));
    session.setDraftText('Sojamilch');
    await session.saveDraft();
    expect(lastPost(server).precondition).toEqual({
      scope: 'entries',
      entries: { e1: 'E1-e1-2' },
    });
    expect(session.writeMessage()).toBe(SAVED_MESSAGE);
  });

  it('never moves an open draft onto a token read after it began', async () => {
    const { session, server } = await setup();
    session.beginEdit(entry(session, 'e1'));
    session.setDraftText('Hafermilch');
    server.foreignEdit('e1', 'Sojamilch');
    await session.pollStreams();
    // Deferred while the draft is open: the draft keeps its token.
    expect(session.refreshPending()).toBe(true);
    expect(texts(session)).toEqual(['Milch', 'Brot']);
    await session.saveDraft();
    expect(lastPost(server).precondition).toEqual({
      scope: 'entries',
      entries: { e1: 'E1-e1-1' },
    });
    expect(session.needsReview()).toBe(true);
    expect(texts(session)).toEqual(['Sojamilch', 'Brot']);
  });

  it('writes classic requests against an older server and keeps the undo on the route of its delete', async () => {
    const server = new Server();
    server.scoped = false;
    const { session } = await setup(server);
    session.beginEdit(entry(session, 'e1'));
    session.setDraftText('Hafermilch');
    await session.saveDraft();
    expect(lastPost(server).precondition).toBe('p1');
    await session.deleteEntry(entry(session, 'e2'));
    expect(lastPost(server).precondition).toBe('p2');
    // The server now offers scoped reads (reload), the delete was classic.
    server.scoped = true;
    await session.reloadEntries();
    await session.undoDelete();
    expect(lastPost(server).precondition).toBe('p3');
    expect(session.writeMessage()).toBe(SAVED_MESSAGE);
  });

  it('treats a 404 of the scoped write route as not written and reloads', async () => {
    const { session, server } = await setup();
    server.api.mutate.mockImplementationOnce((_s, input) => {
      server.posts.push(input);
      return Promise.reject(new ApiFailure(404));
    });
    server.scoped = false;
    session.beginEdit(entry(session, 'e1'));
    session.setDraftText('Hafermilch');
    const reads = server.api.entries.mock.calls.length;
    await session.saveDraft();
    expect(session.uncertain()).toBeNull();
    expect(session.needsReview()).toBe(true);
    expect(server.api.entries.mock.calls.length).toBe(reads + 1);
    session.reviewDraft();
    await session.saveDraft();
    expect(lastPost(server).precondition).toBe('p1');
    expect(session.writeMessage()).toBe(SAVED_MESSAGE);
  });
});
