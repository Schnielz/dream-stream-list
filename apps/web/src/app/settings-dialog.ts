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
import { AccentPicker } from './accent-picker';
import { I18n } from './i18n/i18n';
import { LanguagePicker } from './language-picker';
import { LanguagePreferenceService } from './i18n/language-preference';
import { closeModalDialog, showModalDialog } from './modal-dialog';
import { PushSettings } from './push-settings';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';
import { ThemePicker } from './theme-picker';

/**
 * #271 AC 9: „Einstellungen“ – the general settings of this device and
 * account in one modal dialog (D4: Darstellung, Akzentfarbe,
 * Benachrichtigungen auf diesem Gerät). Loaded lazily by the app; Back and
 * Escape close it, the focus goes back to the profile button.
 */
@Component({
  selector: 'app-settings-dialog',
  imports: [ThemePicker, AccentPicker, PushSettings, LanguagePicker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      class="settings-dialog"
      tabindex="-1"
      aria-labelledby="settings-title"
      (close)="closed()"
    >
      <header class="settings-header">
        <h2 id="settings-title" #title tabindex="-1" autofocus>
          {{ i18n.t('settings.title') }}
        </h2>
        <button
          type="button"
          class="settings-close"
          [attr.aria-label]="i18n.t('settings.closeAriaLabel')"
          (click)="close()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <div class="settings-body">
        <app-theme-picker />
        <app-accent-picker />
        <app-language-picker />
        @if (preference.lastError()) {
          <p class="language-error" role="status" aria-live="polite">
            {{ i18n.t('settings.languageSaveFailed') }}
          </p>
        }
        <app-push-settings />
      </div>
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
    dialog:focus,
    h2:focus {
      outline: none;
    }
    h2:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
      border-radius: 4px;
    }
    .settings-header {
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
    .settings-close {
      display: grid;
      place-items: center;
      width: 44px;
      height: 44px;
      padding: 0;
      color: var(--ink);
    }
    .settings-close svg {
      width: 20px;
      height: 20px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.7;
      stroke-linecap: round;
    }
    .settings-body {
      padding: 0 20px max(20px, env(safe-area-inset-bottom));
    }
    /* The first section needs no separator line below the title. */
    .settings-body > :first-child {
      border-top: 0;
    }
    .language-error {
      margin: 6px 0 0;
      font-size: 13px;
      color: var(--danger, #c0392b);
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
export class SettingsDialog {
  private readonly session = inject(SessionState);
  private readonly nav = inject(StreamNav);
  protected readonly i18n = inject(I18n);
  protected readonly preference = inject(LanguagePreferenceService);
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');
  /** Opens the dialog whenever the host increments it (deferred loading). */
  readonly openRequest = input(0);
  /** The dialog closed (any way); the host puts the focus back. */
  readonly dismissed = output<void>();

  constructor() {
    effect(() => {
      if (!this.session.account()) this.close();
    });
    // After rendering, so the dialog element exists on the first request.
    afterRenderEffect(() => {
      if (this.openRequest() > 0) untracked(() => this.open());
    });
  }

  /** Between open() and the first close, however it happens. */
  private shown = false;

  open(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) return;
    showModalDialog(dialog);
    this.shown = true;
    this.nav.openLayer('settings', () => this.close());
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
    this.nav.closeLayer('settings');
    this.dismissed.emit();
  }
}
