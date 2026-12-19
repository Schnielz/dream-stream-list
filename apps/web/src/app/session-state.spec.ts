import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFailure, ReadApi } from './read-api';
import { blockLocalStorage } from './blocked-storage.testing';
import { I18n } from './i18n/i18n';
import { SessionState } from './session-state';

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
describe('session lifecycle', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => Promise<unknown>) =>
          callback(),
      },
    });
  });

  it.each(['register', 'login', 'logout'] as const)(
    'does not show a late warning after a fast %s succeeds',
    async (operation) => {
      vi.useFakeTimers();
      const state = setup({
        [operation]: vi
          .fn()
          .mockResolvedValue(
            operation === 'login' ? auth : { loggedOut: true },
          ),
        streams: vi.fn().mockResolvedValue({ streams: [] }),
      });
      if (operation === 'logout') await state.logout();
      else await state[operation]({ username: 'abc', password: 'x' });
      const settledMessage = state.message();
      expect(state.busy()).toBe(false);
      await vi.advanceTimersByTimeAsync(20000);
      expect(state.message()).toBe(settledMessage);
      expect(state.message()).not.toContain('dauert länger');
    },
  );

  it.each(['register', 'login', 'logout'] as const)(
    'replaces a %s warning on rejection and never revives it',
    async (operation) => {
      vi.useFakeTimers();
      let reject!: (error: Error) => void;
      const pending = new Promise<never>((_, r) => {
        reject = r;
      });
      const state = setup({ [operation]: vi.fn().mockReturnValue(pending) });
      const request =
        operation === 'logout'
          ? state.logout()
          : state[operation]({ username: 'abc', password: 'x' });
      await vi.advanceTimersByTimeAsync(10000);
      expect(state.message()).toContain('dauert länger');
      expect(state.busy()).toBe(true);
      reject(new Error('offline'));
      await request;
      const failure = state.message();
      expect(failure).toContain(
        operation === 'register' ? 'fehlgeschlagen' : 'nicht bestätigt',
      );
      expect(state.locked()).toBe(operation !== 'register');
      expect(state.busy()).toBe(false);
      await vi.advanceTimersByTimeAsync(20000);
      expect(state.message()).toBe(failure);
    },
  );

  it.each(['register', 'login', 'logout'] as const)(
    'does not show a late warning after a fast %s rejection',
    async (operation) => {
      vi.useFakeTimers();
      const state = setup({
        [operation]: vi.fn().mockRejectedValue(new Error('offline')),
      });
      if (operation === 'logout') await state.logout();
      else await state[operation]({ username: 'abc', password: 'x' });
      const failure = state.message();
      expect(failure).toContain(
        operation === 'register' ? 'fehlgeschlagen' : 'nicht bestätigt',
      );
      expect(state.locked()).toBe(operation !== 'register');
      await vi.advanceTimersByTimeAsync(20000);
      expect(state.message()).toBe(failure);
    },
  );

  it('cancels a pending warning when the service is destroyed', async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const state = setup({ register: vi.fn().mockReturnValue(pending) });
    const request = state.register({ username: 'abc', password: 'x' });
    TestBed.resetTestingModule();
    const message = state.message();
    await vi.advanceTimersByTimeAsync(20000);
    expect(state.message()).toBe(message);
    finish();
    await request;
  });

  it('does not let an obsolete registration clear or replace a newer warning', async () => {
    vi.useFakeTimers();
    let finishOld!: () => void;
    let finishNew!: () => void;
    const old = new Promise<void>((resolve) => {
      finishOld = resolve;
    });
    const newer = new Promise<void>((resolve) => {
      finishNew = resolve;
    });
    const state = setup({
      register: vi.fn().mockReturnValueOnce(old).mockReturnValueOnce(newer),
    });
    const first = state.register({ username: 'old', password: 'x' });
    await vi.advanceTimersByTimeAsync(5000);
    localStorage.setItem('dream-stream-session-change', 'other');
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'dream-stream-session-change',
        newValue: 'other',
      }),
    );
    const second = state.register({ username: 'new', password: 'x' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(state.message()).not.toContain('dauert länger');
    await vi.advanceTimersByTimeAsync(5000);
    const warning = state.message();
    expect(warning).toContain('Registrierung dauert');
    finishOld();
    await first;
    expect(state.message()).toBe(warning);
    expect(state.busy()).toBe(true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(state.message()).toBe(warning);
    finishNew();
    await second;
    expect(state.message()).toContain('erfolgreich');
  });

  it('warns about a pending registration without releasing busy state', async () => {
    vi.useFakeTimers();
    let resolve!: () => void;
    const pending = new Promise<void>((r) => {
      resolve = r;
    });
    const state = setup({ register: vi.fn().mockReturnValue(pending) });
    const registration = state.register({ username: 'abc', password: 'x' });
    await vi.advanceTimersByTimeAsync(10000);
    expect(state.message()).toContain('Ausgang');
    expect(state.message()).toContain('bereits');
    expect(state.busy()).toBe(true);
    resolve();
    await registration;
    expect(state.message()).toContain('erfolgreich');
    expect(state.busy()).toBe(false);
    vi.useRealTimers();
  });
  it.each(['login', 'logout'] as const)(
    'warns while %s waits for the cross-tab lock without starting the request',
    async (operation) => {
      vi.useFakeTimers();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.stubGlobal('navigator', {
        locks: {
          request: async (_name: string, callback: () => Promise<unknown>) => {
            await gate;
            return callback();
          },
        },
      });
      const api = vi
        .fn()
        .mockResolvedValue(operation === 'login' ? auth : { loggedOut: true });
      const state = setup({
        [operation]: api,
        streams: vi.fn().mockResolvedValue({ streams: [] }),
      });
      const request =
        operation === 'login'
          ? state.login({ username: 'abc', password: 'x' })
          : state.logout();
      await vi.advanceTimersByTimeAsync(10000);
      expect(state.message()).toContain(
        operation === 'login' ? 'Anmeldung dauert' : 'Abmeldung dauert',
      );
      expect(state.busy()).toBe(true);
      expect(api).not.toHaveBeenCalled();
      release();
      await request;
      expect(api).toHaveBeenCalledOnce();
      expect(state.message()).not.toContain('dauert länger');
      vi.useRealTimers();
    },
  );
  it('ignores an invalidated registration completion while a newer registration is pending', async () => {
    vi.useFakeTimers();
    let finishOld!: () => void;
    let finishNew!: () => void;
    const old = new Promise<void>((resolve) => {
      finishOld = resolve;
    });
    const newer = new Promise<void>((resolve) => {
      finishNew = resolve;
    });
    const state = setup({
      register: vi.fn().mockReturnValueOnce(old).mockReturnValueOnce(newer),
    });
    const first = state.register({ username: 'old', password: 'x' });
    localStorage.setItem('dream-stream-session-change', 'other');
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'dream-stream-session-change',
        newValue: 'other',
      }),
    );
    const second = state.register({ username: 'new', password: 'x' });
    finishOld();
    await first;
    expect(state.busy()).toBe(true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(state.message()).toContain('Registrierung dauert');
    finishNew();
    await second;
    expect(state.message()).toContain('erfolgreich');
    vi.useRealTimers();
  });
  it.each(['login', 'logout'] as const)(
    'keeps the %s lock until the request settles',
    async (operation) => {
      vi.useFakeTimers();
      let finish!: (value: typeof auth | { loggedOut: true }) => void;
      const pending = new Promise<typeof auth | { loggedOut: true }>(
        (resolve) => {
          finish = resolve;
        },
      );
      let held = false;
      vi.stubGlobal('navigator', {
        locks: {
          request: async (_name: string, callback: () => Promise<unknown>) => {
            held = true;
            try {
              return await callback();
            } finally {
              held = false;
            }
          },
        },
      });
      const state = setup({
        [operation]: vi.fn().mockReturnValue(pending),
        streams: vi.fn().mockResolvedValue({ streams: [] }),
      });
      const request =
        operation === 'login'
          ? state.login({ username: 'abc', password: 'x' })
          : state.logout();
      await vi.advanceTimersByTimeAsync(10000);
      expect(held).toBe(true);
      expect(state.busy()).toBe(true);
      finish(operation === 'login' ? auth : { loggedOut: true });
      await request;
      expect(held).toBe(false);
      expect(state.message()).not.toContain('dauert länger');
      vi.useRealTimers();
    },
  );
  it('restores a valid session and ignores a response after logout', async () => {
    let resolve!: (value: typeof auth) => void;
    const identity = new Promise<typeof auth>((r) => {
      resolve = r;
    });
    const state = setup({
      session: vi.fn().mockReturnValue(identity),
      logout: vi.fn().mockResolvedValue({ loggedOut: true }),
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    const restoring = state.restore();
    await state.logout();
    resolve(auth);
    await restoring;
    expect(state.account()).toBeNull();
  });
  it('releases an invalidated pending restore without letting its reply clobber a newer restore', async () => {
    const pending = () => {
      let resolve!: (value: {
        precondition: string;
        revision: string;
        orderRevision: string;
        order: string[];
        entries: [];
      }) => void;
      const promise = new Promise<{
        precondition: string;
        revision: string;
        orderRevision: string;
        order: string[];
        entries: [];
      }>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
    const oldPage = pending();
    const newPage = pending();
    const newerAuth = { ...auth, accountId: 'new' };
    const login = vi.fn().mockResolvedValue(newerAuth);
    const entries = vi
      .fn()
      .mockReturnValueOnce(oldPage.promise)
      .mockReturnValueOnce(newPage.promise);
    const state = setup({
      session: vi
        .fn()
        .mockResolvedValueOnce(auth)
        .mockResolvedValueOnce(newerAuth),
      streams: vi
        .fn()
        .mockResolvedValueOnce({
          streams: [
            { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
          ],
        })
        .mockResolvedValueOnce({ streams: [] })
        .mockResolvedValueOnce({
          streams: [
            { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
          ],
        }),
      entries,
      login,
      logout: vi.fn().mockResolvedValue({ loggedOut: true }),
    });
    const oldRestore = state.restore();
    await vi.waitFor(() => expect(entries).toHaveBeenCalledTimes(1));
    await state.logout();
    expect(state.restoring()).toBe(false);
    expect(state.locked()).toBe(false);
    expect(state.account()).toBeNull();
    // Login must be accepted even though the old entries request is still pending.
    const loginPromise = state.login({ username: 'new', password: 'x' });
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    await loginPromise;
    expect(state.account()).toEqual(newerAuth);
    await state.logout();
    const newRestore = state.restore();
    await vi.waitFor(() => expect(entries).toHaveBeenCalledTimes(2));
    oldPage.resolve({
      precondition: 'old',
      revision: '0',
      orderRevision: '0',
      order: [],
      entries: [],
    });
    await oldRestore;
    expect(state.restoring()).toBe(true);
    expect(state.account()).toEqual(newerAuth);
    expect(state.ready()).toBe(false);
    newPage.resolve({
      precondition: 'new',
      revision: '0',
      orderRevision: '0',
      order: [],
      entries: [],
    });
    await newRestore;
    expect(state.restoring()).toBe(false);
    expect(state.account()).toEqual(newerAuth);
    expect(state.ready()).toBe(true);
  });
  it('does not restore through an existing ambiguous authentication lock', async () => {
    localStorage.setItem('dream-stream-session-uncertain', '1');
    const session = vi.fn().mockResolvedValue(auth);
    const state = setup({ session });
    await state.restore();
    expect(session).not.toHaveBeenCalled();
    expect(state.locked()).toBe(true);
  });
  it('fails closed on an expired identity or failed identity request', async () => {
    for (const session of [
      vi.fn().mockResolvedValue({
        ...auth,
        sessionExpiresAt: '2000-01-01T00:00:00Z',
      }),
      vi.fn().mockRejectedValue(new Error('timeout')),
    ]) {
      localStorage.clear();
      const state = setup({ session });
      await state.restore();
      expect(state.account()).toBeNull();
      expect(state.locked()).toBe(true);
    }
  });
  it('allows retry after wrong credentials', async () => {
    const state = setup({
      login: vi.fn().mockRejectedValue(new ApiFailure(401)),
    });
    await state.login({ username: 'abc', password: 'wrong' });
    expect(state.busy()).toBe(false);
    expect(state.message()).toContain('fehlgeschlagen');
  });
  it.each([400, 429])(
    'allows login retry after HTTP %i without cookies and after reload',
    async (status) => {
      expect(document.cookie).toBe('');
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('{}', { status }));
      TestBed.resetTestingModule();
      const state = TestBed.inject(SessionState);
      await state.login({ username: 'abc', password: 'wrong' });
      expect(document.cookie).toBe('');
      expect(state.locked()).toBe(false);
      expect(localStorage.getItem('dream-stream-session-uncertain')).toBeNull();
      expect(setup({}).locked()).toBe(false);
      fetchMock.mockRestore();
    },
  );
  it('does not claim confirmed logout when the server is unreachable', async () => {
    const state = setup({
      logout: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await state.logout();
    expect(state.message()).toContain('nicht bestätigt');
    expect(state.locked()).toBe(true);
  });
  it('keeps an unconfirmed logout locked after the app is recreated', async () => {
    const state = setup({
      logout: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await state.logout();
    const reloaded = setup({});
    expect(reloaded.locked()).toBe(true);
  });
  it('only unlocks after confirmed logout, including after a reload', async () => {
    const state = setup({
      logout: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await state.logout();
    const login = vi.fn();
    const reloaded = setup({
      login,
      logout: vi.fn().mockResolvedValue({ loggedOut: true }),
    });
    await reloaded.login({ username: 'other', password: 'x' });
    expect(login).not.toHaveBeenCalled();
    await reloaded.logout();
    expect(reloaded.locked()).toBe(false);
    expect(setup({}).locked()).toBe(false);
  });
  it('retains an ambiguous login lock on reload and tab notification', async () => {
    const state = setup({
      login: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await state.login({ username: 'abc', password: 'x' });
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'dream-stream-session-change',
        newValue: 'other',
      }),
    );
    expect(state.locked()).toBe(true);
    expect(setup({}).locked()).toBe(true);
  });
  it('keeps HTTP 500 login failures locked after reload', async () => {
    const state = setup({
      login: vi.fn().mockRejectedValue(new ApiFailure(500)),
    });
    await state.login({ username: 'abc', password: 'x' });
    expect(state.locked()).toBe(true);
    expect(setup({}).locked()).toBe(true);
  });
  it('does not clear a newer tab lock on a rejected login', async () => {
    let reject!: (error: Error) => void;
    const pending = new Promise<never>((_, r) => {
      reject = r;
    });
    const state = setup({ login: vi.fn().mockReturnValue(pending) });
    const login = state.login({ username: 'abc', password: 'x' });
    localStorage.setItem('dream-stream-session-change', 'newer-tab');
    localStorage.setItem('dream-stream-session-uncertain', '1');
    reject(new ApiFailure(400));
    await login;
    expect(state.locked()).toBe(true);
    expect(setup({}).locked()).toBe(true);
  });
  it('serializes cookie-changing requests across tabs', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let tail = Promise.resolve();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => Promise<void>) => {
          const next = tail.then(callback);
          tail = next.catch(() => {});
          return next;
        },
      },
    });
    const first = setup({
      login: vi.fn().mockImplementation(async () => {
        await pending;
        return auth;
      }),
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    const login = first.login({ username: 'a', password: 'x' });
    await vi.waitFor(() => expect(first.busy()).toBe(true));
    const logoutApi = vi.fn().mockResolvedValue({ loggedOut: true });
    const second = setup({ logout: logoutApi });
    const logout = second.logout();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(logoutApi).not.toHaveBeenCalled();
    release();
    await Promise.all([login, logout]);
    expect(logoutApi).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
  it('does not send an obsolete queued login after a newer tab operation', async () => {
    let release!: () => void;
    let tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => Promise<void>) => {
          const next = tail.then(callback);
          tail = next.catch(() => {});
          return next;
        },
      },
    });
    const loginApi = vi.fn().mockResolvedValue(auth);
    const first = setup({
      login: loginApi,
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    const second = setup({
      logout: vi.fn().mockResolvedValue({ loggedOut: true }),
    });
    const login = first.login({ username: 'old', password: 'x' });
    const logout = second.logout();
    release();
    await Promise.all([login, logout]);
    expect(loginApi).not.toHaveBeenCalled();
  });
  it('fails closed without cross-tab locks and stores no credentials', async () => {
    vi.stubGlobal('navigator', {});
    const login = vi.fn();
    const state = setup({ login });
    await state.login({
      username: 'alice-private',
      password: 'password-private',
    });
    expect(login).not.toHaveBeenCalled();
    expect(state.locked()).toBe(true);
    expect(setup({}).locked()).toBe(true);
    expect(JSON.stringify(localStorage)).not.toContain('private');
  });
  it('locks and clears an account when another tab changes the session', async () => {
    const state = setup({
      login: vi.fn().mockResolvedValue(auth),
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    await state.login({ username: 'abc', password: 'x' });
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'dream-stream-session-change',
        newValue: 'other',
      }),
    );
    expect(state.account()).toBeNull();
    expect(state.message()).toContain('anderen Tab');
  });
  it('ignores a late entry response after confirmed logout', async () => {
    let resolve!: (value: {
      precondition: string;
      revision: string;
      orderRevision: string;
      order: string[];
      entries: import('@dream-stream/contracts').Entry[];
    }) => void;
    const page = new Promise<{
      precondition: string;
      revision: string;
      orderRevision: string;
      order: string[];
      entries: import('@dream-stream/contracts').Entry[];
    }>((r) => {
      resolve = r;
    });
    const state = setup({
      login: vi.fn().mockResolvedValue(auth),
      streams: vi.fn().mockResolvedValue({
        streams: [
          { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
        ],
      }),
      entries: vi.fn().mockReturnValue(page),
      logout: vi.fn().mockResolvedValue({ loggedOut: true }),
    });
    const login = state.login({ username: 'abc', password: 'x' });
    await vi.waitFor(() => expect(state.selected()).toBe('s'));
    await state.logout();
    resolve({
      precondition: 'p1',
      revision: '0',
      orderRevision: '0',
      order: ['i'],
      entries: [
        {
          entryId: 'i',
          streamId: 's',
          type: 'item',
          createdAt: '2026-01-01',
          content: { text: 'private', checked: false },
        },
      ],
    });
    await login;
    expect(state.account()).toBeNull();
    expect(state.entries()).toEqual([]);
    expect(state.message()).toBe('');
  });
});

describe('session without usable localStorage (#197)', () => {
  let restore: (() => void) | undefined;
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => Promise<unknown>) =>
          callback(),
      },
    });
    restore = blockLocalStorage();
  });
  afterEach(() => {
    restore?.();
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  it('constructs, logs in and stays signed in', async () => {
    const state = setup({
      login: vi.fn().mockResolvedValue(auth),
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    expect(state.locked()).toBe(false);
    await state.login({ username: 'abc', password: 'x' });
    expect(state.account()).toEqual(auth);
    expect(state.locked()).toBe(false);
    expect(state.message()).not.toContain('anderen Tab');
  });

  it('keeps the in-memory lock after an unconfirmed logout (no silent unlock)', async () => {
    const state = setup({
      logout: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await state.logout();
    expect(state.locked()).toBe(true);
  });

  it('does not mistake its own unwritable change marker for another tab', async () => {
    const state = setup({
      login: vi.fn().mockResolvedValue(auth),
      streams: vi.fn().mockResolvedValue({ streams: [] }),
    });
    await state.login({ username: 'abc', password: 'x' });
    await state.login({ username: 'abc', password: 'x' });
    expect(state.account()).toEqual(auth);
    expect(state.message()).not.toContain('anderen Tab');
  });

  it('keeps the in-memory lock when another tab changes the marker (storage blocked)', async () => {
    const state = setup({
      logout: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await state.logout();
    expect(state.locked()).toBe(true);
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'dream-stream-session-change',
        newValue: 'other-tab',
      }),
    );
    expect(state.message()).toContain('anderen Tab');
    expect(state.locked()).toBe(true);
  });
});

describe('session with readable but unwritable localStorage (#197)', () => {
  let setItem: { mockRestore: () => void };
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => Promise<unknown>) =>
          callback(),
      },
    });
    setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  it('keeps the in-memory lock when another tab changes the marker', async () => {
    const state = setup({
      logout: vi.fn().mockRejectedValue(new Error('offline')),
    });
    await state.logout();
    expect(state.locked()).toBe(true);
    // The other tab can write; this tab still cannot.
    setItem.mockRestore();
    localStorage.setItem('dream-stream-session-change', 'other-tab');
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'dream-stream-session-change',
        newValue: 'other-tab',
      }),
    );
    expect(state.message()).toContain('anderen Tab');
    expect(state.locked()).toBe(true);
  });
});
