import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadApi } from './read-api';
import { ConfirmDialog } from './confirm-dialog';
import { ImageOperations } from './image-operations';
import { OfflineCache } from './offline-cache';
import { I18n } from './i18n/i18n';
import { SessionState } from './session-state';

/**
 * #298 review P1/P2.2: the two confirms internal to `SessionState`
 * (`confirmDiscardForeign` in `claimCache`/login, `confirmDiscardRetainedImages`
 * in `logout`) must never let a concurrent session invalidation (a 401 of an
 * unrelated read, e.g. an overview search or background poll – #179) either
 * discard more than a plain expiry already does without asking, or apply a
 * stale answer to a session that has since changed.
 */
const auth = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2030-01-01T00:00:00Z',
};

function setup(api: Partial<ReadApi>) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: ReadApi, useValue: api }],
  });
  // #352: these specs assert German texts; the catalog defaults to English.
  TestBed.inject(I18n).setLanguage('de');
  return TestBed.inject(SessionState);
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
  vi.restoreAllMocks();
});

describe('logout() vs. confirmDiscardRetainedImages (#298 review)', () => {
  it('cancel keeps everything: no clear, account stays signed in', async () => {
    const state = setup({
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    vi.spyOn(TestBed.inject(ImageOperations), 'hasRetained').mockReturnValue(
      true,
    );
    const confirmDialog = TestBed.inject(ConfirmDialog);
    // Seed an account directly (no need to exercise login here).
    state.account.set(auth);
    const logoutPromise = state.logout();
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    expect(state.busy()).toBe(true);
    confirmDialog.answer(false);
    await logoutPromise;
    expect(state.busy()).toBe(false);
    expect(state.account()).toEqual(auth);
  });

  it('confirm discards: logout proceeds and clears the account', async () => {
    const state = setup({
      logout: vi.fn().mockResolvedValue({ loggedOut: true }),
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    vi.spyOn(TestBed.inject(ImageOperations), 'hasRetained').mockReturnValue(
      true,
    );
    const confirmDialog = TestBed.inject(ConfirmDialog);
    state.account.set(auth);
    const logoutPromise = state.logout();
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    confirmDialog.answer(true);
    await logoutPromise;
    expect(state.busy()).toBe(false);
    expect(state.account()).toBeNull();
  });

  it('double logout click: the second call no-ops while the first still decides', async () => {
    const state = setup({
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    vi.spyOn(TestBed.inject(ImageOperations), 'hasRetained').mockReturnValue(
      true,
    );
    const confirmDialog = TestBed.inject(ConfirmDialog);
    state.account.set(auth);
    const first = state.logout();
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    const second = state.logout();
    await second;
    // Only one request was ever queued (the second call never asked again).
    confirmDialog.answer(false);
    await first;
    expect(state.account()).toEqual(auth);
  });

  it('a concurrent login/register cannot run while the logout dialog is open', async () => {
    const login = vi.fn();
    const state = setup({
      login,
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    vi.spyOn(TestBed.inject(ImageOperations), 'hasRetained').mockReturnValue(
      true,
    );
    const confirmDialog = TestBed.inject(ConfirmDialog);
    state.account.set(auth);
    const logoutPromise = state.logout();
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    await state.login({ username: 'other', password: 'x' });
    expect(login).not.toHaveBeenCalled();
    confirmDialog.answer(false);
    await logoutPromise;
  });

  it('select() is refused while the logout dialog is open (stream switch)', async () => {
    const entries = vi.fn();
    const state = setup({
      streams: vi.fn().mockResolvedValue({
        streams: [
          { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
        ],
      }),
      entries,
    });
    vi.spyOn(TestBed.inject(ImageOperations), 'hasRetained').mockReturnValue(
      true,
    );
    const confirmDialog = TestBed.inject(ConfirmDialog);
    state.account.set(auth);
    state.selected.set('s');
    const logoutPromise = state.logout();
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    await state.select('other-stream');
    expect(entries).not.toHaveBeenCalled();
    confirmDialog.answer(false);
    await logoutPromise;
  });

  it(
    '#298 review P1: an unrelated 401 (background read) while the logout dialog ' +
      'is open dismisses the dialog, clears the session and releases busy – ' +
      'without the user ever answering',
    async () => {
      const state = setup({
        streams: vi.fn().mockResolvedValue({ streams: [] }),
      });
      vi.spyOn(TestBed.inject(ImageOperations), 'hasRetained').mockReturnValue(
        true,
      );
      const confirmDialog = TestBed.inject(ConfirmDialog);
      state.account.set(auth);
      const generation = state.sessionGeneration();
      const logoutPromise = state.logout();
      await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
      // An independent read elsewhere (overview search, push device, item
      // transfer, #179) got a 401 for the still-current session.
      const rejected = state.rejectSession(generation);
      expect(rejected).toBe(true);
      // The dialog must not be left open indefinitely for an answer that
      // can no longer matter.
      expect(confirmDialog.request()).toBeNull();
      await logoutPromise;
      expect(state.account()).toBeNull();
      expect(state.busy()).toBe(false);
      expect(state.message()).toContain('abgelaufen');
    },
  );
});

describe('claimCache()/confirmDiscardForeign (#298 review)', () => {
  it('cancel keeps the foreign queue and ends this session instead (ADR-24 §4)', async () => {
    const logoutApi = vi.fn().mockResolvedValue({ loggedOut: true });
    const state = setup({
      login: vi.fn().mockResolvedValue(auth),
      logout: logoutApi,
    });
    const cache = TestBed.inject(OfflineCache);
    vi.spyOn(cache, 'foreignQueued').mockResolvedValue(2);
    const claim = vi.spyOn(cache, 'claim');
    const confirmDialog = TestBed.inject(ConfirmDialog);
    const loginPromise = state.login({ username: 'abc', password: 'x' });
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    confirmDialog.answer(false);
    await loginPromise;
    expect(claim).not.toHaveBeenCalled();
    expect(logoutApi).toHaveBeenCalledOnce();
    expect(state.account()).toBeNull();
    // #325: declining must never leave a stale claimed cache id around.
    expect(state.cacheAccountId()).toBeNull();
  });

  it('confirm discards the foreign queue and claims the cache for this account', async () => {
    const state = setup({
      login: vi.fn().mockResolvedValue(auth),
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    const cache = TestBed.inject(OfflineCache);
    vi.spyOn(cache, 'foreignQueued').mockResolvedValue(2);
    const claim = vi.spyOn(cache, 'claim').mockResolvedValue(undefined);
    const confirmDialog = TestBed.inject(ConfirmDialog);
    const loginPromise = state.login({ username: 'abc', password: 'x' });
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    confirmDialog.answer(true);
    await loginPromise;
    expect(claim).toHaveBeenCalledOnce();
    expect(state.account()).toEqual(auth);
    // #325: once claimCache resolved true, cacheAccountId must match.
    expect(state.cacheAccountId()).toBe(auth.accountId);
  });

  it('double login click: the second call no-ops while the first still decides', async () => {
    const login = vi.fn().mockResolvedValue(auth);
    const state = setup({
      login,
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    const cache = TestBed.inject(OfflineCache);
    vi.spyOn(cache, 'foreignQueued').mockResolvedValue(2);
    const confirmDialog = TestBed.inject(ConfirmDialog);
    const first = state.login({ username: 'abc', password: 'x' });
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    const second = state.login({ username: 'abc', password: 'x' });
    await second;
    expect(login).toHaveBeenCalledOnce();
    confirmDialog.answer(true);
    await first;
  });

  it('a concurrent register cannot run while the login dialog is open', async () => {
    const register = vi.fn();
    const state = setup({
      login: vi.fn().mockResolvedValue(auth),
      register,
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    const cache = TestBed.inject(OfflineCache);
    vi.spyOn(cache, 'foreignQueued').mockResolvedValue(2);
    const confirmDialog = TestBed.inject(ConfirmDialog);
    const loginPromise = state.login({ username: 'abc', password: 'x' });
    await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
    await state.register({ username: 'other', password: 'y' });
    expect(register).not.toHaveBeenCalled();
    confirmDialog.answer(true);
    await loginPromise;
  });

  it(
    '#298 review P1: an unrelated 401 for this very session while the login ' +
      'dialog is open must not make claimCache act on a stale answer',
    async () => {
      const state = setup({
        login: vi.fn().mockResolvedValue(auth),
        streams: vi.fn().mockResolvedValue({ streams: [] }),
      });
      const cache = TestBed.inject(OfflineCache);
      vi.spyOn(cache, 'foreignQueued').mockResolvedValue(2);
      const claim = vi.spyOn(cache, 'claim');
      const confirmDialog = TestBed.inject(ConfirmDialog);
      const loginPromise = state.login({ username: 'abc', password: 'x' });
      await vi.waitFor(() => expect(confirmDialog.request()).not.toBeNull());
      const generation = state.sessionGeneration();
      const rejected = state.rejectSession(generation);
      expect(rejected).toBe(true);
      expect(confirmDialog.request()).toBeNull();
      await loginPromise;
      // Neither branch of claimCache ran against the now-stale session:
      // no claim, and no nested logout either (there is nothing to log
      // out of – the 401 already cleared it).
      expect(claim).not.toHaveBeenCalled();
      expect(state.account()).toBeNull();
      expect(state.busy()).toBe(false);
      // #325: a stale/rejected session must never leave a claimed id.
      expect(state.cacheAccountId()).toBeNull();
    },
  );
});

describe('SessionState.cacheAccountId (#325 Nachtrag)', () => {
  it(
    'is null right after account() is set by login() and only becomes the ' +
      "account's id once claimCache's own cache.claim() has resolved",
    async () => {
      const state = setup({
        login: vi.fn().mockResolvedValue(auth),
        streams: vi.fn().mockResolvedValue({ streams: [] }),
      });
      const cache = TestBed.inject(OfflineCache);
      vi.spyOn(cache, 'foreignQueued').mockResolvedValue(0);
      let resolveClaim!: () => void;
      const claimGate = new Promise<void>((resolve) => {
        resolveClaim = resolve;
      });
      vi.spyOn(cache, 'claim').mockImplementation(() => claimGate);
      const loginPromise = state.login({ username: 'abc', password: 'x' });
      await vi.waitFor(() => expect(state.account()).not.toBeNull());
      // The account is visible already, but the cache is not claimed yet –
      // a BackgroundSync write right now must not happen (lost-write bug).
      expect(state.cacheAccountId()).toBeNull();
      resolveClaim();
      await loginPromise;
      expect(state.cacheAccountId()).toBe(auth.accountId);
    },
  );

  it('is null after logout', async () => {
    const state = setup({
      login: vi.fn().mockResolvedValue(auth),
      logout: vi.fn().mockResolvedValue({ loggedOut: true }),
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    const cache = TestBed.inject(OfflineCache);
    vi.spyOn(cache, 'foreignQueued').mockResolvedValue(0);
    vi.spyOn(cache, 'claim').mockResolvedValue(undefined);
    await state.login({ username: 'abc', password: 'x' });
    expect(state.cacheAccountId()).toBe(auth.accountId);
    await state.logout();
    expect(state.cacheAccountId()).toBeNull();
    expect(state.account()).toBeNull();
  });

  it('is set to the cached owner id on the offline showCachedAccount() path', async () => {
    const state = setup({});
    const cache = TestBed.inject(OfflineCache);
    vi.spyOn(cache, 'owner').mockResolvedValue(auth);
    vi.spyOn(cache, 'captureTicket').mockResolvedValue(null);
    vi.spyOn(cache, 'ticketValid').mockResolvedValue(true);
    vi.spyOn(cache, 'readStreams').mockResolvedValue({
      streams: [],
      savedAt: new Date().toISOString(),
    });
    vi.stubGlobal('navigator', {
      onLine: false,
      locks: {
        request: (_name: string, callback: () => Promise<unknown>) =>
          callback(),
      },
    });
    await state.restore();
    expect(state.account()).toEqual(auth);
    expect(state.cacheAccountId()).toBe(auth.accountId);
  });
});
