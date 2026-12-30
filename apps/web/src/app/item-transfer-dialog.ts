import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ItemTransferState, type TransferStart } from './item-transfer-state';
import { targetLabel, transferSummary } from './item-transfer-model';
import { closeModalDialog, showModalDialog } from './modal-dialog';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';

/**
 * #273 (ADR-34 §6): „Verschieben“ – choose writable target streams (the
 * source included), confirm, then one atomic server transfer. Loaded lazily
 * from the stream view; one history layer (#271): Back/Escape/× close it
 * without effect before the commit. While prepare/commit run it stays open;
 * an unclear outcome may be closed (no rollback) and stays visible as a
 * status line until it is resolved.
 */
@Component({
  selector: 'app-item-transfer-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      class="transfer-dialog"
      tabindex="-1"
      aria-labelledby="transfer-title"
      aria-describedby="transfer-source"
      (cancel)="cancelRequest($event)"
      (close)="closed()"
    >
      <header class="transfer-header">
        <h2 id="transfer-title" #title tabindex="-1">
          {{ i18n.t('streams.transfer.title') }}
        </h2>
        <button
          type="button"
          class="transfer-close"
          [attr.aria-label]="i18n.t('streams.transfer.closeAria')"
          [disabled]="state.running()"
          (click)="close()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <p id="transfer-source" class="transfer-source">
        {{
          i18n.t('streams.transfer.countOf', {
            count: countText(),
            name: start()?.sourceName ?? '',
          })
        }}
      </p>
      <div class="transfer-body">
        @switch (state.phase()) {
          @case ('choosing') {
            <label class="transfer-filter">
              <span class="sr-only">{{
                i18n.t('streams.transfer.filterStreamsSr')
              }}</span>
              <input
                #filter
                type="search"
                [placeholder]="i18n.t('streams.transfer.searchPlaceholder')"
                autocomplete="off"
                enterkeyhint="search"
                aria-controls="transfer-list"
                [value]="state.query()"
                (input)="state.setQuery(filter.value)"
              />
            </label>
            <div class="transfer-count">
              <span data-testid="transfer-chosen">{{
                i18n.t('streams.transfer.chosenCount', {
                  count: state.chosen().size,
                })
              }}</span>
              @if (hiddenChosen() > 0) {
                <span class="transfer-hidden">{{
                  i18n.t('streams.transfer.hiddenCount', {
                    count: hiddenChosen(),
                  })
                }}</span>
              }
              <button
                type="button"
                class="transfer-reset"
                [disabled]="!state.chosen().size"
                (click)="state.resetChosen()"
              >
                {{ i18n.t('streams.transfer.reset') }}
              </button>
            </div>
            <ul
              id="transfer-list"
              class="transfer-list"
              [attr.aria-label]="i18n.t('streams.transfer.targetsAria')"
            >
              @for (target of state.shown(); track target.streamId) {
                <li>
                  <label class="transfer-target">
                    <input
                      type="checkbox"
                      [checked]="state.chosen().has(target.streamId)"
                      (change)="state.toggle(target.streamId)"
                    />
                    <span class="transfer-name">{{
                      label(target.streamId)
                    }}</span>
                    @if (target.streamId === start()?.sourceStreamId) {
                      <span class="transfer-badge">{{
                        i18n.t('streams.transfer.sourceBadge')
                      }}</span>
                    }
                    @if (target.shared) {
                      <span class="transfer-badge">{{
                        i18n.t('streams.transfer.sharedBadge')
                      }}</span>
                    }
                  </label>
                </li>
              } @empty {
                <li class="transfer-empty">
                  {{
                    i18n.t('streams.transfer.noMatch', { query: state.query() })
                  }}
                </li>
              }
            </ul>
            @if (state.tooLarge()) {
              <p class="transfer-warning" role="alert">
                {{ i18n.t('streams.transfer.tooMany') }}
              </p>
            }
          }
          @case ('confirming') {
            <ul class="transfer-summary" data-testid="transfer-summary">
              @for (line of summary(); track $index) {
                <li>{{ line }}</li>
              }
            </ul>
          }
          @default {
            <p class="transfer-progress" data-testid="transfer-message">
              {{ state.message() }}
            </p>
          }
        }
      </div>
      <footer class="transfer-actions">
        @switch (state.phase()) {
          @case ('choosing') {
            <button type="button" (click)="close()">
              {{ i18n.t('common.cancel') }}
            </button>
            <button
              type="button"
              class="transfer-primary"
              [disabled]="!state.chosen().size || state.tooLarge()"
              (click)="state.review()"
            >
              {{ i18n.t('streams.transfer.continue') }}
            </button>
          }
          @case ('confirming') {
            <button type="button" (click)="state.back()">
              {{ i18n.t('common.back') }}
            </button>
            <button
              type="button"
              class="transfer-primary"
              data-testid="transfer-confirm"
              (click)="state.run()"
            >
              {{ i18n.t('streams.transfer.title') }}
            </button>
          }
          @case ('unclear') {
            <button type="button" (click)="close()">
              {{ i18n.t('common.close') }}
            </button>
            <button
              type="button"
              class="transfer-primary"
              (click)="state.resolve()"
            >
              {{ i18n.t('streams.transfer.resolveAction') }}
            </button>
          }
          @case ('failed') {
            @if (state.stale()) {
              <button type="button" (click)="close()">
                {{ i18n.t('common.close') }}
              </button>
              <button type="button" class="transfer-primary" (click)="reload()">
                {{ i18n.t('streams.transfer.reload') }}
              </button>
            } @else {
              <button type="button" (click)="close()">
                {{ i18n.t('common.close') }}
              </button>
            }
          }
          @case ('done') {
            <button type="button" class="transfer-primary" (click)="close()">
              {{ i18n.t('streams.transfer.done') }}
            </button>
          }
          @default {
            <button type="button" disabled>
              {{ i18n.t('streams.transfer.pleaseWait') }}
            </button>
          }
        }
      </footer>
      <p class="sr-only" role="status" aria-live="polite">
        {{ liveText() }}
      </p>
    </dialog>
    @if (!shown() && state.phase() === 'unclear') {
      <div class="transfer-pending" role="status">
        <span>{{ i18n.t('streams.transfer.pendingUnclear') }}</span>
        <button type="button" (click)="reopen()">
          {{ i18n.t('streams.transfer.clarify') }}
        </button>
      </div>
    }
  `,
  styles: `
    dialog {
      box-sizing: border-box;
      display: none;
      flex-direction: column;
      width: min(460px, calc(100vw - 32px));
      max-height: calc(100dvh - 40px);
      margin: auto;
      padding: 0;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 14px;
      color: var(--ink);
      background: var(--paper);
      box-shadow: var(--shadow-overlay);
    }
    dialog[open] {
      display: flex;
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
    .transfer-header {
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
    button {
      min-height: 44px;
      padding: 0 14px;
      border: 1px solid var(--border);
      border-radius: 10px;
      color: var(--ink);
      background: transparent;
      font: inherit;
      cursor: pointer;
    }
    button:disabled {
      opacity: 0.45;
      cursor: default;
    }
    .transfer-close {
      display: grid;
      place-items: center;
      width: 44px;
      padding: 0;
      border: 0;
    }
    .transfer-close svg {
      width: 20px;
      height: 20px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.7;
      stroke-linecap: round;
    }
    .transfer-source {
      margin: 2px 20px 8px;
      overflow-wrap: anywhere;
      color: var(--muted, var(--ink));
      font-size: 14px;
    }
    .transfer-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow: auto;
      /* Top: room for the field's focus ring. */
      padding: 4px 20px 0;
    }
    .transfer-filter input {
      box-sizing: border-box;
      width: 100%;
      min-height: 46px;
      padding: 0 16px;
      border: 1px solid transparent;
      border-radius: 23px;
      color: var(--ink);
      background: var(--field);
      font: inherit;
      font-size: 16px;
    }
    .transfer-count {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 10px;
      margin: 8px 0 4px;
      font-size: 14px;
    }
    .transfer-reset {
      margin-inline-start: auto;
      border: 0;
      color: var(--accent-strong, var(--accent));
    }
    .transfer-list,
    .transfer-summary {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .transfer-target {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 48px;
      border-bottom: 1px solid var(--line, var(--border));
      cursor: pointer;
    }
    .transfer-target input {
      flex: none;
      width: 22px;
      height: 22px;
      accent-color: var(--accent);
    }
    .transfer-name {
      flex: 1 1 auto;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .transfer-badge {
      flex: none;
      padding: 1px 7px;
      border-radius: 999px;
      background: var(--accent-soft);
      font-size: 12px;
    }
    .transfer-empty {
      padding: 14px 0;
      color: var(--muted, var(--ink));
    }
    .transfer-summary li {
      margin: 10px 0;
      line-height: 1.4;
    }
    .transfer-warning {
      color: var(--danger);
    }
    .transfer-progress {
      margin: 12px 0;
      line-height: 1.4;
    }
    .transfer-actions {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      padding: 12px 20px max(16px, env(safe-area-inset-bottom));
      border-top: 1px solid var(--line, var(--border));
    }
    .transfer-primary {
      border-color: var(--accent);
      color: var(--on-accent, #fff);
      background: var(--accent);
      font-weight: 600;
    }
    button.transfer-primary:hover:not(:disabled),
    button.transfer-primary:active:not(:disabled) {
      color: var(--on-accent, #fff);
      background: var(--accent);
    }
    /* In the flow below the chat, whose background reaches into the page
       padding (--page-b): never over the composer. */
    .transfer-pending {
      position: relative;
      margin-top: calc(var(--page-b, 0px) + 8px);
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 6px 8px 6px 14px;
      border: 1px solid var(--border);
      border-radius: 12px;
      color: var(--ink);
      background: var(--paper);
      box-shadow: var(--shadow-overlay);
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
export class ItemTransferDialog {
  protected readonly i18n = inject(I18n);
  protected readonly state = inject(ItemTransferState);
  private readonly session = inject(SessionState);
  private readonly nav = inject(StreamNav);
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');
  /** Opens the dialog whenever the host increments it (deferred loading). */
  readonly openRequest = input(0);
  /** Frozen selection of the request; read once per open. */
  readonly start = input<TransferStart | null>(null);
  /** The dialog closed; `true` after a confirmed transfer. */
  readonly dismissed = output<boolean>();

  protected readonly shown = signal(false);
  protected readonly countText = computed(() => {
    if (this.state.context()?.kind === 'recovery')
      return this.i18n.t('streams.transfer.countRecovery');
    const count = this.start()?.entryIds.length ?? 0;
    return count === 1
      ? this.i18n.t('streams.transfer.entryOne')
      : this.i18n.t('streams.transfer.entryOther', { count });
  });
  protected readonly hiddenChosen = computed(() => {
    const visible = new Set(
      this.state.shown().map((target) => target.streamId),
    );
    return [...this.state.chosen()].filter((id) => !visible.has(id)).length;
  });
  protected readonly summary = computed(() => {
    const start = this.start();
    if (!start) return [];
    return transferSummary(
      {
        sourceName: start.sourceName,
        entryCount: start.entryIds.length,
        targets: this.state.chosenTargets().map((target) => ({
          name: this.label(target.streamId),
          source: target.streamId === start.sourceStreamId,
        })),
        withDue: start.withDue,
        withImages: this.state.withImages(),
      },
      this.i18n.language(),
    );
  });
  protected readonly liveText = computed(() => {
    const phase = this.state.phase();
    if (phase === 'choosing')
      return this.i18n.t('streams.transfer.liveShownChosen', {
        shown: this.state.shown().length,
        chosen: this.state.chosen().size,
      });
    if (phase === 'confirming')
      return this.i18n.t('streams.transfer.pleaseConfirm');
    return this.state.message();
  });

  constructor() {
    effect(() => {
      if (!this.session.account()) untracked(() => this.forceClose());
    });
    afterRenderEffect(() => {
      if (this.openRequest() > 0) untracked(() => this.open());
    });
  }

  protected label(streamId: string): string {
    const all = this.state.targets();
    const target = all.find((candidate) => candidate.streamId === streamId);
    return target ? targetLabel(target, all, this.i18n.language()) : streamId;
  }

  private open(): void {
    const start = this.start();
    const dialog = this.dialog().nativeElement;
    if (!start || dialog.open) return;
    showModalDialog(dialog);
    this.shown.set(true);
    this.nav.openLayer('transfer', () => this.backPressed());
    this.title().nativeElement.focus({ preventScroll: true });
    // An unclear earlier transfer is shown again, never replaced.
    if (!this.state.unsettled()) void this.state.start(start);
  }

  /** Reopens the unclear transfer from the status line. */
  protected reopen(): void {
    const dialog = this.dialog().nativeElement;
    showModalDialog(dialog);
    this.shown.set(true);
    this.nav.openLayer('transfer', () => this.backPressed());
    this.title().nativeElement.focus({ preventScroll: true });
  }

  /** Back already removed the layer: running work keeps the dialog. */
  private backPressed(): void {
    if (this.state.running()) {
      this.nav.openLayer('transfer', () => this.backPressed());
      return;
    }
    this.close();
  }

  protected cancelRequest(event: Event): void {
    // Escape during prepare/commit: nothing to cancel any more.
    if (this.state.running()) event.preventDefault();
  }

  protected close(): void {
    if (this.state.running()) return;
    closeModalDialog(this.dialog().nativeElement);
    this.closed();
  }

  protected async reload(): Promise<void> {
    this.close();
    await this.state.reload();
  }

  /** Logout/account switch: the dialog goes away whatever it showed. */
  private forceClose(): void {
    if (!this.shown()) return;
    closeModalDialog(this.dialog().nativeElement);
    this.closed();
  }

  /** Every way of closing ends here (Escape: the native close event). */
  protected closed(): void {
    if (!this.shown()) return;
    this.shown.set(false);
    this.nav.closeLayer('transfer');
    const done = this.state.phase() === 'done';
    this.state.dismiss();
    this.dismissed.emit(done);
  }
}
