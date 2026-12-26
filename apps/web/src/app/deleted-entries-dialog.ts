import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  afterRenderEffect,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  isDeletedEntriesResponse,
  isRestoreEntryResponse,
  stripMarkdown,
  type DeletedEntry,
} from '@dream-stream/contracts';
import { closeModalDialog, showModalDialog } from './modal-dialog';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/**
 * ADR-42 (#189): „Gelöschte Einträge“ of the open stream, a sub-dialog of
 * „Stream bearbeiten“ like the icon dialog, loaded on first use.
 */
@Component({
  selector: 'app-deleted-entries-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './deleted-entries-dialog.html',
  styleUrl: './deleted-entries-dialog.css',
})
export class DeletedEntriesDialog {
  protected readonly i18n = inject(I18n);
  private readonly session = inject(SessionState);
  private readonly api = inject(ReadApi);
  private readonly injector = inject(Injector);
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');
  /** Opens the dialog whenever the host increments it (deferred loading). */
  readonly openRequest = input(0);
  /** The dialog closed (any way); the host puts the focus back. */
  readonly dismissed = output<void>();

  protected readonly state = signal<'loading' | 'error' | 'ready'>('loading');
  protected readonly entries = signal<readonly DeletedEntry[]>([]);
  protected readonly truncated = signal(false);
  /** Entry IDs whose restore is running. */
  protected readonly pending = signal<ReadonlySet<string>>(new Set());
  protected readonly notice = noticeSignal(this.i18n);
  private readonly streamId = signal('');
  private openSequence = 0;
  private loadSequence = 0;
  private shown = false;

  constructor() {
    // Never show one account's or stream's deletions under another.
    effect(() => {
      const streamId = this.streamId();
      if (
        !this.session.account() ||
        (streamId && this.session.selected() !== streamId)
      )
        untracked(() => this.close());
    });
    afterRenderEffect(() => {
      if (this.openRequest() > 0) untracked(() => this.open());
    });
  }

  open(): void {
    const dialog = this.dialog().nativeElement;
    if (dialog.open) return;
    this.openSequence++;
    this.streamId.set(this.session.selected());
    this.entries.set([]);
    this.truncated.set(false);
    this.pending.set(new Set());
    this.notice.set('');
    showModalDialog(dialog);
    this.shown = true;
    this.title().nativeElement.focus({ preventScroll: true });
    void this.load();
  }

  protected close(): void {
    closeModalDialog(this.dialog().nativeElement);
    this.closed();
  }

  /** Every way of closing ends here (Escape: the native close event). */
  protected closed(): void {
    if (!this.shown) return;
    this.shown = false;
    this.dismissed.emit();
  }

  protected plain(entry: DeletedEntry): string {
    return stripMarkdown(entry.text);
  }

  protected time(entry: DeletedEntry): string {
    return new Date(entry.deletedAt).toLocaleString(this.i18n.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  /** Account, session and stream an answer belongs to. */
  private identity(): string | null {
    const account = this.session.account();
    return account
      ? `${account.accountId}:${account.authenticationGeneration}:${this.session.sessionGeneration()}:${this.session.selected()}`
      : null;
  }

  protected async load(): Promise<void> {
    const identity = this.identity();
    const generation = this.session.sessionGeneration();
    const sequence = ++this.loadSequence;
    const current = () =>
      this.identity() === identity && sequence === this.loadSequence;
    this.state.set('loading');
    try {
      const answer = await this.api.deletedEntries(this.streamId());
      if (!current()) return;
      if (!isDeletedEntriesResponse(answer)) throw new Error('Invalid list');
      this.entries.set(answer.entries);
      this.truncated.set(answer.truncated);
      this.state.set('ready');
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiFailure && error.status === 401)
        this.session.rejectSession(generation);
      else this.state.set('error');
    }
  }

  protected async restore(entry: DeletedEntry): Promise<void> {
    const { entryId, deletedAt } = entry;
    if (this.pending().has(entryId)) return;
    const identity = this.identity();
    const generation = this.session.sessionGeneration();
    const opened = this.openSequence;
    // A reopened dialog has its own list and pending rows.
    const sameDialog = () => opened === this.openSequence;
    this.setPending(entryId, true);
    this.notice.set('');
    try {
      const answer = await this.api.restoreDeletedEntry(this.streamId(), {
        entryId,
        deletedAt,
      });
      if (this.identity() !== identity) return;
      if (!isRestoreEntryResponse(answer) || answer.entryId !== entryId)
        throw new Error('Unidentified restore');
      if (sameDialog()) this.removeRow(entryId);
      await this.session.refreshAfterRestore();
    } catch (error) {
      if (this.identity() !== identity) return;
      if (error instanceof ApiFailure && error.status === 401) {
        this.session.rejectSession(generation);
        return;
      }
      if (!sameDialog()) return;
      this.setPending(entryId, false);
      if (error instanceof ApiFailure && error.status === 409) {
        this.notice.set(this.i18n.t('streams.deleted.gone'));
        this.title().nativeElement.focus({ preventScroll: true });
        await this.load();
      } else this.notice.set(this.i18n.t('streams.deleted.restoreFailed'));
    }
  }

  private setPending(entryId: string, running: boolean): void {
    this.pending.update((ids) => {
      const next = new Set(ids);
      if (running) next.add(entryId);
      else next.delete(entryId);
      return next;
    });
  }

  /** Drops the restored row; focus goes to the next row, else the title. */
  private removeRow(entryId: string): void {
    const index = this.entries().findIndex((e) => e.entryId === entryId);
    this.setPending(entryId, false);
    if (index < 0) return;
    this.entries.update((list) => list.filter((e) => e.entryId !== entryId));
    afterNextRender(
      () => {
        const next =
          this.list()?.nativeElement.querySelectorAll<HTMLButtonElement>(
            'button.restore',
          )[index];
        (next ?? this.title().nativeElement).focus();
      },
      { injector: this.injector },
    );
  }
}
