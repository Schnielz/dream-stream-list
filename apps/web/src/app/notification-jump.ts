import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { SwPush } from '@angular/service-worker';
import type { AuthResponse } from '@dream-stream/contracts';
import {
  entryTargetFromUrl,
  entryTargetOf,
  type EntryTarget,
} from './push-device';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';

/** A target and the session identity it belongs to ('' = not yet bound). */
interface PendingJump {
  readonly target: EntryTarget;
  readonly owner: string;
}

/** How long a click may wait for this window's focus (ADR-33 §7). */
export const FOCUS_GRACE_MS = 1000;
/** The same target twice within this time is one jump (idempotent). */
const SAME_JUMP_MS = 5000;

/**
 * #262 (ADR-33 §7): a tapped reminder opens its stream and entry.
 * - App opened by the tap: `/?open-stream=…&open-entry=…` is read once at
 *   start, removed from the address bar and applied after login.
 * - App already open: `ngsw` focuses one window and broadcasts the click to
 *   all of them; only the window that is visible and focused (now or within
 *   one second) acts, every other one ignores it.
 * Only IDs in the ID format are taken; anything else is ignored.
 * A waiting target belongs to the session it arrived in (or, arriving
 * signed out, to the first one that appears): logout or an account switch
 * drops it, so it never jumps inside another account.
 */
@Injectable({ providedIn: 'root' })
export class NotificationJump {
  private readonly session = inject(SessionState);
  private readonly nav = inject(StreamNav);
  private readonly pending = signal<PendingJump | null>(null);
  private last: { key: string; at: number } | null = null;
  /** A reminder was tapped in this app run (#389: then nothing else pops up). */
  requested = false;

  constructor() {
    const start = entryTargetFromUrl(
      window.location.href,
      window.location.origin,
    );
    const query = new URLSearchParams(window.location.search);
    if (query.has('open-stream') || query.has('open-entry'))
      window.history.replaceState(window.history.state, '', '/');
    if (start) {
      this.requested = true;
      this.pending.set({ target: start, owner: '' });
    }

    const destroy = inject(DestroyRef);
    const swPush = inject(SwPush, { optional: true });
    if (swPush?.isEnabled) {
      const subscription = swPush.notificationClicks.subscribe((click) =>
        this.clicked(click.notification.data),
      );
      destroy.onDestroy(() => subscription.unsubscribe());
    }
    let cancelFocusWait: (() => void) | null = null;
    this.waitForFocus = (jump) => {
      cancelFocusWait?.();
      const onFocus = () => {
        cleanup();
        if (document.visibilityState === 'visible') this.pending.set(jump);
      };
      const timer = setTimeout(() => cleanup(), FOCUS_GRACE_MS);
      const cleanup = () => {
        clearTimeout(timer);
        window.removeEventListener('focus', onFocus);
        cancelFocusWait = null;
      };
      window.addEventListener('focus', onFocus);
      cancelFocusWait = cleanup;
    };
    destroy.onDestroy(() => cancelFocusWait?.());

    // Applied once the account and its streams are there.
    effect(() => {
      const jump = this.pending();
      const account = this.session.account();
      const streams = this.session.streams();
      untracked(() => {
        if (!jump) return;
        const identity = this.identityOf(account);
        if (jump.owner && jump.owner !== identity) {
          this.pending.set(null);
          return;
        }
        if (!account || !streams.length) {
          if (!jump.owner && identity)
            this.pending.set({ ...jump, owner: identity });
          return;
        }
        const { target } = jump;
        this.pending.set(null);
        const key = `${target.streamId}/${target.entryId}`;
        const now = Date.now();
        if (this.last?.key === key && now - this.last.at < SAME_JUMP_MS) return;
        this.last = { key, at: now };
        void this.nav.openEntry(target.streamId, target.entryId);
      });
    });
  }

  private waitForFocus: (jump: PendingJump) => void = () => undefined;

  private identityOf(account: AuthResponse | null): string {
    return account
      ? `${account.accountId}:${account.authenticationGeneration}:${this.session.sessionGeneration()}`
      : '';
  }

  /** A click broadcast by `ngsw` to this window. */
  clicked(data: unknown): void {
    const target = entryTargetOf(data);
    if (!target) return;
    this.requested = true;
    const jump = { target, owner: this.identityOf(this.session.account()) };
    if (document.visibilityState === 'visible' && document.hasFocus())
      this.pending.set(jump);
    else this.waitForFocus(jump);
  }
}
