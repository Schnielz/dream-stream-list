import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamAdmin } from './stream-admin';
import { StreamNav } from './stream-nav';

/** ADR-44 §4 (#391): start on the overview, no default stream anywhere. */
const stream = (streamId: string) => ({
  streamId,
  name: streamId,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
  role: 'owner' as const,
  revision: '0',
  orderRevision: '0',
});
const account = {
  accountId: 'a',
  defaultStreamId: 'gone',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const page = (id: string) => ({
  precondition: `p-${id}`,
  revision: '0',
  orderRevision: '0',
  entries: [],
  order: [],
});

function setup(ids: string[], api: Record<string, unknown> = {}) {
  let listed = ids.map(stream);
  const entries = vi.fn((id: string) => Promise.resolve(page(id)));
  const streams = vi.fn(() => Promise.resolve({ streams: listed }));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          session: () => Promise.resolve(account),
          streams,
          entries,
          ...api,
        },
      },
    ],
  });
  const session = TestBed.inject(SessionState);
  const nav = TestBed.inject(StreamNav);
  return {
    session,
    nav,
    entries,
    streams,
    list: (next: string[]) => (listed = next.map(stream)),
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('starts on the overview, also with a single stream', async () => {
  const t = setup(['only']);
  await t.session.restore();
  TestBed.tick();
  expect(t.nav.view()).toBe('list');
});

it('is a usable empty overview without any stream', async () => {
  const t = setup([]);
  await t.session.restore();
  TestBed.tick();
  expect(t.nav.view()).toBe('list');
  expect(t.session.selected()).toBe('');
  expect(t.session.message()).toBe('');
  expect(t.session.streamsEditable()).toBe(true);
  await t.session.reloadEntries();
  expect(t.entries).not.toHaveBeenCalled();
  expect(t.session.message()).toBe('');
});

it('leaves a stale cached list without any stream on reconnect', async () => {
  const t = setup([]);
  await t.session.restore();
  t.session.offlineSince.set('2030-01-01T00:00:00Z');
  await t.session.reconnect();
  expect(t.session.offlineSince()).toBeNull();
  expect(t.entries).not.toHaveBeenCalled();
});

it('returns to the overview after deleting the open stream', async () => {
  const t = setup(['a1', 'b1'], {
    deleteStream: () => Promise.resolve({ streamId: 'b1', deleted: true }),
  });
  await t.session.restore();
  await t.nav.open('b1');
  TestBed.tick();
  const admin = TestBed.inject(StreamAdmin);
  expect(await admin.deleteSelected(t.session.selectedPrecondition()!)).toBe(
    true,
  );
  TestBed.tick();
  expect(t.session.selected()).toBe('');
  expect(t.nav.view()).toBe('list');
});

it('deletes the former default stream like any other, down to none', async () => {
  const t = setup(['gone'], {
    deleteStream: () => Promise.resolve({ streamId: 'gone', deleted: true }),
  });
  await t.session.restore();
  await t.nav.open('gone');
  TestBed.tick();
  const admin = TestBed.inject(StreamAdmin);
  expect(await admin.deleteSelected(t.session.selectedPrecondition()!)).toBe(
    true,
  );
  TestBed.tick();
  expect(t.session.streams()).toEqual([]);
  expect(t.nav.view()).toBe('list');
});

it('returns to the overview and says so when the open stream is gone', async () => {
  const t = setup(['a1', 'b1']);
  await t.session.restore();
  await t.nav.open('b1');
  TestBed.tick();
  t.list(['a1']);
  await t.session.pollStreams();
  TestBed.tick();
  expect(t.session.selected()).toBe('');
  expect(t.nav.view()).toBe('list');
  expect(t.session.lostAccess()?.streamName).toBe('b1');
});

it('stays silent when a stream that was never opened disappears', async () => {
  const t = setup(['a1', 'b1']);
  await t.session.restore();
  t.list(['b1']);
  await t.session.pollStreams();
  expect(t.session.lostAccess()).toBeNull();
  expect(t.session.message()).toBe('');
  expect(t.session.selected()).toBe('');
});
