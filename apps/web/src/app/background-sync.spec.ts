import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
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
 */
function setup() {
  const folders = vi.fn(() =>
    Promise.resolve({ revision: '0', folders: [], assignments: [] }),
  );
  const streamIcons = vi.fn(() => Promise.resolve({ icons: [] }));
  const streams = vi.fn(() => Promise.resolve({ streams: [] }));
  const sharing = vi.fn(() => Promise.resolve({ streams: [], joined: [] }));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: { folders, streamIcons, streams, sharing },
      },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  const folderState = TestBed.inject(FolderStateService);
  const streamIconState = TestBed.inject(StreamIconState);
  const refreshSpy = vi.spyOn(folderState, 'refresh');
  const loadFromCacheSpy = vi.spyOn(folderState, 'loadFromCache');
  const streamIconRefreshSpy = vi.spyOn(streamIconState, 'refresh');
  const streamIconLoadFromCacheSpy = vi.spyOn(streamIconState, 'loadFromCache');
  const sync = TestBed.inject(BackgroundSync);
  void sync;
  return {
    session,
    folderState,
    refreshSpy,
    loadFromCacheSpy,
    folders,
    streamIconState,
    streamIconRefreshSpy,
    streamIconLoadFromCacheSpy,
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
  it('loads the folder cache and refreshes once an account appears', async () => {
    const t = setup();
    t.session.account.set({
      accountId: 'a',
      defaultStreamId: 'home',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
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
    t.session.account.set({
      accountId: 'a',
      defaultStreamId: 'home',
      authenticationGeneration: '1',
      sessionExpiresAt: '2999-01-01',
    });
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
