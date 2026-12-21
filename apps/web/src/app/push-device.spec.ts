import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed } from '@angular/core/testing';
import { SwPush } from '@angular/service-worker';
import type { AuthResponse } from '@dream-stream/contracts';
import { BehaviorSubject, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { I18n } from './i18n/i18n';
import { NotificationJump } from './notification-jump';
import { OfflineCache } from './offline-cache';
import { PushDevice, entryTargetFromUrl, entryTargetOf } from './push-device';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';

/** #262 (ADR-33 §5, §7): this device's subscription and reminder taps. */

const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
// A real 65-byte point encoding (re-encodes to itself).
const KEY = 'BAQE'.repeat(21) + 'BAQ';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-token';

function subscriptionFor(endpoint = ENDPOINT, key: string | null = KEY) {
  const raw = key
    ? Uint8Array.from(
        atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='),
        (c) => c.charCodeAt(0),
      ).buffer
    : null;
  return {
    endpoint,
    options: { applicationServerKey: raw },
    toJSON: () => ({
      endpoint,
      keys: { p256dh: 'P'.repeat(87), auth: 'A'.repeat(22) },
    }),
  } as unknown as PushSubscription;
}

class FakeSwPush {
  isEnabled = true;
  readonly subscription = new BehaviorSubject<PushSubscription | null>(null);
  readonly notificationClicks = new Subject<{
    action: string;
    notification: NotificationOptions & { title: string };
  }>();
  requestSubscription = vi.fn(() => {
    const sub = subscriptionFor(`${ENDPOINT}-${this.requests++}`);
    this.subscription.next(sub);
    return Promise.resolve(sub);
  });
  requests = 0;
  unsubscribe = vi.fn(() => {
    this.subscription.next(null);
    return Promise.resolve();
  });
}

let sw: FakeSwPush;
let api: Record<string, ReturnType<typeof vi.fn>>;
let permission: NotificationPermission;

function setup(): { push: PushDevice; state: SessionState } {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: SwPush, useValue: sw },
      { provide: ReadApi, useValue: api },
      {
        provide: OfflineCache,
        useValue: {
          ...new TransferCacheDouble(),
          outboxList: vi.fn(() => Promise.resolve([])),
          noticeList: vi.fn(() => Promise.resolve([])),
        },
      },
    ],
  });
  const state = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('de');
  const push = TestBed.inject(PushDevice);
  return { push, state };
}
const flush = async () => {
  for (let i = 0; i < 6; i++) {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

beforeEach(() => {
  sw = new FakeSwPush();
  permission = 'default';
  vi.stubGlobal('Notification', {
    get permission() {
      return permission;
    },
  });
  vi.stubGlobal('PushManager', class {});
  api = {
    pushConfig: vi.fn(() =>
      Promise.resolve({ available: true, publicKey: KEY }),
    ),
    pushSubscriptions: vi.fn(() => Promise.resolve({ endpoints: [ENDPOINT] })),
    registerPushDevice: vi.fn(() => Promise.resolve({ registered: true })),
    removePushDevice: vi.fn(() => Promise.resolve()),
    testPushDevice: vi.fn(() => Promise.resolve({ outcome: 'accepted' })),
  };
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

describe('PushDevice', () => {
  it('never asks for permission on start; „Aktivieren“ subscribes and registers', async () => {
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    expect(push.status()).toBe('off');
    expect(sw.requestSubscription).not.toHaveBeenCalled();
    await push.enable();
    expect(sw.requestSubscription).toHaveBeenCalledWith({
      serverPublicKey: KEY,
    });
    expect(api['registerPushDevice']).toHaveBeenCalledWith({
      endpoint: `${ENDPOINT}-0`,
      keys: { p256dh: 'P'.repeat(87), auth: 'A'.repeat(22) },
      zone: expect.any(String) as string,
    });
    expect(push.status()).toBe('on');
  });

  it('renews an existing subscription on start (idempotent PUT)', async () => {
    permission = 'granted';
    sw.subscription.next(subscriptionFor());
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    expect(api['registerPushDevice']).toHaveBeenCalledOnce();
    expect(sw.requestSubscription).not.toHaveBeenCalled();
    expect(push.status()).toBe('on');
  });

  it('#358: an unlisted (dead) endpoint re-subscribes instead of renewing it', async () => {
    permission = 'granted';
    sw.subscription.next(subscriptionFor());
    api['pushSubscriptions']!.mockResolvedValue({ endpoints: [] });
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    expect(api['pushSubscriptions']).toHaveBeenCalledOnce();
    expect(sw.unsubscribe).toHaveBeenCalledOnce();
    expect(sw.requestSubscription).toHaveBeenCalledOnce();
    expect(api['registerPushDevice']).toHaveBeenCalledWith({
      endpoint: `${ENDPOINT}-0`,
      keys: { p256dh: 'P'.repeat(87), auth: 'A'.repeat(22) },
      zone: expect.any(String) as string,
    });
    expect(push.status()).toBe('on');
  });

  it('#358: a 500 on the list falls back to the old renewal (register)', async () => {
    permission = 'granted';
    sw.subscription.next(subscriptionFor());
    api['pushSubscriptions']!.mockRejectedValue(new ApiFailure(500));
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    expect(sw.unsubscribe).not.toHaveBeenCalled();
    expect(sw.requestSubscription).not.toHaveBeenCalled();
    expect(api['registerPushDevice']).toHaveBeenCalledWith({
      endpoint: ENDPOINT,
      keys: { p256dh: 'P'.repeat(87), auth: 'A'.repeat(22) },
      zone: expect.any(String) as string,
    });
    expect(push.status()).toBe('on');
  });

  it('#358: 401 on the list ends the session like every other read', async () => {
    permission = 'granted';
    sw.subscription.next(subscriptionFor());
    api['pushSubscriptions']!.mockRejectedValue(new ApiFailure(401));
    const { state } = setup();
    state.account.set(account);
    await flush();
    expect(state.account()).toBeNull();
  });

  it('#358: never lists without a browser subscription (off, no GET)', async () => {
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    expect(push.status()).toBe('off');
    expect(api['pushSubscriptions']).not.toHaveBeenCalled();
  });

  it('#358: never lists when permission is denied (no GET)', async () => {
    permission = 'denied';
    sw.subscription.next(subscriptionFor());
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    expect(push.status()).toBe('denied');
    expect(api['pushSubscriptions']).not.toHaveBeenCalled();
  });

  it('a changed server key unsubscribes and subscribes again', async () => {
    permission = 'granted';
    sw.subscription.next(subscriptionFor(ENDPOINT, 'BAUF'.repeat(21) + 'BAU'));
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    expect(sw.unsubscribe).toHaveBeenCalledOnce();
    expect(sw.requestSubscription).toHaveBeenCalledOnce();
    expect(push.status()).toBe('on');
    // #358: the VAPID-rotation branch already re-subscribes; no extra GET.
    expect(api['pushSubscriptions']).not.toHaveBeenCalled();
  });

  it('409 conflict: unsubscribe and subscribe once more', async () => {
    api['registerPushDevice']!.mockRejectedValueOnce(
      new ApiFailure(
        409,
        new Response(
          JSON.stringify({
            error: { code: 'PUSH_SUBSCRIPTION_CONFLICT', message: 'x' },
          }),
        ),
      ),
    ).mockResolvedValueOnce({ registered: true });
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    await push.enable();
    expect(sw.unsubscribe).toHaveBeenCalledOnce();
    expect(sw.requestSubscription).toHaveBeenCalledTimes(2);
    expect(push.status()).toBe('on');
  });

  it('a not allowlisted push service is reported and unsubscribed', async () => {
    api['registerPushDevice']!.mockRejectedValue(
      new ApiFailure(
        400,
        new Response(
          JSON.stringify({
            error: { code: 'PUSH_ENDPOINT_NOT_ALLOWED', message: 'x' },
          }),
        ),
      ),
    );
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    await push.enable();
    expect(push.status()).toBe('off');
    expect(push.message()).toContain('nicht freigegebenen Push-Dienst');
    expect(sw.unsubscribe).toHaveBeenCalled();
  });

  it('states: denied, unavailable, unsupported, hidden in a development build', async () => {
    permission = 'denied';
    let { push, state } = setup();
    state.account.set(account);
    await flush();
    expect(push.status()).toBe('denied');
    permission = 'default';
    api['pushConfig']!.mockResolvedValue({ available: false });
    ({ push, state } = setup());
    state.account.set(account);
    await flush();
    expect(push.status()).toBe('unavailable');
    vi.stubGlobal('PushManager', undefined);
    Reflect.deleteProperty(window, 'PushManager');
    ({ push, state } = setup());
    state.account.set(account);
    await flush();
    expect(push.status()).toBe('unsupported');
    sw.isEnabled = false;
    ({ push, state } = setup());
    state.account.set(account);
    await flush();
    expect(push.status()).toBe('hidden');
  });

  it('„Aus“ removes on the server (endpoint in the body) and unsubscribes; logout too', async () => {
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    await push.enable();
    await push.disable();
    expect(api['removePushDevice']).toHaveBeenCalledWith(`${ENDPOINT}-0`);
    expect(sw.unsubscribe).toHaveBeenCalledOnce();
    expect(push.status()).toBe('off');
    await push.enable();
    await push.beforeLogout();
    expect(api['removePushDevice']).toHaveBeenLastCalledWith(`${ENDPOINT}-1`);
    expect(sw.unsubscribe).toHaveBeenCalledTimes(2);
  });

  it('logout is bounded when the worker never reports a subscription', async () => {
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    // A production build can have no controlling worker (blocked or not ready).
    Object.defineProperty(sw, 'subscription', { value: new Subject() });
    vi.useFakeTimers();
    try {
      let completed = false;
      void push.beforeLogout().then(() => (completed = true));
      await vi.advanceTimersByTimeAsync(1000);
      expect(completed).toBe(true);
      expect(sw.unsubscribe).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('logout is bounded when browser unsubscribe never settles', async () => {
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    await push.enable();
    sw.unsubscribe.mockReturnValue(new Promise(() => undefined));
    vi.useFakeTimers();
    try {
      let completed = false;
      void push.beforeLogout().then(() => (completed = true));
      await vi.advanceTimersByTimeAsync(1000);
      expect(api['removePushDevice']).toHaveBeenCalledWith(`${ENDPOINT}-0`);
      expect(completed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a late answer after an account switch', async () => {
    let answer: (value: unknown) => void = () => undefined;
    api['pushConfig']!.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)),
    ).mockReturnValueOnce(new Promise(() => undefined));
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    state.account.set({ ...account, accountId: 'b' });
    await flush();
    answer({ available: true, publicKey: KEY });
    await flush();
    // The second account's own read is still pending: nothing applied.
    expect(push.status()).toBe('hidden');
  });

  it('401 on the config ends the session like every other read', async () => {
    api['pushConfig']!.mockRejectedValue(new ApiFailure(401));
    const { state } = setup();
    state.account.set(account);
    await flush();
    expect(state.account()).toBeNull();
  });

  it('test notification reports the outcome', async () => {
    const { push, state } = setup();
    state.account.set(account);
    await flush();
    await push.enable();
    await push.test();
    expect(api['testPushDevice']).toHaveBeenCalledWith(`${ENDPOINT}-0`);
    expect(push.message()).toBe('Testbenachrichtigung gesendet.');
  });
});

describe('reminder taps (ADR-33 §7)', () => {
  it('accepts only IDs and same-origin relative deep links', () => {
    const origin = 'https://lists.example';
    expect(entryTargetOf({ streamId: 's1', entryId: 'e_1-x' })).toEqual({
      streamId: 's1',
      entryId: 'e_1-x',
    });
    for (const bad of [
      null,
      'x',
      { streamId: 's1' },
      { streamId: '../s', entryId: 'e' },
      { streamId: 's', entryId: 'e?x=1' },
      { streamId: 's', entryId: 'x'.repeat(129) },
    ])
      expect(entryTargetOf(bad)).toBeNull();
    expect(
      entryTargetFromUrl('/?open-stream=s1&open-entry=e1', origin),
    ).toEqual({ streamId: 's1', entryId: 'e1' });
    for (const bad of [
      'https://evil.example/?open-stream=s1&open-entry=e1',
      '//evil.example/?open-stream=s1&open-entry=e1',
      '/other?open-stream=s1&open-entry=e1',
      '/?open-stream=s1',
      '/?open-stream=s%2F1&open-entry=e1',
      'javascript:alert(1)',
    ])
      expect(entryTargetFromUrl(bad, origin), bad).toBeNull();
  });

  function jumpSetup() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SwPush, useValue: sw },
        { provide: ReadApi, useValue: api },
        {
          provide: OfflineCache,
          useValue: {
            ...new TransferCacheDouble(),
            outboxList: vi.fn(() => Promise.resolve([])),
            noticeList: vi.fn(() => Promise.resolve([])),
          },
        },
      ],
    });
    const nav = TestBed.inject(StreamNav);
    const openEntry = vi.spyOn(nav, 'openEntry').mockResolvedValue(true);
    const state = TestBed.inject(SessionState);
    state.account.set(account);
    state.streams.set([
      {
        streamId: 's1',
        name: 'Familie',
        createdAt: '2030-01-01T00:00:00Z',
        lastActivityAt: '2030-01-01T00:00:00.000Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    ]);
    const jump = TestBed.inject(NotificationJump);
    return { jump, openEntry };
  }
  const click = (data: unknown) =>
    sw.notificationClicks.next({
      action: '',
      notification: { title: 'x', data },
    });

  it('only the visible, focused window jumps; a hidden one stays', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const { openEntry } = jumpSetup();
    click({ streamId: 's1', entryId: 'e1' });
    await flush();
    expect(openEntry).not.toHaveBeenCalled();
    // Focus arrives within the grace time: this window acts.
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(openEntry).toHaveBeenCalledWith('s1', 'e1');
    // The same jump again is one jump (idempotent).
    focus.mockReturnValue(true);
    click({ streamId: 's1', entryId: 'e1' });
    await flush();
    expect(openEntry).toHaveBeenCalledOnce();
    focus.mockRestore();
  });

  it('a window that gets no focus within a second never jumps', () => {
    vi.useFakeTimers();
    try {
      const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
      const { openEntry } = jumpSetup();
      click({ streamId: 's1', entryId: 'e2' });
      vi.advanceTimersByTime(1001);
      window.dispatchEvent(new Event('focus'));
      TestBed.tick();
      expect(openEntry).not.toHaveBeenCalled();
      focus.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores clicks with foreign or malformed data', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { openEntry } = jumpSetup();
    click({ streamId: 's1', entryId: '../../x' });
    click({ onActionClick: { default: { url: 'https://evil.example' } } });
    await flush();
    expect(openEntry).not.toHaveBeenCalled();
    focus.mockRestore();
  });

  it('drops a waiting target on logout and never jumps inside another account', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const { openEntry } = jumpSetup();
    const state = TestBed.inject(SessionState);
    const streams = state.streams();
    // The streams are not there yet: the target waits.
    state.streams.set([]);
    click({ streamId: 's1', entryId: 'e1' });
    await flush();
    expect(openEntry).not.toHaveBeenCalled();
    // Logout, then another account signs in with a stream of that ID.
    state.account.set(null);
    await flush();
    state.account.set({ ...account, accountId: 'b' });
    state.streams.set(streams);
    await flush();
    expect(openEntry).not.toHaveBeenCalled();
    // Also without the signed-out moment in between (direct switch).
    state.account.set(account);
    state.streams.set([]);
    click({ streamId: 's1', entryId: 'e2' });
    await flush();
    state.account.set({ ...account, accountId: 'b' });
    state.streams.set(streams);
    await flush();
    expect(openEntry).not.toHaveBeenCalled();
    focus.mockRestore();
  });

  it('the start link opens the entry once and is removed from the address bar', async () => {
    window.history.replaceState(null, '', '/?open-stream=s1&open-entry=e9');
    const { openEntry } = jumpSetup();
    await flush();
    expect(window.location.search).toBe('');
    expect(openEntry).toHaveBeenCalledWith('s1', 'e9');
  });
});

describe('logout from the app shell (ADR-33 §5)', () => {
  /** The shell without its template; every unmocked read stays pending. */
  async function shell() {
    const idle = () => new Promise<never>(() => undefined);
    const readApi = new Proxy(api, {
      get: (target, key: string) => target[key] ?? vi.fn(idle),
    });
    api['logout'] = vi.fn(() => Promise.resolve({ loggedOut: true }));
    const cache = new Proxy(
      {
        queuedCount: vi.fn(() => Promise.resolve(0)),
        outboxList: vi.fn(() => Promise.resolve([])),
        noticeList: vi.fn(() => Promise.resolve([])),
      } as Record<string, ReturnType<typeof vi.fn>>,
      {
        get: (target, key: string) =>
          target[key] ?? vi.fn(() => Promise.resolve(undefined)),
      },
    );
    // Cross-tab auth lock of the real SessionState (ADR-24 §4).
    vi.stubGlobal('navigator', {
      locks: {
        request: (_name: string, callback: () => Promise<unknown>) =>
          callback(),
      },
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SwPush, useValue: sw },
        { provide: ReadApi, useValue: readApi },
        { provide: OfflineCache, useValue: cache },
      ],
    });
    TestBed.overrideComponent(App, { set: { template: '', imports: [] } });
    await TestBed.compileComponents();
    const app = TestBed.createComponent(App).componentInstance as unknown as {
      logout(): Promise<void>;
    };
    return {
      app,
      state: TestBed.inject(SessionState),
      push: TestBed.inject(PushDevice),
    };
  }

  it('a refused logout leaves this device subscribed', async () => {
    const { app, state, push } = await shell();
    state.account.set(account);
    await flush();
    await push.enable();
    expect(push.status()).toBe('on');
    state.saving.set(true);
    await app.logout();
    await flush();
    expect(api['logout']).not.toHaveBeenCalled();
    expect(api['removePushDevice']).not.toHaveBeenCalled();
    expect(sw.unsubscribe).not.toHaveBeenCalled();
    expect(push.status()).toBe('on');
  });

  it('a save starting during the device cleanup cannot strand an unsubscribed session', async () => {
    const { app, state, push } = await shell();
    state.account.set(account);
    await flush();
    await push.enable();
    // A save starts while the device cleanup runs.
    api['removePushDevice'] = vi.fn(() => {
      state.saving.set(true);
      return Promise.resolve();
    });
    await app.logout();
    await flush();
    // Unsubscribed only together with the logout itself.
    expect(sw.unsubscribe).toHaveBeenCalledOnce();
    expect(api['logout']).toHaveBeenCalledOnce();
  });
});
