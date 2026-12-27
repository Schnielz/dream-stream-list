import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  effect,
  inject,
  input,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { I18n } from './i18n/i18n';
import { closeModalDialog, showModalDialog } from './modal-dialog';
import { RELEASE_NOTES } from './release-notes-data';
import { ReleaseNotesState } from './release-notes-state';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';

/**
 * #389: „Was ist neu?“ – the news of the newest release, modelled on the
 * settings dialog. Loaded lazily; Back and Escape close it.
 */
@Component({
  selector: 'app-release-notes-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      class="release-notes-dialog"
      tabindex="-1"
      aria-labelledby="release-notes-title"
      (close)="closed()"
    >
      <header>
        <h2 id="release-notes-title" #title tabindex="-1" autofocus>
          {{ i18n.t('shell.whatsNew') }}
        </h2>
        <button
          type="button"
          [attr.aria-label]="i18n.t('shell.closeWhatsNew')"
          (click)="close()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <ul>
        @for (item of items; track item) {
          <li>{{ item[i18n.language()] }}</li>
        }
      </ul>
    </dialog>
  `,
  styles: `
    dialog {
      box-sizing: border-box;
      width: min(420px, calc(100vw - 32px));
      max-height: calc(100dvh - 40px);
      margin: auto;
      padding: 0;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: 14px;
      color: var(--ink);
      background: var(--paper);
      box-shadow: var(--shadow-overlay);
    }
    dialog::backdrop {
      background: var(--backdrop);
    }
    /* The title only receives the focus for screen readers. Opened without a
       tap, browsers would draw a ring that looks like an input field. */
    dialog:focus,
    h2:focus {
      outline: none;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 12px 0 20px;
    }
    h2 {
      margin: 0;
      font-size: 17px;
      font-weight: 600;
    }
    header button {
      display: grid;
      place-items: center;
      width: 44px;
      height: 44px;
      padding: 0;
      color: var(--ink);
    }
    header button svg {
      width: 20px;
      height: 20px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.7;
      stroke-linecap: round;
    }
    ul {
      margin: 8px 0 0;
      padding: 0 20px max(20px, env(safe-area-inset-bottom)) 38px;
      line-height: 1.45;
      overflow-wrap: anywhere;
    }
    li + li {
      margin-top: 10px;
    }
    @media (max-width: 600px) {
      dialog {
        width: 100vw;
        max-width: 100vw;
        height: 100dvh;
        max-height: 100dvh;
        margin: 0;
        padding-top: env(safe-area-inset-top);
        border: 0;
        border-radius: 0;
      }
    }
  `,
})
export class ReleaseNotesDialog {
  private readonly session = inject(SessionState);
  private readonly nav = inject(StreamNav);
  private readonly state = inject(ReleaseNotesState);
  protected readonly i18n = inject(I18n);
  protected readonly items = RELEASE_NOTES.items;
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');
  /** Opens the dialog whenever the host increments it (deferred loading). */
  readonly openRequest = input(0);
  /** The dialog closed (any way); the host puts the focus back. */
  readonly dismissed = output<void>();
  /** Between open() and the first close, however it happens. */
  private shown = false;

  constructor() {
    effect(() => {
      if (!this.session.account()) this.close();
    });
    // After rendering, so the dialog element exists on the first request.
    afterRenderEffect(() => {
      if (this.openRequest() > 0) untracked(() => this.open());
    });
  }

  private open(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open || !this.state.claim()) return;
    showModalDialog(dialog);
    this.shown = true;
    this.nav.openLayer('release-notes', () => this.close());
    this.title().nativeElement.focus({ preventScroll: true });
  }

  /** × button, Back (its history entry is already gone) or session end. */
  protected close(): void {
    closeModalDialog(this.dialog().nativeElement);
    this.closed();
  }

  /** Every way of closing ends here (Escape: the native close event). */
  protected closed(): void {
    if (!this.shown) return;
    this.shown = false;
    this.nav.closeLayer('release-notes');
    this.dismissed.emit();
  }
}
