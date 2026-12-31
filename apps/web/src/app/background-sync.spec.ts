import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { ArchivedStreamsState } from './archived-streams-state';
import { PinnedStreamsState } from './pinned-streams-state';
import { ApiFailure } from './read-api';
import { HiddenOpenCountsState } from './hidden-open-counts-state';
import { BackgroundSync } from './background-sync';
import { FolderStateService } from './folder-state';
import { StreamIconState } from './stream-icon-state';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';

/**
 * ADR-36 §4 wiring: the folder overview is loaded together with the
 * stream list (account appears) and refreshed in the background, the
 * same way `SharingState` already is. Trivial wiring per
 * `dsl-tdd-tests`: coverage of the actual calls, no artificial RED.
 *
 * #325 Nachtrag: `account()` alone is not enough — the cache is only
 * claimed (writes accepted by `OfflineCache.owned()`) once
 * `SessionState.cacheAccountId()` equals the account id. The real
 * `SessionState.login()`/`restore()` set `account` before `claimCache`
 * resolves, so these tests set `account` and `cacheAccountId`
 * separately to reproduce that gap.
 */
function setup() {
  const folders = vi.fn(() =>
    Promise.resolve({ revision: '0', folders: [], assignments: [] }),
  );
  const archivedStreams = vi.fn(() =>
    Promise.resolve<{ streamIds: string[] }>({ streamIds: [] }),
  );
  const streamIcons = vi.fn(() => Promise.resolve({ icons: [] }));
  const pinnedStreams = vi.fn(() =>
    Promise.resolve<{ streamIds: string[] }>({ streamIds: [] }),
  );
  const hiddenOpenCounts = vi.fn(() =>
    Promise.resolve<{ streamIds: string[] }>({ streamIds: [] }),
  );
  const streams = vi.fn(() => Promise.resolve({ streams: [] }));
  const sharing = vi.fn(() => Promise.resolve({ streams: [], joined: [] }));
  // #352: the language-preference load the background sync now triggers.
  const preferences = vi.fn(() => Promise.resolve({ language: null }));
  const putPreference = vi.fn(() => Promise.resolve({ language: 'de' }));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          folders,
          archivedStreams,
          pinnedStreams,
          hiddenOpenCounts,
          streamIcons,
          streams,
          sharing,
          preferences,
          putPreference,
        },
      },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  const folderState = TestBed.inject(FolderStateService);
  const streamIconState = TestBed.inject(StreamIconState);
  const archiveState = TestBed.inject(ArchivedStreamsState);
  const pinState = TestBed.inject(PinnedStreamsState);
  const pinLoadFromCacheSpy = vi.spyOn(pinState, 'loadFromCache');
  const archiveLoadFromCacheSpy = vi.spyOn(archiveState, 'loadFromCache');
  const refreshSpy = vi.spyOn(folderState, 'refresh');
  const loadFromCacheSpy = vi.spyOn(folderState, 'loadFromCache');
  const streamIconRefreshSpy = vi.spyOn(streamIconState, 'refresh');
  const streamIconLoadFromCacheSpy = vi.spyOn(streamIconState, 'loadFromCache');
  const hiddenState = TestBed.inject(HiddenOpenCountsState);
  const hiddenLoadFromCacheSpy = vi.spyOn(hiddenState, 'loadFromCache');
  const sync = TestBed.inject(BackgroundSync);
  void sync;
  return {
    session,
    hiddenOpenCounts,
    hiddenState,
    hiddenLoadFromCacheSpy,
    pinnedStreams,
    pinState,
    pinLoadFromCacheSpy,
    archivedStreams,
    archiveState,
    archiveLoadFromCacheSpy,
    folderState,
    refreshSpy,
    loadFromCacheSpy,
    folders,
    streamIconState,
    streamIconRefreshSpy,
    streamIconLoadFromCacheSpy,
  };
}

