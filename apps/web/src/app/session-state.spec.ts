import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiFailure, ReadApi } from './read-api';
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
  return TestBed.inject(SessionState);
}
describe('session lifecycle', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => Promise<unknown>) =>
          callback(),
      },
    });
  });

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
    expect(state.message()).toContain('bestätigt');
  });
});
