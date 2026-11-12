import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';

const stream = (streamId: string): Stream => ({
  streamId,
  name: streamId,
  createdAt: '2030-01-01T00:00:00Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});
function setup(count = 2) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn((id: string) =>
            Promise.resolve({
              precondition: `p-${id}`,
              revision: '0',
              orderRevision: '0',
              entries: [],
              order: [],
            }),
          ),
        },
      },
    ],
  });
  const session = TestBed.inject(SessionState);
  const nav = TestBed.inject(StreamNav);
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'one',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set(
    ['one', 'two', 'three'].slice(0, count).map((id) => stream(id)),
  );
  TestBed.tick();
  return { session, nav };
}
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('starts on the list when there are several streams and opens one on tap', async () => {
  const { session, nav } = setup(2);
  expect(nav.view()).toBe('list');
  expect(await nav.open('two')).toBe(true);
  expect(nav.view()).toBe('stream');
  expect(session.selected()).toBe('two');
});

it('opens the only stream directly', () => {
  const { nav } = setup(1);
  expect(nav.view()).toBe('stream');
});

it('refuses to leave a stream with an open draft and keeps the draft', async () => {
  const { session, nav } = setup(2);
  await nav.open('two');
  session.beginCreate('item');
  session.setDraftText('Entwurf');
  expect(nav.toList()).toBe(false);
  expect(nav.view()).toBe('stream');
  expect(nav.notice()).toContain('Zurück erst möglich');
  expect(session.draft()?.content.text).toBe('Entwurf');
  session.discardDraft();
  expect(nav.toList()).toBe(true);
  expect(nav.view()).toBe('list');
});

it('does not open another stream while a draft exists', async () => {
  const { session, nav } = setup(2);
  await nav.open('one');
  session.beginCreate('item');
  session.setDraftText('x');
  expect(await nav.open('two')).toBe(false);
  expect(session.selected()).toBe('one');
});

it('returns to the list when the session ends', async () => {
  const { session, nav } = setup(2);
  await nav.open('two');
  session.account.set(null);
  TestBed.tick();
  expect(nav.view()).toBe('list');
});

it('hands a content hit with its query to the opened stream (#179)', async () => {
  const { session, nav } = setup(2);
  expect(await nav.openSearchHit('two', 'entry-7', 'Äpfel')).toBe(true);
  expect(nav.view()).toBe('stream');
  expect(session.selected()).toBe('two');
  expect(nav.searchHandoff()).toEqual({
    streamId: 'two',
    entryId: 'entry-7',
    query: 'Äpfel',
  });
});

it('drops a content hit handoff when switching is locked', async () => {
  const { session, nav } = setup(2);
  await nav.open('one');
  session.beginCreate('item');
  session.setDraftText('Entwurf');
  expect(await nav.openSearchHit('two', 'entry-7', 'Äpfel')).toBe(false);
  expect(nav.searchHandoff()).toBeNull();
  expect(session.selected()).toBe('one');
});

it('forgets the overview search and a pending handoff when the session ends', () => {
  const { session, nav } = setup(2);
  nav.overviewQuery.set('privat');
  nav.searchHandoff.set({ streamId: 'two', entryId: 'x', query: 'privat' });
  session.account.set(null);
  TestBed.tick();
  expect(nav.overviewQuery()).toBe('');
  expect(nav.searchHandoff()).toBeNull();
});

it('forgets a pending handoff when going back to the list', async () => {
  const { nav } = setup(2);
  await nav.openSearchHit('two', 'entry-7', 'Äpfel');
  expect(nav.toList()).toBe(true);
  expect(nav.searchHandoff()).toBeNull();
});

it('forgets a pending handoff on the browser back button', async () => {
  const { nav } = setup(2);
  await nav.openSearchHit('two', 'entry-7', 'Äpfel');
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(nav.view()).toBe('list');
  expect(nav.searchHandoff()).toBeNull();
});

it('does not apply an old query to a later normal open of the same stream', async () => {
  const { nav } = setup(2);
  // A handoff that was never taken over (e.g. the stream was still loading).
  nav.searchHandoff.set({ streamId: 'two', entryId: 'entry-7', query: 'alt' });
  expect(await nav.open('two')).toBe(true);
  expect(nav.searchHandoff()).toBeNull();
});

it('forgets a handoff when another stream than its target is selected', async () => {
  const { session, nav } = setup(2);
  await nav.openSearchHit('two', 'entry-7', 'Äpfel');
  TestBed.tick();
  expect(nav.searchHandoff()?.streamId).toBe('two');
  await session.select('one');
  TestBed.tick();
  expect(nav.searchHandoff()).toBeNull();
});
