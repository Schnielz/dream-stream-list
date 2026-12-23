import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { SwPush } from '@angular/service-worker';
import {
  isPushConfigResponse,
  isPushListResponse,
  isPushSubscriptionResponse,
  isPushTestResponse,
} from '@dream-stream/contracts';
import { firstValueFrom } from 'rxjs';
import { deviceTimeZone } from './due-display';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';

/**
 * ADR-33 §7 states of „Benachrichtigungen auf diesem Gerät“: hidden without
 * an active service worker (development build), (a) unsupported, (b) the
 * server sends no push, (c) permission denied, (d) off, (e) on.
 */
export type PushStatus =
  'hidden' | 'unsupported' | 'unavailable' | 'denied' | 'off' | 'on';

/** Only these IDs are ever taken from a notification click (ADR-33 §6). */
const ID = /^[A-Za-z0-9_-]{1,128}$/u;
export interface EntryTarget {
  readonly streamId: string;
  readonly entryId: string;
}
export function entryTargetOf(data: unknown): EntryTarget | null {
  if (!data || typeof data !== 'object') return null;
  const { streamId, entryId } = data as Record<string, unknown>;
  return typeof streamId === 'string' &&
    typeof entryId === 'string' &&
    ID.test(streamId) &&
    ID.test(entryId)
    ? { streamId, entryId }
    : null;
}
/**
 * The relative deep link `/?open-stream=…&open-entry=…` of the app's own
 * origin; anything else (absolute, foreign, malformed) is ignored.
 */
export function entryTargetFromUrl(
  href: string,
  origin: string,
): EntryTarget | null {
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.pathname !== '/') return null;
  const streamId = url.searchParams.get('open-stream');
  const entryId = url.searchParams.get('open-entry');
  if (streamId === null || entryId === null) return null;
  return entryTargetOf({ streamId, entryId });
}

function base64Url(buffer: ArrayBuffer | null | undefined): string | null {
  if (!buffer) return null;
  let binary = '';
  for (const byte of new Uint8Array(buffer))
    binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');
}

/**
 * #262 (ADR-33 §5, §7): this device's push subscription. The permission
 * prompt only ever runs inside a click (`enable`); the start only renews an
 * existing subscription (idempotent `PUT`). Answers of an older session or
 * account are dropped; a 401 ends the session like every other read.
 */
@Injectable({ providedIn: 'root' })
export class PushDevice {
  private readonly swPush = inject(SwPush, { optional: true });
  private readonly api = inject(ReadApi);
  private readonly session = inject(SessionState);
  private readonly i18n = inject(I18n);
  readonly status = signal<PushStatus>('hidden');
  readonly busy = signal(false);
  readonly message = noticeSignal(this.i18n);
  private publicKey: string | null = null;
  private endpoint: string | null = null;
  /** Session identity the current state belongs to. */
  private identity = '';

  constructor() {
    effect(() => {
      const account = this.session.account();
      const generation = this.session.sessionGeneration();
      untracked(() => {
        const identity = account
          ? `${account.accountId}:${account.authenticationGeneration}:${generation}`
          : '';
        if (identity === this.identity) return;
        this.identity = identity;
        this.publicKey = null;
        this.endpoint = null;
        this.message.set('');
        this.busy.set(false);
        this.status.set('hidden');
        if (identity && !this.session.offlineUnconfirmed()) void this.refresh();
      });
    });
    inject(DestroyRef).onDestroy(() => (this.identity = ''));
  }

  /** Service worker active in this build (production) and push possible. */
  private worker(): SwPush | null {
    return this.swPush?.isEnabled ? this.swPush : null;
  }

  private current(identity: string): boolean {
    return identity === this.identity && identity !== '';
  }

