import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { ApiFailure } from './read-api';
import { SessionState } from './session-state';
import { SharingState } from './sharing-state';
import { FolderStateService } from './folder-state';
import { ArchivedStreamsState } from './archived-streams-state';
import { PinnedStreamsState } from './pinned-streams-state';
import { HiddenOpenCountsState } from './hidden-open-counts-state';
import { StreamIconState } from './stream-icon-state';
import { StreamPreviewState } from './stream-preview-state';
import { LanguagePreferenceService } from './i18n/language-preference';

/** ADR-30 §5: poll every 5 s while the app is visible. */
export const POLL_INTERVAL_MS = 5_000;
/** Backoff after failed polls: 10/20/40/60 s, then 60 s. */
export const POLL_BACKOFF_MS = [10_000, 20_000, 40_000, 60_000] as const;
/** The sharing overview is read less often (and at once on focus). */
export const SHARING_INTERVAL_MS = 60_000;
/** ADR-36 §4: the folder overview is read at the same cadence as sharing. */
export const FOLDER_INTERVAL_MS = 60_000;
/** ADR-40: the stream archive is read at the same cadence as folders. */
export const ARCHIVE_INTERVAL_MS = 60_000;
/** ADR-44: the pins are read at the same cadence as folders. */
export const PIN_INTERVAL_MS = 60_000;
/** ADR-46: hidden open counts are read at the same cadence as the pins. */
export const HIDDEN_COUNT_INTERVAL_MS = 60_000;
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
  private readonly archivedState = inject(ArchivedStreamsState);
  private readonly pinState = inject(PinnedStreamsState);
  private readonly hiddenCountState = inject(HiddenOpenCountsState);
  private readonly streamIconState = inject(StreamIconState);
  private readonly previewState = inject(StreamPreviewState);
  private readonly languagePreference = inject(LanguagePreferenceService);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  /** An immediate poll was asked for while one was running. */
  private again = false;
  private failures = 0;
  private lastSharing = 0;
  private lastFolder = 0;
  private lastStreamIcons = 0;
  private lastArchive = 0;
  private lastPins = 0;
  private lastHiddenCounts = 0;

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
    // #325: guards the second effect below ("already handled this claim")
    // — declared here so the account-switch effect can reset it.
    let claimedAccountId: string | undefined;
    /** ADR-45: what the previews were last asked for. */
    let previewedKey: string | undefined;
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
        this.lastArchive = 0;
        this.lastPins = 0;
        this.lastHiddenCounts = 0;
        // #325: reset the "already handled this claim" guard below so an
        // account switch (or a relogin of the same account after a prior
        // claim) always waits for its own fresh `cacheAccountId` match
        // instead of reusing a stale one.
        claimedAccountId = undefined;
        previewedKey = undefined;
        this.folderState.setAccount(current ?? null);
        this.archivedState.setAccount(current ?? null);
        this.pinState.setAccount(current ?? null);
        this.hiddenCountState.setAccount(current ?? null);
        this.streamIconState.setAccount(current ?? null);
        this.previewState.setAccount(current ?? null);
        this.languagePreference.setAccount(current ?? null);
        if (current) this.schedule(POLL_INTERVAL_MS);
      });
    });
    // #325: `account()` can be set (login, restore) before `claimCache`
    // has claimed the cache for it; `OfflineCache.owned()` silently drops
    // writes until then, so the first `loadFromCache`/`refresh` must wait
    // for `SessionState.cacheAccountId()` to confirm the claim for this
    // exact account — otherwise the write is lost until the next 60-s
    // poll. Kept as its own effect so the reset above always runs first
    // on an account switch.
    effect(() => {
      const claimed = this.session.cacheAccountId();
      const current = this.session.account()?.accountId;
      untracked(() => {
        if (!claimed || claimed !== current || claimed === claimedAccountId)
          return;
        claimedAccountId = claimed;
        void this.folderState.loadFromCache(claimed);
        void this.archivedState.loadFromCache(claimed);
        void this.pinState.loadFromCache(claimed);
        void this.hiddenCountState.loadFromCache(claimed);
        void this.streamIconState.loadFromCache(claimed);
        void this.previewState.loadFromCache(claimed);
        if (!this.session.offlineUnconfirmed()) {
          // #352 (ADR-39 §1): read once per confirmed account, not on every
          // refresh — other devices' changes apply at the next start.
          void this.languagePreference.loadOnce(claimed);
          void this.sharing.refresh();
          this.lastSharing = Date.now();
          void this.folderState.refresh(claimed);
          this.lastFolder = Date.now();
          void this.archivedState.refresh(claimed);
          this.lastArchive = Date.now();
          void this.pinState.refresh(claimed);
          this.lastPins = Date.now();
          void this.hiddenCountState.refresh(claimed);
          this.lastHiddenCounts = Date.now();
          void this.streamIconState.refresh(claimed);
          this.lastStreamIcons = Date.now();
        }
      });
    });
    // ADR-45 §2: previews are read once the list is there and then only when
    // it or an own write says an entry changed. Never part of a poll, so a
    // failure neither counts as one nor backs it off.
    const previewKey = computed(() => {
      const claimed = this.session.cacheAccountId();
      const streams = this.session.streams();
      if (
        !claimed ||
        claimed !== this.session.account()?.accountId ||
        this.session.offlineUnconfirmed() ||
        !streams.length
      )
        return null;
      return JSON.stringify([
        claimed,
        this.session.ownWrites(),
        streams.map((s) => [
          s.streamId,
          s.revision,
          s.orderRevision,
          s.lastActivityAt,
        ]),
      ]);
    });
    effect(() => {
      const key = previewKey();
      untracked(() => {
        const claimed = this.session.cacheAccountId();
        if (!claimed || !key || key === previewedKey) return;
        previewedKey = key;
        void this.previewState.refresh(claimed);
      });
    });
    // ADR-44 §4: a new folder level or archive entry drops pins on the
    // server, so read them again (confirmed writes and polled changes).
    const levels = computed(() =>
      JSON.stringify([
        this.folderState.assignments(),
        [...this.archivedState.archivedIds()].sort(),
      ]),
    );
    let seenLevels: string | undefined;
    effect(() => {
      const next = levels();
      untracked(() => {
        const changed = seenLevels !== undefined && seenLevels !== next;
        seenLevels = next;
        const claimed = this.session.cacheAccountId();
        if (
          changed &&
          claimed &&
          claimed === this.session.account()?.accountId &&
          !this.session.offlineUnconfirmed()
        ) {
          this.lastPins = Date.now();
          void this.pinState.refresh(claimed);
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
      const claimed = accountId === this.session.cacheAccountId();
      if (
        accountId &&
        claimed &&
        Date.now() - this.lastFolder >= FOLDER_INTERVAL_MS
      ) {
        this.lastFolder = Date.now();
        await this.folderState.refresh(accountId);
      }
      if (
        accountId &&
        claimed &&
        Date.now() - this.lastArchive >= ARCHIVE_INTERVAL_MS
      ) {
        this.lastArchive = Date.now();
        await this.archivedState.refresh(accountId);
      }
      if (
        accountId &&
        claimed &&
        Date.now() - this.lastPins >= PIN_INTERVAL_MS
      ) {
        this.lastPins = Date.now();
        await this.pinState.refresh(accountId);
      }
      // A failed read is caught up after the next good poll.
      if (
        accountId &&
        claimed &&
        (this.hiddenCountState.needsRetry ||
          Date.now() - this.lastHiddenCounts >= HIDDEN_COUNT_INTERVAL_MS)
      ) {
        this.lastHiddenCounts = Date.now();
        await this.hiddenCountState.refresh(accountId);
      }
      if (
        accountId &&
        claimed &&
        Date.now() - this.lastStreamIcons >= STREAM_ICON_INTERVAL_MS
      ) {
        this.lastStreamIcons = Date.now();
        await this.streamIconState.refresh(accountId);
      }
      // Not awaited: a preview failure never counts as a failed poll.
      if (accountId && claimed && this.previewState.needsRetry)
        void this.previewState.refresh(accountId);
      // An offline start skipped the language read; catch up once online.
      if (accountId && claimed)
        await this.languagePreference.loadOnce(accountId);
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