function account(accountId: string) {
  return {
    accountId,
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('document', {
    ...document,
    visibilityState: 'visible',
    addEventListener: document.addEventListener.bind(document),
    removeEventListener: document.removeEventListener.bind(document),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('BackgroundSync wires the folder overview (ADR-36 §4)', () => {
  it('loads the folder cache and refreshes once the cache is claimed', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.loadFromCacheSpy).toHaveBeenCalledWith('a');
    expect(t.refreshSpy).toHaveBeenCalledWith('a');
    expect(t.streamIconLoadFromCacheSpy).toHaveBeenCalledWith('a');
    expect(t.streamIconRefreshSpy).toHaveBeenCalledWith('a');
  });

  it('empties the folder state when the account disappears', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    TestBed.tick();
    await Promise.resolve();
    t.session.account.set(null);
    TestBed.tick();
    await Promise.resolve();
    expect(t.folderState.state()).toEqual({
      revision: '0',
      folders: [],
      assignments: [],
    });
    expect(t.streamIconState.icons()).toEqual(new Map());
  });
});

describe('BackgroundSync defers cache writes until the cache is claimed (#325)', () => {
  it('does not refresh or read the cache while the account appeared but the cache is not claimed yet', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.loadFromCacheSpy).not.toHaveBeenCalled();
    expect(t.refreshSpy).not.toHaveBeenCalled();
    expect(t.streamIconLoadFromCacheSpy).not.toHaveBeenCalled();
    expect(t.streamIconRefreshSpy).not.toHaveBeenCalled();
  });

  it('refreshes exactly once each once cacheAccountId confirms the claim', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    TestBed.tick();
    await Promise.resolve();
    t.session.cacheAccountId.set('a');
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.loadFromCacheSpy).toHaveBeenCalledTimes(1);
    expect(t.loadFromCacheSpy).toHaveBeenCalledWith('a');
    expect(t.refreshSpy).toHaveBeenCalledTimes(1);
    expect(t.refreshSpy).toHaveBeenCalledWith('a');
    expect(t.streamIconLoadFromCacheSpy).toHaveBeenCalledTimes(1);
    expect(t.streamIconLoadFromCacheSpy).toHaveBeenCalledWith('a');
    expect(t.streamIconRefreshSpy).toHaveBeenCalledTimes(1);
    expect(t.streamIconRefreshSpy).toHaveBeenCalledWith('a');
    // Further ticks must not fire another immediate refresh.
    TestBed.tick();
    await Promise.resolve();
    expect(t.loadFromCacheSpy).toHaveBeenCalledTimes(1);
    expect(t.refreshSpy).toHaveBeenCalledTimes(1);
  });

  it('account switch A→B resets state first and refreshes B only after B is claimed', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    t.refreshSpy.mockClear();
    t.loadFromCacheSpy.mockClear();
    t.streamIconRefreshSpy.mockClear();
    t.streamIconLoadFromCacheSpy.mockClear();

    // B appears, but its cache is not claimed yet: state resets, but no
    // refresh/loadFromCache for B yet (and none for A's stale id either).
    t.session.account.set(account('b'));
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.folderState.state()).toEqual({
      revision: '0',
      folders: [],
      assignments: [],
    });
    expect(t.streamIconState.icons()).toEqual(new Map());
    expect(t.refreshSpy).not.toHaveBeenCalled();
    expect(t.loadFromCacheSpy).not.toHaveBeenCalled();

    // B's cache gets claimed: exactly one refresh for B.
    t.session.cacheAccountId.set('b');
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(t.loadFromCacheSpy).toHaveBeenCalledTimes(1);
    expect(t.loadFromCacheSpy).toHaveBeenCalledWith('b');
    expect(t.refreshSpy).toHaveBeenCalledTimes(1);
    expect(t.refreshSpy).toHaveBeenCalledWith('b');
    expect(t.streamIconLoadFromCacheSpy).toHaveBeenCalledTimes(1);
    expect(t.streamIconLoadFromCacheSpy).toHaveBeenCalledWith('b');
    expect(t.streamIconRefreshSpy).toHaveBeenCalledTimes(1);
    expect(t.streamIconRefreshSpy).toHaveBeenCalledWith('b');
  });

  it('logout empties the states even while the cache was never claimed', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    TestBed.tick();
    await Promise.resolve();
    t.session.account.set(null);
    TestBed.tick();
    await Promise.resolve();
    expect(t.folderState.state()).toEqual({
      revision: '0',
      folders: [],
      assignments: [],
    });
    expect(t.streamIconState.icons()).toEqual(new Map());
  });
});

describe('BackgroundSync wires the stream archive (ADR-40)', () => {
  const settle = async () => {
    TestBed.tick();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it('loads the cache and asks the server once the cache is claimed, then every 60 s', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    await settle();
    expect(t.archivedStreams).not.toHaveBeenCalled();
    t.session.cacheAccountId.set('a');
    await settle();
    expect(t.archiveLoadFromCacheSpy).toHaveBeenCalledExactlyOnceWith('a');
    expect(t.archivedStreams).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(t.archivedStreams).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.archivedStreams).toHaveBeenCalledTimes(2);
  });

  it('reads only the cache on an offline start', async () => {
    const t = setup();
    t.session.offlineUnconfirmed.set(true);
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    await settle();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.archiveLoadFromCacheSpy).toHaveBeenCalledWith('a');
    expect(t.archivedStreams).not.toHaveBeenCalled();
  });

  it('resets the archive on an account switch', async () => {
    const t = setup();
    t.archivedStreams.mockResolvedValueOnce({ streamIds: ['s1'] });
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    await settle();
    expect([...t.archiveState.archivedIds()]).toEqual(['s1']);
    t.session.account.set(account('b'));
    await settle();
    expect([...t.archiveState.archivedIds()]).toEqual([]);
  });
});