  /** App start / login: read the state, renew an existing subscription. */
  async refresh(): Promise<void> {
    const identity = this.identity;
    const generation = this.session.sessionGeneration();
    const worker = this.worker();
    if (!worker) {
      this.status.set('hidden');
      return;
    }
    if (!('PushManager' in window) || !('Notification' in window)) {
      this.status.set('unsupported');
      return;
    }
    let config: unknown;
    try {
      config = await this.api.pushConfig();
    } catch (error) {
      if (!this.current(identity)) return;
      if (error instanceof ApiFailure && error.status === 401) {
        this.session.rejectSession(generation);
        return;
      }
      this.status.set('unavailable');
      return;
    }
    if (!this.current(identity)) return;
    if (
      !isPushConfigResponse(config) ||
      !config.available ||
      !config.publicKey
    ) {
      this.status.set('unavailable');
      return;
    }
    this.publicKey = config.publicKey;
    if (Notification.permission === 'denied') {
      this.status.set('denied');
      return;
    }
    const subscription = await firstValueFrom(worker.subscription).catch(
      () => null,
    );
    if (!this.current(identity)) return;
    if (!subscription || Notification.permission !== 'granted') {
      this.status.set('off');
      return;
    }
    // Rotated VAPID key: the old subscription is worthless (ADR-33 §6).
    const key = base64Url(subscription.options.applicationServerKey);
    if (key !== null && key !== config.publicKey) {
      await worker.unsubscribe().catch(() => undefined);
      if (!this.current(identity)) return;
      await this.subscribeAndRegister(identity, generation);
      return;
    }
    // #358: a 410/404-evicted endpoint never reports itself back to this
    // device, so the server's own list is the only way to notice it died.
    // On any failure other than 401 the old renewal (register) still runs:
    // the recovery read must never break it.
    let known = true;
    try {
      const list = await this.api.pushSubscriptions();
      if (!this.current(identity)) return;
      if (isPushListResponse(list)) {
        known = list.endpoints.includes(subscription.endpoint);
      }
    } catch (error) {
      if (!this.current(identity)) return;
      if (error instanceof ApiFailure && error.status === 401) {
        this.session.rejectSession(generation);
        return;
      }
    }
    if (!known) {
      await worker.unsubscribe().catch(() => undefined);
      if (!this.current(identity)) return;
      await this.subscribeAndRegister(identity, generation);
      return;
    }
    await this.register(subscription, identity, generation, false);
  }

  /** „Aktivieren“: permission prompt inside the click, then register. */
  async enable(): Promise<void> {
    if (this.busy() || !this.publicKey || !this.worker()) return;
    const identity = this.identity;
    const generation = this.session.sessionGeneration();
    this.busy.set(true);
    this.message.set('');
    try {
      await this.subscribeAndRegister(identity, generation);
    } finally {
      if (this.current(identity)) this.busy.set(false);
    }
  }

  private async subscribeAndRegister(
    identity: string,
    generation: number,
  ): Promise<void> {
    const worker = this.worker();
    if (!worker || !this.publicKey) return;
    let subscription: PushSubscription;
    try {
      subscription = await worker.requestSubscription({
        serverPublicKey: this.publicKey,
      });
    } catch {
      if (!this.current(identity)) return;
      if (Notification.permission === 'denied') this.status.set('denied');
      else {
        this.status.set('off');
        this.message.set(this.i18n.t('settings.pushEnableFailed'));
      }
      return;
    }
    if (!this.current(identity)) return;
    await this.register(subscription, identity, generation, true);
  }

  private async register(
    subscription: PushSubscription,
    identity: string,
    generation: number,
    retryConflict: boolean,
  ): Promise<void> {
    const json = subscription.toJSON();
    const p256dh = json.keys?.['p256dh'];
    const auth = json.keys?.['auth'];
    if (!json.endpoint || !p256dh || !auth) {
      this.status.set('off');
      return;
    }
    try {
      const answer = await this.api.registerPushDevice({
        endpoint: json.endpoint,
        keys: { p256dh, auth },
        zone: deviceTimeZone(),
      });
      if (!this.current(identity)) return;
      if (!isPushSubscriptionResponse(answer)) throw new Error('Unexpected');
      this.endpoint = json.endpoint;
      this.status.set('on');
    } catch (error) {
      if (!this.current(identity)) return;
      if (error instanceof ApiFailure) {
        if (error.status === 401) {
          this.session.rejectSession(generation);
          return;
        }
        const code = await error.code();
        if (!this.current(identity)) return;
        if (code === 'PUSH_SUBSCRIPTION_CONFLICT' && retryConflict) {
          // Another device's keys for this endpoint: new endpoint, once.
          await this.worker()
            ?.unsubscribe()
            .catch(() => undefined);
          if (!this.current(identity)) return;
          const worker = this.worker();
          if (!worker || !this.publicKey) return;
          try {
            const fresh = await worker.requestSubscription({
              serverPublicKey: this.publicKey,
            });
            if (!this.current(identity)) return;
            await this.register(fresh, identity, generation, false);
          } catch {
            if (this.current(identity)) this.status.set('off');
          }
          return;
        }
        if (code === 'PUSH_ENDPOINT_NOT_ALLOWED') {
          await this.worker()
            ?.unsubscribe()
            .catch(() => undefined);
          if (!this.current(identity)) return;
          this.status.set('off');
          this.message.set(this.i18n.t('settings.pushEndpointNotAllowed'));
          return;
        }
      }
      this.status.set('off');
      this.message.set(this.i18n.t('settings.pushRegisterFailed'));
    }
  }

