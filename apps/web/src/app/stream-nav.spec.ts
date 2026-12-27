import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadApi, type Stream } from './read-api';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';

const stream = (streamId: string): Stream => ({
  streamId,
  name: streamId,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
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
  TestBed.inject(I18n).setLanguage('de');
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

it('starts on the list with a single stream, too (ADR-44)', () => {
  const { nav } = setup(1);
  expect(nav.view()).toBe('list');
});

it('opens the selected stream although its kept draft locks switching', async () => {
  const { session, nav } = setup(2);
  await session.select('one');
  session.beginCreate('item');
  session.setDraftText('x');
  expect(await nav.open('two')).toBe(false);
  expect(await nav.open('one')).toBe(true);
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

describe('history layers for selection and search (#199)', () => {
  /**
   * The real traversal is asynchronous and jsdom only partly emulates it;
   * the tests record the calls and fire `popstate` like the browser does.
   */
  function spyHistory() {
    const push = vi.spyOn(history, 'pushState');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const go = vi.spyOn(history, 'go').mockImplementation(() => {});
    const pop = (state: unknown = null) =>
      window.dispatchEvent(new PopStateEvent('popstate', { state }));
    return { push, back, go, pop };
  }
  afterEach(() => vi.restoreAllMocks());

  it('browser back while selecting only ends the selection; the next back goes to the list', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    const close = vi.fn();
    nav.openLayer('selection', close);
    expect(h.push).toHaveBeenCalledTimes(1);
    h.pop();
    expect(close).toHaveBeenCalledTimes(1);
    expect(nav.view()).toBe('stream');
    h.pop();
    expect(nav.view()).toBe('list');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('header back while selecting only ends the selection and drops its entry', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    const close = vi.fn();
    nav.openLayer('selection', close);
    expect(nav.back()).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(nav.view()).toBe('stream');
    expect(h.back).toHaveBeenCalledTimes(1);
    // The popstate of that history.back() must not leave the stream.
    h.pop();
    expect(nav.view()).toBe('stream');
    expect(nav.back()).toBe(true);
    expect(nav.view()).toBe('list');
  });

  it('closing a layer in the UI (Escape, button) removes its entry without leaving the stream', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    const close = vi.fn();
    nav.openLayer('search', close);
    nav.closeLayer('search');
    expect(h.back).toHaveBeenCalledTimes(1);
    h.pop();
    expect(nav.view()).toBe('stream');
    expect(close).not.toHaveBeenCalled();
    // The next real back leaves the stream as usual.
    h.pop();
    expect(nav.view()).toBe('list');
  });

  it('adds no duplicate entries when a layer is opened twice or opened and closed repeatedly', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    nav.openLayer('search', () => {});
    nav.openLayer('search', () => {});
    expect(h.push).toHaveBeenCalledTimes(1);
    nav.closeLayer('search');
    nav.closeLayer('search');
    expect(h.back).toHaveBeenCalledTimes(1);
    h.pop();
    for (let i = 0; i < 3; i++) {
      nav.openLayer('search', () => {});
      nav.closeLayer('search');
      h.pop();
    }
    expect(h.push.mock.calls.length).toBe(4);
    expect(h.back.mock.calls.length).toBe(4);
    expect(nav.view()).toBe('stream');
  });

  it('defers a reopen until the entry of the previous close is gone', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    nav.openLayer('selection', () => {});
    nav.closeLayer('selection');
    const close = vi.fn();
    // Reopened before the browser delivered the popstate of the close.
    nav.openLayer('selection', close);
    expect(h.push).toHaveBeenCalledTimes(1);
    h.pop();
    expect(h.push).toHaveBeenCalledTimes(2);
    h.pop();
    expect(close).toHaveBeenCalledTimes(1);
    expect(nav.view()).toBe('stream');
  });

  it('closes the newest layer first when search and selection are both open', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    const selection = vi.fn();
    const search = vi.fn();
    nav.openLayer('selection', selection);
    nav.openLayer('search', search);
    h.pop();
    expect(search).toHaveBeenCalledTimes(1);
    expect(selection).not.toHaveBeenCalled();
    h.pop();
    expect(selection).toHaveBeenCalledTimes(1);
    expect(nav.view()).toBe('stream');
  });

  it('search from an overview hit: back closes the search, the next back shows the overview search again', async () => {
    const { nav } = setup(2);
    nav.overviewQuery.set('Äpfel');
    await nav.openSearchHit('two', 'entry-7', 'Äpfel');
    const h = spyHistory();
    const close = vi.fn();
    nav.openLayer('search', close);
    h.pop();
    expect(close).toHaveBeenCalledTimes(1);
    expect(nav.view()).toBe('stream');
    h.pop();
    expect(nav.view()).toBe('list');
    expect(nav.overviewQuery()).toBe('Äpfel');
  });

  it('keeps the lock for leaving the stream after a layer was closed by back', async () => {
    const { session, nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    nav.openLayer('selection', () => {});
    session.beginCreate('item');
    session.setDraftText('Entwurf');
    // Closing the layer is allowed with a draft: nothing is left.
    h.pop();
    expect(nav.view()).toBe('stream');
    h.pop();
    expect(nav.view()).toBe('stream');
    expect(nav.notice()).toContain('Zurück erst möglich');
    expect(nav.back()).toBe(false);
    expect(session.draft()?.content.text).toBe('Entwurf');
  });

  it('restores a composer pop by forward traversal without adding history or closing layers', async () => {
    const { nav, session } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    const field = document.createElement('textarea');
    document.body.append(field);
    const release = nav.registerComposer(() =>
      document.activeElement === field ? field : null,
    );
    const close = vi.fn();
    const streamState: unknown = history.state;
    nav.openLayer('search', close);
    const layerState: unknown = history.state;
    session.beginCreate('item');
    session.setDraftText('Morgen 5 €');
    field.focus();
    const pointer = new PointerEvent('pointerdown', { cancelable: true });
    nav.preserveComposerFocus(pointer);
    expect(pointer.defaultPrevented).toBe(true);
    h.pop(streamState);
    expect(document.activeElement).not.toBe(field);
    expect(h.go).toHaveBeenCalledWith(1);
    expect(h.push).toHaveBeenCalledTimes(1); // only the search layer
    expect(close).not.toHaveBeenCalled();
    expect(session.draft()?.content.text).toBe('Morgen 5 €');
    h.pop(layerState); // own forward restoration
    expect(close).not.toHaveBeenCalled();
    h.pop(); // next real back closes search, not stream
    expect(close).toHaveBeenCalledOnce();
    expect(nav.view()).toBe('stream');
    release();
    field.remove();
  });

  it.each([
    null,
    { dreamStream: 'layer' },
    { dreamStreamScope: 'old', dreamStreamPosition: 0 },
  ])(
    'does not await restoration for unknown/old history state %j',
    async (state) => {
      const { nav } = setup(2);
      await nav.open('two');
      const h = spyHistory();
      const field = document.createElement('textarea');
      document.body.append(field);
      nav.registerComposer(() =>
        document.activeElement === field ? field : null,
      );
      field.focus();
      h.pop(state);
      expect(document.activeElement).not.toBe(field);
      expect(h.go).not.toHaveBeenCalled();
      h.pop();
      expect(nav.view()).toBe('list');
      field.remove();
    },
  );

  it('updates positions for own pending pops before pushing a reopened layer', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const streamState: unknown = history.state;
    const h = spyHistory();
    const field = document.createElement('textarea');
    document.body.append(field);
    nav.registerComposer(() =>
      document.activeElement === field ? field : null,
    );
    nav.openLayer('search', () => {});
    const oldLayer = history.state as { dreamStreamPosition: number };
    nav.closeLayer('search');
    const close = vi.fn();
    nav.openLayer('selection', close);
    field.focus();
    h.pop(streamState); // own close; focus is untouched
    expect(document.activeElement).toBe(field);
    const reopened = history.state as { dreamStreamPosition: number };
    expect(reopened.dreamStreamPosition).toBe(oldLayer.dreamStreamPosition);
    h.pop(streamState); // actual Back only blurs and restores
    expect(h.go).toHaveBeenCalledExactlyOnceWith(1);
    expect(close).not.toHaveBeenCalled();
    h.pop(reopened);
    h.pop(streamState);
    expect(close).toHaveBeenCalledOnce();
    h.pop();
    expect(nav.view()).toBe('list');
    field.remove();
  });

  it('ignores layers outside an open stream', () => {
    const { nav } = setup(2);
    const h = spyHistory();
    nav.openLayer('search', () => {});
    expect(h.push).not.toHaveBeenCalled();
  });

  it('leaving for the list with open layers removes the stream and layer entries at once', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    nav.openLayer('selection', () => {});
    nav.openLayer('search', () => {});
    expect(nav.toList()).toBe(true);
    expect(h.go).toHaveBeenCalledWith(-3);
    expect(nav.view()).toBe('list');
    h.pop();
    expect(nav.view()).toBe('list');
    // Opening again starts with a clean stack.
    await nav.open('one');
    nav.openLayer('search', () => {});
    h.pop();
    expect(nav.view()).toBe('stream');
  });

  it('closes the edit dialog first, then selection/search, then the stream (#271)', async () => {
    const { nav } = setup(2);
    await nav.open('two');
    const h = spyHistory();
    const search = vi.fn();
    const edit = vi.fn();
    nav.openLayer('search', search);
    nav.openLayer('edit', edit);
    expect(h.push).toHaveBeenCalledTimes(2);
    h.pop();
    expect(edit).toHaveBeenCalledTimes(1);
    expect(search).not.toHaveBeenCalled();
    h.pop();
    expect(search).toHaveBeenCalledTimes(1);
    expect(nav.view()).toBe('stream');
    h.pop();
    expect(nav.view()).toBe('list');
  });

  it('a settings layer also works on the list and never leaves the app (#271)', () => {
    const { nav } = setup(2);
    const h = spyHistory();
    const close = vi.fn();
    nav.openLayer('settings', close);
    expect(h.push).toHaveBeenCalledTimes(1);
    h.pop();
    expect(close).toHaveBeenCalledTimes(1);
    expect(nav.view()).toBe('list');
    // Closed in the UI: its entry goes again.
    nav.openLayer('settings', close);
    nav.closeLayer('settings');
    expect(h.back).toHaveBeenCalledTimes(1);
    h.pop();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('archive view on the list (ADR-40, #284)', () => {
  afterEach(() => vi.restoreAllMocks());

  function spies() {
    const push = vi.spyOn(history, 'pushState');
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const pop = () =>
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    return { push, back, pop };
  }

  it('enter pushes one entry and browser back closes the archive', () => {
    const { nav } = setup(2);
    const h = spies();
    nav.enterArchive();
    nav.enterArchive();
    expect(nav.archiveOpen()).toBe(true);
    expect(h.push).toHaveBeenCalledTimes(1);
    h.pop();
    expect(nav.archiveOpen()).toBe(false);
    expect(nav.view()).toBe('list');
    expect(h.back).not.toHaveBeenCalled();
  });

  it('exit drops its own entry and ignores that popstate', () => {
    const { nav } = setup(2);
    const h = spies();
    nav.enterArchive();
    nav.exitArchive();
    nav.exitArchive();
    expect(nav.archiveOpen()).toBe(false);
    expect(h.back).toHaveBeenCalledTimes(1);
    nav.enterArchive();
    h.pop(); // the own traversal
    expect(nav.archiveOpen()).toBe(true);
  });

  it('a stream opened from the archive returns into the archive', async () => {
    const { nav } = setup(2);
    nav.overviewQuery.set('alt');
    nav.enterArchive();
    await nav.open('two');
    const h = spies();
    h.pop();
    expect(nav.view()).toBe('list');
    expect(nav.archiveOpen()).toBe(true);
    await nav.open('two');
    expect(nav.back()).toBe(true);
    expect(nav.archiveOpen()).toBe(true);
    expect(nav.overviewQuery()).toBe('alt');
    h.pop(); // the own traversal of the header arrow
    h.pop();
    expect(nav.archiveOpen()).toBe(false);
    expect(nav.overviewQuery()).toBe('alt');
  });

  it.each(['archive', 'folder'])(
    'the header arrow’s own traversal keeps the %s open',
    async (mode) => {
      const { nav } = setup(2);
      const h = spies();
      if (mode === 'archive') nav.enterArchive();
      else nav.enterFolder('f');
      await nav.open('two');
      expect(nav.back()).toBe(true);
      h.pop(); // the traversal the arrow itself started
      expect(nav.archiveOpen()).toBe(mode === 'archive');
      expect(nav.currentFolderId()).toBe(mode === 'folder' ? 'f' : null);
      h.pop(); // the next real Back leaves it
      expect(nav.archiveOpen()).toBe(false);
      expect(nav.currentFolderId()).toBeNull();
    },
  );

  it('is closed when the session ends', () => {
    const { session, nav } = setup(2);
    nav.enterArchive();
    session.account.set(null);
    TestBed.tick();
    expect(nav.archiveOpen()).toBe(false);
  });

  it('cannot be entered from inside a folder or an open stream', async () => {
    const { nav } = setup(2);
    const h = spies();
    nav.enterFolder('f');
    nav.enterArchive();
    expect(nav.archiveOpen()).toBe(false);
    nav.exitFolder();
    h.pop();
    await nav.open('two');
    nav.enterArchive();
    expect(nav.archiveOpen()).toBe(false);
  });
});

describe('cold start inside a stream (#271 AC 4)', () => {
  afterEach(() => vi.restoreAllMocks());

  function stubActivation(active: () => boolean) {
    vi.stubGlobal('navigator', {
      onLine: true,
      locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
      userActivation: {
        get isActive() {
          return active();
        },
      },
    });
  }

  it('re-anchors the list below the stream with the first user gesture', async () => {
    let active = false;
    stubActivation(() => active);
    const { nav } = setup(2);
    const push = vi.spyOn(history, 'pushState');
    const replace = vi.spyOn(history, 'replaceState');
    // Opened by a notification tap or start link: no gesture in the page.
    await nav.open('two');
    expect(push).toHaveBeenCalledTimes(1);
    // A pointerdown without activation (touch) changes nothing yet.
    window.dispatchEvent(new Event('pointerdown'));
    expect(push).toHaveBeenCalledTimes(1);
    active = true;
    window.dispatchEvent(new Event('pointerup'));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.lastCall?.[0]).toMatchObject({ dreamStream: 'list' });
    expect(push).toHaveBeenCalledTimes(2);
    expect(push.mock.lastCall?.[0]).toMatchObject({ dreamStream: 'stream' });
    // Only once.
    window.dispatchEvent(new Event('click'));
    expect(push).toHaveBeenCalledTimes(2);
    // Back from the stream lands on the (re-anchored) list.
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(nav.view()).toBe('list');
  });

  it('does not re-anchor a stream opened by a tap', async () => {
    stubActivation(() => true);
    const { nav } = setup(2);
    const push = vi.spyOn(history, 'pushState');
    const replace = vi.spyOn(history, 'replaceState');
    await nav.open('two');
    window.dispatchEvent(new Event('click'));
    expect(push).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  });

  /** A fake `CloseWatcher` (jsdom has none); `request` = phone Back. */
  function stubCloseWatcher() {
    const watchers: {
      onclose: ((event: Event) => void) | null;
      destroyed: boolean;
      request: () => void;
    }[] = [];
    class FakeCloseWatcher {
      onclose: ((event: Event) => void) | null = null;
      destroyed = false;
      constructor() {
        watchers.push(this);
      }
      destroy() {
        this.destroyed = true;
      }
      request() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.onclose?.(new Event('close'));
      }
    }
    vi.stubGlobal('CloseWatcher', FakeCloseWatcher);
    return watchers;
  }

  it('Back before any gesture shows the list through a close watcher', async () => {
    stubActivation(() => false);
    const watchers = stubCloseWatcher();
    const { nav } = setup(2);
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    await nav.open('two');
    expect(watchers).toHaveLength(1);
    // Android Back without any tap: a close request, no history traversal.
    watchers[0]!.request();
    expect(nav.view()).toBe('list');
    // The stream's own entry goes, the list entry stays the base.
    expect(back).toHaveBeenCalledTimes(1);
    expect(watchers).toHaveLength(1);
  });

  it('a refused Back before any gesture keeps the stream and watches again', async () => {
    stubActivation(() => false);
    const watchers = stubCloseWatcher();
    const { session, nav } = setup(2);
    await nav.open('two');
    session.beginCreate('item');
    session.setDraftText('Entwurf');
    watchers[0]!.request();
    expect(nav.view()).toBe('stream');
    expect(nav.notice()).toContain('Zurück erst möglich');
    expect(watchers).toHaveLength(2);
    expect(watchers[1]!.destroyed).toBe(false);
    session.discardDraft();
  });

  it('the first gesture ends the close watcher (history takes over)', async () => {
    let active = false;
    stubActivation(() => active);
    const watchers = stubCloseWatcher();
    const { nav } = setup(2);
    await nav.open('two');
    expect(watchers[0]!.destroyed).toBe(false);
    active = true;
    window.dispatchEvent(new Event('pointerup'));
    expect(watchers[0]!.destroyed).toBe(true);
    // A late close request of the old watcher changes nothing.
    watchers[0]!.onclose?.(new Event('close'));
    expect(nav.view()).toBe('stream');
  });

  it('no close watcher for a stream opened by a tap', async () => {
    stubActivation(() => true);
    const watchers = stubCloseWatcher();
    const { nav } = setup(2);
    await nav.open('two');
    expect(watchers).toHaveLength(0);
  });

  it('#389: a gesture inside a self-opened dialog re-anchors after it closed', async () => {
    let active = false;
    stubActivation(() => active);
    const { nav } = setup(2);
    await nav.open('two');
    nav.openLayer('release-notes', () => {});
    active = true;
    window.dispatchEvent(new Event('pointerdown'));
    vi.spyOn(history, 'back').mockImplementation(() => {});
    nav.closeLayer('release-notes');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    const replace = vi.spyOn(history, 'replaceState');
    window.dispatchEvent(new Event('click'));
    expect(replace.mock.lastCall?.[0]).toMatchObject({ dreamStream: 'list' });
  });

  it('forgets the pending re-anchor once the stream was left', async () => {
    let active = false;
    stubActivation(() => active);
    const { nav } = setup(2);
    await nav.open('two');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    expect(nav.toList()).toBe(true);
    const push = vi.spyOn(history, 'pushState');
    active = true;
    window.dispatchEvent(new Event('click'));
    expect(push).not.toHaveBeenCalled();
  });
});
