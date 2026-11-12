import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { SAVED_MESSAGE, SessionState } from './session-state';
import { StreamAdmin } from './stream-admin';
import { StreamNav } from './stream-nav';

/** How long a finished (non-progress) message stays visible. */
export const SNACKBAR_MS = 5_000;
/**
 * Progress ("… ausstehend …") appears only when the work takes this long:
 * a quick save shows nothing instead of an unreadable flash (#187).
 */
export const PROGRESS_DELAY_MS = 1_000;
/** A progress message that did appear stays at least this long (#187). */
export const PROGRESS_MIN_MS = 1_500;
/** Failures and locks: shown until they change or are closed (review #169). */
const ERROR =
  /nicht |fehlgeschlagen|gesperrt|abgelehnt|unklar|erneut|Fehler|ungültig/iu;

interface SnackMessage {
  /** Identifies the message; a new key restarts the timer. */
  readonly key: string;
  readonly text: string;
  /** Progress and error messages stay until they change or are closed. */
  readonly sticky: boolean;
  /** Work in progress: shown late and then long enough to read (#187). */
  readonly progress?: boolean;
  readonly error?: boolean;
  readonly undo?: boolean;
  /** The source already has its own screen-reader live region. */
  readonly announced: boolean;
}

/**
 * One place for all temporary messages (Nils, 11.11.2026): undo, save and
 * load results, stream switch hints and stream management results. Lasting
 * states that need a decision (unclear outcome, review, rejected entries,
 * connection banner) stay where they are.
 *
 * Screen readers keep their existing live regions (e.g. write-status); the
 * visible copy here is therefore not announced a second time.
 */