  /** „Aus“: server first (by body, never in a URL), then the browser. */
  async disable(): Promise<void> {
    if (this.busy()) return;
    const identity = this.identity;
    const generation = this.session.sessionGeneration();
    this.busy.set(true);
    this.message.set('');
    try {
      const endpoint = await this.currentEndpoint();
      if (endpoint) await this.api.removePushDevice(endpoint);
      await this.worker()
        ?.unsubscribe()
        .catch(() => undefined);
      if (!this.current(identity)) return;
      this.endpoint = null;
      this.status.set('off');
    } catch (error) {
      if (!this.current(identity)) return;
      if (error instanceof ApiFailure && error.status === 401) {
        this.session.rejectSession(generation);
        return;
      }
      this.message.set(this.i18n.t('settings.pushUnregisterFailed'));
    } finally {
      if (this.current(identity)) this.busy.set(false);
    }
  }

  async test(): Promise<void> {
    if (this.busy()) return;
    const identity = this.identity;
    const generation = this.session.sessionGeneration();
    const endpoint = await this.currentEndpoint();
    if (!endpoint || !this.current(identity)) return;
    this.busy.set(true);
    this.message.set('');
    try {
      const answer = await this.api.testPushDevice(endpoint);
      if (!this.current(identity)) return;
      if (!isPushTestResponse(answer)) throw new Error('Unexpected');
      this.message.set(
        answer.outcome === 'accepted'
          ? this.i18n.t('settings.pushTestSent')
          : answer.outcome === 'rejected'
            ? this.i18n.t('settings.pushTestRejected')
            : this.i18n.t('settings.pushTestUnclear'),
      );
    } catch (error) {
      if (!this.current(identity)) return;
      if (error instanceof ApiFailure && error.status === 401) {
        this.session.rejectSession(generation);
        return;
      }
      this.message.set(
        error instanceof ApiFailure && error.status === 429
          ? this.i18n.t('settings.pushTestTooMany')
          : this.i18n.t('settings.pushTestFailed'),
      );
    } finally {
      if (this.current(identity)) this.busy.set(false);
    }
  }

  /**
   * Logout and account switch: the server also deletes this session's
   * devices; the app removes and unsubscribes first, best effort.
   */
  async beforeLogout(): Promise<void> {
    const worker = this.worker();
    if (!worker) return;
    this.identity = '';
    this.status.set('hidden');
    // A blocked/not-yet-controlling worker may never emit a subscription or
    // settle unsubscribe(). Best effort must not prevent server-side logout,
    // whose transaction removes all devices of this session (ADR-33 §5).
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        resolve();
      }, 1000);
    });
    const cleanup = async () => {
      const endpoint = await this.currentEndpoint();
      if (expired || !endpoint) return;
      await this.api.removePushDevice(endpoint).catch(() => undefined);
      if (!expired) await worker.unsubscribe().catch(() => undefined);
    };
    try {
      await Promise.race([cleanup(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async currentEndpoint(): Promise<string | null> {
    if (this.endpoint) return this.endpoint;
    const worker = this.worker();
    if (!worker) return null;
    const subscription = await firstValueFrom(worker.subscription).catch(
      () => null,
    );
    return subscription?.endpoint ?? null;
  }
}