describe('ADR-44: background pin sync', () => {
  const settle = async () => {
    TestBed.tick();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it('loads the cache and asks the server once the cache is claimed, then every 60 s', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    await settle();
    expect(t.pinnedStreams).not.toHaveBeenCalled();
    t.session.cacheAccountId.set('a');
    await settle();
    expect(t.pinLoadFromCacheSpy).toHaveBeenCalledExactlyOnceWith('a');
    expect(t.pinnedStreams).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(t.pinnedStreams).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.pinnedStreams).toHaveBeenCalledTimes(2);
  });

  it('reads only the cache on an offline start', async () => {
    const t = setup();
    t.session.offlineUnconfirmed.set(true);
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    await settle();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.pinLoadFromCacheSpy).toHaveBeenCalledWith('a');
    expect(t.pinnedStreams).not.toHaveBeenCalled();
  });

  it('resets the pins on an account switch', async () => {
    const t = setup();
    t.pinnedStreams.mockResolvedValueOnce({ streamIds: ['s1'] });
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    await settle();
    expect([...t.pinState.pinnedIds()]).toEqual(['s1']);
    t.session.account.set(account('b'));
    await settle();
    expect([...t.pinState.pinnedIds()]).toEqual([]);
  });

  it('reloads the pins after a folder or archive change, not while offline', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    await settle();
    expect(t.pinnedStreams).toHaveBeenCalledTimes(1);
    t.folderState.state.set({
      revision: '1',
      folders: [],
      assignments: [{ streamId: 's1', folderId: 'f' }],
    });
    await settle();
    expect(t.pinnedStreams).toHaveBeenCalledTimes(2);
    // The same levels under a newer revision are no change.
    t.folderState.state.set({
      revision: '2',
      folders: [],
      assignments: [{ streamId: 's1', folderId: 'f' }],
    });
    await settle();
    expect(t.pinnedStreams).toHaveBeenCalledTimes(2);
    t.archivedStreams.mockResolvedValueOnce({ streamIds: ['s2'] });
    await t.archiveState.refresh('a');
    await settle();
    expect(t.pinnedStreams).toHaveBeenCalledTimes(3);
    t.session.offlineUnconfirmed.set(true);
    t.folderState.state.set({ revision: '3', folders: [], assignments: [] });
    await settle();
    expect(t.pinnedStreams).toHaveBeenCalledTimes(3);
  });
});

describe('ADR-46: background hidden open count sync', () => {
  const settle = async () => {
    TestBed.tick();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  it('loads the cache and asks the server once the cache is claimed, then every 60 s', async () => {
    const t = setup();
    t.session.account.set(account('a'));
    await settle();
    expect(t.hiddenOpenCounts).not.toHaveBeenCalled();
    t.session.cacheAccountId.set('a');
    await settle();
    expect(t.hiddenLoadFromCacheSpy).toHaveBeenCalledExactlyOnceWith('a');
    expect(t.hiddenOpenCounts).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(t.hiddenOpenCounts).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.hiddenOpenCounts).toHaveBeenCalledTimes(2);
  });

  it('catches up with the next poll after a failed read, once', async () => {
    const t = setup();
    t.hiddenOpenCounts.mockRejectedValueOnce(new ApiFailure(500));
    // The double has no list writes; without them every poll would fail.
    Object.assign(TestBed.inject(OfflineCache), {
      saveStreams: () => Promise.resolve(),
      retainStreams: () => Promise.resolve(),
    });
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    await settle();
    expect(t.hiddenOpenCounts).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(t.hiddenOpenCounts).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.hiddenOpenCounts).toHaveBeenCalledTimes(2);
  });

  it('reads only the cache on an offline start', async () => {
    const t = setup();
    t.session.offlineUnconfirmed.set(true);
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    await settle();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.hiddenLoadFromCacheSpy).toHaveBeenCalledWith('a');
    expect(t.hiddenOpenCounts).not.toHaveBeenCalled();
  });

  it('resets the list on an account switch', async () => {
    const t = setup();
    t.hiddenOpenCounts.mockResolvedValueOnce({ streamIds: ['s1'] });
    t.session.account.set(account('a'));
    t.session.cacheAccountId.set('a');
    await settle();
    expect([...t.hiddenState.hiddenIds()]).toEqual(['s1']);
    t.session.account.set(account('b'));
    await settle();
    expect([...t.hiddenState.hiddenIds()]).toEqual([]);
  });
});
