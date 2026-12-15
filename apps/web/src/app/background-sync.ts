import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { ApiFailure } from './read-api';
import { SessionState } from './session-state';
import { SharingState } from './sharing-state';
import { FolderStateService } from './folder-state';
import { StreamIconState } from './stream-icon-state';

/** ADR-30 §5: poll every 5 s while the app is visible. */
export const POLL_INTERVAL_MS = 5_000;
/** Backoff after failed polls: 10/20/40/60 s, then 60 s. */
export const POLL_BACKOFF_MS = [10_000, 20_000, 40_000, 60_000] as const;
/** The sharing overview is read less often (and at once on focus). */
export const SHARING_INTERVAL_MS = 60_000;
/** ADR-36 §4: the folder overview is read at the same cadence as sharing. */
export const FOLDER_INTERVAL_MS = 60_000;
/** ADR-38 §4: stream icons are read at the same cadence as folders. */
export const STREAM_ICON_INTERVAL_MS = 60_000;

/**
 * Polls the stream list so changes by other members appear without a
 * reload (ADR-30 §5): every 5 s while `document.visibilityState` is
 * visible, at once when the app becomes visible, gets focus or comes
 * online; paused offline, after logout and in the background. At most one
 * request at a time. The actual refresh lives in `SessionState`.
 */
@Injectable({ providedIn: 'root' })
export class BackgroundSync {
  private readonly session = inject(SessionState);
  private readonly sharing = inject(SharingState);
  private readonly folderState = inject(FolderStateService);
  private readonly streamIconState = inject(StreamIconState);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  /** An immediate poll was asked for while one was running. */
  private again = false;
  private failures = 0;
  private lastSharing = 0;
  private lastFolder = 0;
  private lastStreamIcons = 0;

  /** Created once by the app root; wires listeners and effects. */
  constructor() {
    const wake = () => {
      if (document.visibilityState !== 'visible') {
        clearTimeout(this.timer);
        return;
      }
      this.lastSharing = 0;
      this.pollNow();
    };
    const onVisibility = () => wake();
    const onFocus = () => wake();
    const onOnline = () => wake();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
    });
    let accountId: string | undefined;
    effect(() => {
      const current = this.session.account()?.accountId;
      untracked(() => {
        if (current === accountId) return;
        accountId = current;
        clearTimeout(this.timer);
        this.failures = 0;
        this.lastSharing = 0;
        this.lastFolder = 0;
        this.lastStreamIcons = 0;
        this.folderState.setAccount(current ?? null);
        this.streamIconState.setAccount(current ?? null);
        if (current) {
          void this.folderState.loadFromCache(current);
          void this.streamIconState.loadFromCache(current);
          if (!this.session.offlineUnconfirmed()) {
            void this.sharing.refresh();
            this.lastSharing = Date.now();
            void this.folderState.refresh(current);
            this.lastFolder = Date.now();
            void this.streamIconState.refresh(current);
            this.lastStreamIcons = Date.now();
          }
          this.schedule(POLL_INTERVAL_MS);
        }
      });
    });
    // A refresh that waited for a draft, drag, dialog or write runs as soon
    // as that closed (newest state, read fresh).
    effect(() => {
      const blocked = this.session.refreshBlocked();
      untracked(() => {
        if (!blocked && this.session.refreshPending())
          void this.session.refreshInBackground().catch(() => undefined);
      });
    });
  }

  private active(): boolean {
    return (
      !!this.session.account() &&
      !this.session.offlineUnconfirmed() &&
      document.visibilityState === 'visible' &&
      navigator.onLine !== false
    );
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    if (!this.active()) return;
    this.timer = setTimeout(() => void this.poll(), delay);
  }

  /** Polls at once (focus, online, visible again). */
  pollNow(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    void this.poll();
  }

  private async poll(): Promise<void> {
    if (this.running || !this.active()) return;
    this.running = true;
    this.again = false;
    const generation = this.session.sessionGeneration();
    let failed = false;
    try {
      await this.session.pollStreams();
      if (Date.now() - this.lastSharing >= SHARING_INTERVAL_MS) {
        this.lastSharing = Date.now();
        await this.sharing.refresh();
      }
      const accountId = this.session.account()?.accountId;
      if (accountId && Date.now() - this.lastFolder >= FOLDER_INTERVAL_MS) {
        this.lastFolder = Date.now();
        await this.folderState.refresh(accountId);
      }
      if (
        accountId &&
        Date.now() - this.lastStreamIcons >= STREAM_ICON_INTERVAL_MS
      ) {
        this.lastStreamIcons = Date.now();
        await this.streamIconState.refresh(accountId);
      }
    } catch (error) {
      failed = true;
      if (error instanceof ApiFailure && error.status === 401)
        this.session.rejectSession(generation);
    } finally {
      this.running = false;
    }
    if (generation !== this.session.sessionGeneration()) return;
    this.failures = failed ? this.failures + 1 : 0;
    if (this.again) {
      this.again = false;
      this.schedule(0);
      return;
    }
    this.schedule(
      this.failures
        ? POLL_BACKOFF_MS[Math.min(this.failures, POLL_BACKOFF_MS.length) - 1]!
        : POLL_INTERVAL_MS,
    );
  }
}
