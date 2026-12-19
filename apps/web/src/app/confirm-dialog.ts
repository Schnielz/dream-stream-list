import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injectable,
  afterRenderEffect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { I18n } from './i18n/i18n';

/**
 * One decision the user must make before the app continues (#298). Texts
 * are short and everyday German, never technical; the confirming action
 * names its consequence (e.g. „Verwerfen“, „Abmelden“, „Löschen“).
 */
export interface ConfirmRequest {
  readonly message: string;
  readonly confirmLabel: string;
  /** Defaults to „Abbrechen“. */
  readonly cancelLabel?: string;
  /** Red/destructive styling for the confirming action. */
  readonly danger?: boolean;
}

interface QueuedConfirm {
  readonly request: ConfirmRequest;
  readonly trigger: HTMLElement | null;
  readonly resolve: (value: boolean) => void;
}

/**
 * #298: the single in-app replacement for every former `window.confirm`
 * (a native dialog shows a confusing site title and cannot be styled or
 * localised). Only one dialog is ever shown; later requests wait their
 * turn and appear once the one in front is answered. `confirm()` never
 * changes any state itself – callers decide what to do with the answer,
 * so a cancelled confirm can never discard anything.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmDialog {
  private readonly queue: QueuedConfirm[] = [];
  /** The request currently shown, if any (read by `ConfirmDialogHost`). */
  readonly request = signal<ConfirmRequest | null>(null);

  confirm(request: ConfirmRequest): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const trigger =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      this.queue.push({ request, trigger, resolve });
      if (this.queue.length === 1) this.request.set(request);
    });
  }

  /** Called by the host once the user answers (button, Escape, backdrop). */
  answer(value: boolean): void {
    const current = this.queue.shift();
    if (!current) return;
    this.request.set(this.queue[0]?.request ?? null);
    current.resolve(value);
    current.trigger?.focus({ preventScroll: true });
  }

  /**
   * #298 review P1: dismisses every open/queued confirm as if the user
   * cancelled it (resolves `false`, never `true` – cancelling never
   * discards anything, so this can never itself cause data loss). Used
   * when something outside the dialog made its question moot (the
   * session it belonged to ended elsewhere, e.g. an unrelated 401 while a
   * confirm was awaiting the user). Callers that get a resolved `false`
   * this way must re-check *their own* precondition (e.g. the session
   * generation they asked about) before acting on it, instead of assuming
   * the user actually declined.
   */
  cancelAll(): void {
    if (!this.queue.length) return;
    const pending = this.queue.splice(0);
    this.request.set(null);
    for (const entry of pending) entry.resolve(false);
  }
}

/**
 * Mounted once at the app root (`app.html`): shows `ConfirmDialog.request`
 * as a native modal `<dialog>`. Initial focus is the cancel/safe action;
 * Escape and a backdrop tap both cancel; focus returns to whatever
 * triggered the confirm. Light/dark via the shared CSS custom properties.
 */
@Component({
  selector: 'app-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<dialog
    #dialog
    [attr.aria-labelledby]="request() ? 'confirm-dialog-message' : null"
    [attr.aria-describedby]="request() ? 'confirm-dialog-message' : null"
    (cancel)="onCancel($event)"
    (pointerdown)="onDialogClick($event)"
    (click)="onDialogClick($event)"
  >
    @if (request(); as request) {
      <p id="confirm-dialog-message">{{ request.message }}</p>
      <div class="actions">
        <button type="button" #cancelBtn autofocus (click)="answer(false)">
          {{ request.cancelLabel ?? i18n.t('common.cancel') }}
        </button>
        <button
          type="button"
          class="confirm"
          [class.danger]="!!request.danger"
          (click)="answer(true)"
        >
          {{ request.confirmLabel }}
        </button>
      </div>
    }
  </dialog>`,
  styles: `
    dialog {
      box-sizing: border-box;
      width: min(380px, calc(100vw - 24px));
      max-width: calc(100vw - 24px);
      padding: 20px;
      border: 1px solid var(--border, var(--line));
      border-radius: 16px;
      background: var(--surface, Canvas);
      color: var(--ink);
    }
    dialog[open] {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    dialog::backdrop {
      background: #000b;
    }
    p {
      margin: 0;
      font-size: 15px;
      line-height: 1.45;
      overflow-wrap: anywhere;
    }
    .actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      flex-wrap: wrap;
    }
    button {
      min-height: 44px;
      padding: 0 16px;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--paper);
      color: var(--ink);
      font: inherit;
      cursor: pointer;
    }
    button:focus-visible {
      outline: 3px solid var(--accent);
      outline-offset: 2px;
    }
    .confirm {
      border-color: var(--accent);
      background: var(--accent);
      color: var(--accent-ink, #fff);
    }
    .confirm.danger {
      border-color: var(--danger-line, var(--danger));
      background: var(--danger);
      color: #fff;
    }
  `,
})
export class ConfirmDialogHost {
  protected readonly i18n = inject(I18n);
  private readonly service = inject(ConfirmDialog);
  protected readonly request = this.service.request;
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly cancelBtn =
    viewChild<ElementRef<HTMLButtonElement>>('cancelBtn');
  private opened = false;

  constructor() {
    afterRenderEffect(() => {
      const element = this.dialog()?.nativeElement;
      const request = this.request();
      if (!element) return;
      if (request && !this.opened) {
        this.opened = true;
        element.showModal();
        // #298: initial focus is the cancel/safe action. The native
        // `autofocus` attribute keeps this correct even in environments
        // that run it; this call makes it deterministic everywhere.
        this.cancelBtn()?.nativeElement.focus({ preventScroll: true });
      } else if (!request && this.opened) {
        this.opened = false;
        element.close();
      }
    });
  }

  protected answer(value: boolean): void {
    if (this.opened) {
      this.dialog()?.nativeElement.close();
      this.opened = false;
    }
    this.service.answer(value);
  }

  protected onCancel(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.answer(false);
  }

  /**
   * A click/pointerdown must never reach document-level listeners (e.g. the
   * selection-tap/outside-tap handlers of the view behind this modal).
   * Clicking the true backdrop targets the dialog itself (no element covers
   * that area) – that case cancels, like Escape. A tap on the dialog box's
   * own padding also targets the dialog element (nothing covers the
   * padding either), so a bounding-rect check against the pointer's
   * viewport coordinates is needed to tell the two apart (#298 review
   * P3): only a point outside the dialog's own box counts as backdrop.
   */
  protected onDialogClick(event: Event): void {
    event.stopPropagation();
    if (event.type !== 'click') return;
    const element = this.dialog()?.nativeElement;
    if (!element || event.target !== element || !(event instanceof MouseEvent))
      return;
    const rect = element.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!inside) this.answer(false);
  }
}