@Component({
  selector: 'app-snackbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Live region for sources without one of their own (stream switch
         hints, undo expiry); always present so changes are announced. -->
    <p class="sr-only" aria-live="polite">{{ spoken() }}</p>
    @if (visible(); as message) {
      <div class="snackbar" [class.error]="message.error">
        <span class="text" [attr.aria-hidden]="message.undo ? null : 'true'">{{
          message.text
        }}</span>
        @if (message.undo) {
          <button
            type="button"
            class="action"
            [disabled]="undoBlocked()"
            (click)="session.undoDelete()"
          >
            Rückgängig ({{ session.undoSeconds() }} s)
          </button>
        } @else {
          <button
            type="button"
            class="close"
            aria-label="Meldung schließen"
            (click)="dismiss(message)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        }
      </div>
    }
  `,
  styles: `
    :host {
      position: fixed;
      left: 50%;
      /* Above the composer (input + hint row). */
      bottom: calc(132px + env(safe-area-inset-bottom));
      z-index: 40;
      transform: translateX(-50%);
      width: max-content;
      max-width: min(560px, calc(100vw - 24px));
      pointer-events: none;
    }
    :host(.in-dialog) {
      /* Dialog actions sit at the bottom: show hints at the top there. */
      top: calc(12px + env(safe-area-inset-top));
      bottom: auto;
    }
    .snackbar.error {
      box-shadow: inset 4px 0 0 var(--snackbar-error);
    }
    .snackbar {
      display: flex;
      align-items: center;
      gap: 6px;
      min-height: 44px;
      padding: 4px 4px 4px 16px;
      border-radius: 12px;
      background: var(--snackbar-bg);
      color: var(--snackbar-ink);
      font-size: 14px;
      line-height: 1.35;
      pointer-events: auto;
      animation: rise 160ms ease-out;
    }
    .text {
      padding: 8px 0;
    }
    button {
      flex: none;
      min-height: 36px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: var(--snackbar-action);
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover:not(:disabled) {
      background: rgb(255 255 255 / 0.1);
    }
    button:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .action {
      padding: 0 12px;
    }
    .close {
      display: grid;
      place-items: center;
      width: 36px;
      padding: 0;
      color: var(--snackbar-ink);
    }
    .close svg {
      width: 16px;
      height: 16px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
    }
    @keyframes rise {
      from {
        opacity: 0;
        transform: translateY(8px);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .snackbar {
        animation: none;
      }
    }
  `,
})
export class Snackbar {
  protected readonly session = inject(SessionState);
  private readonly nav = inject(StreamNav);
  private readonly admin = inject(StreamAdmin);
  /** app: everything except stream management; dialog: only that. */
  readonly scope = input<'app' | 'dialog'>('app');
  /** Disables the undo action while the editor blocks writes. */
  readonly undoBlocked = input(false);

  private readonly dismissed = signal<string | null>(null);
  /** The message on screen; lags `current` for progress messages (#187). */
  private readonly shown = signal<SnackMessage | null>(null);
  /** When the progress message on screen appeared. */
  private progressSince = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private showTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly current = computed<SnackMessage | null>(
    () => {
      if (this.scope() === 'dialog')
        return this.plain('admin', this.admin.message(), true);
      const session = this.session;
      if (!session.account()) return null;
      if (session.undo())
        return {
          key: 'undo',
          text: 'Gelöscht.',
          sticky: true,
          undo: true,
          announced: false,
        };
      if (session.undoExpired())
        return {
          key: 'undo-expired',
          text: 'Rückgängig-Frist abgelaufen.',
          sticky: false,
          announced: false,
        };
      const write = session.writeMessage();
      if (write && write !== SAVED_MESSAGE)
        return this.plain('write', write, true);
      const notice = this.nav.notice();
      if (notice) return this.plain('nav', notice, false);
      return this.plain('session', session.message(), true);
    },
    // Same message, same snack: unrelated signal changes must not revive it.
    { equal: (a, b) => a?.key === b?.key && a?.text === b?.text },
  );

  /** Text for the snackbar's own live region (sources without one). */
  protected readonly spoken = computed(() => {
    const message = this.current();
    return message && !message.announced && !message.undo ? message.text : '';
  });

  protected readonly visible = computed(() => {
    const message = this.shown();
    return message && message.key + message.text !== this.dismissed()
      ? message
      : null;
  });

  constructor() {
    effect(() => {
      const message = this.current();
      untracked(() => this.follow(message));
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      clearTimeout(this.showTimer);
    });
  }

  /**
   * Puts `message` on screen. Other messages appear at once; progress only
   * after PROGRESS_DELAY_MS and, once there, it stays PROGRESS_MIN_MS unless
   * another message replaces it (#187).
   */
  private follow(message: SnackMessage | null): void {
    clearTimeout(this.timer);
    clearTimeout(this.showTimer);
    const onScreen = this.visible();
    if (message?.progress) {
      if (onScreen?.progress) {
        this.show(message, false);
        return;
      }
      this.show(null);
      this.showTimer = setTimeout(
        () => this.show(message, true),
        PROGRESS_DELAY_MS,
      );
      return;
    }
    const rest = PROGRESS_MIN_MS - (Date.now() - this.progressSince);
    if (!message && onScreen?.progress && rest > 0) {
      this.showTimer = setTimeout(() => this.show(null), rest);
      return;
    }
    this.show(message);
    if (message && !message.sticky)
      this.timer = setTimeout(() => this.dismiss(message), SNACKBAR_MS);
  }

  private show(message: SnackMessage | null, appeared = true): void {
    // A new message starts a new cycle, even with an old text.
    this.dismissed.set(null);
    if (message?.progress && appeared) this.progressSince = Date.now();
    this.shown.set(message);
  }

  protected dismiss(message: SnackMessage): void {
    this.dismissed.set(message.key + message.text);
  }

  private plain(
    key: string,
    text: string,
    announced: boolean,
  ): SnackMessage | null {
    if (!text) return null;
    const error = ERROR.test(text);
    const progress = !error && /…\s*$/u.test(text);
    // Progress ("… ausstehend …") and errors the user must act on stay.
    return {
      key,
      text,
      sticky: error || progress,
      progress,
      error,
      announced,
    };
  }
}
