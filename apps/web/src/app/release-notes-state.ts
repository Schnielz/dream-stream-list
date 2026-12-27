import {
  Injectable,
  Injector,
  afterNextRender,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { readDeviceLanguage } from './i18n/i18n';
import { InvitationInbox } from './invitation-inbox';
import { NotificationJump } from './notification-jump';
import { LATEST_RELEASE } from './release-notes-version';
import { safeStorage } from './safe-storage';
import { SessionState } from './session-state';
import { ShareHandoff } from './share-handoff';

/** Device key: id of the newest release this device has seen. */
export const RELEASE_NOTES_SEEN_KEY = 'dsl.releaseNotes.seen.v1';

/** Null for a missing, unreadable or invalid value. */
function readSeen(): number | null {
  const value = safeStorage.getItem(RELEASE_NOTES_SEEN_KEY);
  return value !== null && /^\d+$/u.test(value) ? Number(value) : null;
}

function markSeen(): boolean {
  return safeStorage.setItem(RELEASE_NOTES_SEEN_KEY, String(LATEST_RELEASE));
}

function isTyping(element: Element | null): boolean {
  return !!element?.matches(
    'textarea, input:not([type="checkbox"], [type="radio"]), [contenteditable]:not([contenteditable="false"])',
  );
}

/**
 * #389: „Was ist neu?“ opens by itself once per device after an update, only
 * when that disturbs nothing; otherwise it waits for the next start or the
 * account menu. Created by `App` (app lifetime): the constructor reads the
 * storage before the `I18n` effect caches the language of a new device.
 */
@Injectable({ providedIn: 'root' })
export class ReleaseNotesState {
  private readonly session = inject(SessionState);
  private readonly share = inject(ShareHandoff);
  private readonly invitation = inject(InvitationInbox);
  private readonly jump = inject(NotificationJump);
  /** Opening requests for the deferred dialog; 0 = never asked for. */
  readonly requests = signal(0);
  /** Whether the newest request is the automatic one. */
  private automatic = false;

  constructor() {
    const seen = readSeen();
    // A cached language means this device ran an older version.
    if (seen === null && readDeviceLanguage() === null) {
      markSeen();
      return;
    }
    if (seen !== null && seen >= LATEST_RELEASE) return;
    const injector = inject(Injector);
    // Decides once: when the session first became ready after the start.
    const ready = effect(() => {
      const session = this.session;
      if (!session.account() || session.restoring() || session.busy()) return;
      if (!session.ready() && !session.offlineUnconfirmed()) return;
      ready.destroy();
      untracked(() =>
        afterNextRender(
          () => {
            if (this.undisturbed()) this.request(true);
          },
          { injector },
        ),
      );
    });
  }

  /** „Was ist neu?“ in the account menu. */
  open(): void {
    this.request(false);
  }

  /**
   * Called by the dialog right before it shows (its chunk loads lazily, so
   * the automatic opening is checked again): marks the release as seen.
   * False keeps the dialog closed; an automatic opening that cannot be
   * remembered would come back on every start.
   */
  claim(): boolean {
    if (!this.automatic) {
      markSeen();
      return true;
    }
    // Another tab may have shown it meanwhile.
    if ((readSeen() ?? -1) >= LATEST_RELEASE) return false;
    return this.undisturbed() && markSeen();
  }

  private request(automatic: boolean): void {
    this.automatic = automatic;
    this.requests.update((count) => count + 1);
  }

  private undisturbed(): boolean {
    const session = this.session;
    return (
      !!session.account() &&
      !session.offlineUnconfirmed() &&
      !session.draft() &&
      !session.actionDraft() &&
      !session.uncertain() &&
      !session.composerImagesPending() &&
      !this.share.visible() &&
      !this.invitation.token() &&
      !this.jump.requested &&
      !isTyping(document.activeElement) &&
      !document.querySelector('dialog[open]') &&
      document.visibilityState === 'visible'
    );
  }
}
