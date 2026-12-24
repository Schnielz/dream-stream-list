import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CONTRACT_LIMITS } from '@dream-stream/contracts';
import { closeModalDialog, showModalDialog } from './modal-dialog';
import { FolderStateService } from './folder-state';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/**
 * ADR-36 §4: „In Ordner verschieben …“ — keyboard/screen-reader path to
 * assign a stream (offers every folder, „Ohne Ordner“ and „Neuer Ordner
 * …“, which creates and assigns in one step). Online-only; a short German
 * hint only when the wish was not reached.
 */
@Component({
  selector: 'app-folder-move-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folder-move-dialog.html',
  styleUrl: './folder-move-dialog.css',
})
export class FolderMoveDialog {
  protected readonly i18n = inject(I18n);
  protected readonly session = inject(SessionState);
  protected readonly folderState = inject(FolderStateService);
  private readonly dialogRef =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly nameMaxLength = CONTRACT_LIMITS.streamName.maxLength;
  protected readonly streamName = signal('');
  protected readonly currentFolderId = signal<string | null>(null);
  protected readonly creatingNew = signal(false);
  protected readonly newName = signal('');
  protected readonly pending = signal(false);
  protected readonly notice = noticeSignal(this.i18n);
  private streamId = '';

  protected readonly disabled = computed(
    () => this.pending() || !this.session.streamsEditable(),
  );
  /** Alphabetical, so the list order does not jump when activity changes. */
  protected readonly folders = computed(() =>
    [...this.folderState.folders()].sort((a, b) =>
      a.name.localeCompare(b.name, this.i18n.locale()),
    ),
  );

  open(
    streamId: string,
    streamName: string,
    currentFolderId: string | null,
  ): void {
    this.streamId = streamId;
    this.streamName.set(streamName);
    this.currentFolderId.set(currentFolderId);
    this.creatingNew.set(false);
    this.newName.set('');
    this.notice.set('');
    showModalDialog(this.dialogRef().nativeElement);
  }

  protected close(): void {
    closeModalDialog(this.dialogRef().nativeElement);
  }

  protected async choose(folderId: string | null): Promise<void> {
    const accountId = this.session.account()?.accountId;
    if (!accountId || this.disabled() || folderId === this.currentFolderId())
      return;
    this.pending.set(true);
    this.notice.set('');
    try {
      await this.folderState.assign(accountId, this.streamId, folderId);
    } catch {
      this.pending.set(false);
      this.notice.set(this.i18n.t('streams.noConnection'));
      return;
    }
    this.pending.set(false);
    if (this.folderState.lastMutationUnfulfilled()) {
      this.notice.set(this.i18n.t('streams.moveFailed'));
      return;
    }
    this.close();
  }

  protected startNew(): void {
    this.creatingNew.set(true);
    this.newName.set('');
    this.notice.set('');
  }

  protected cancelNew(): void {
    this.creatingNew.set(false);
  }

  protected inputNewName(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.newName.set(event.target.value);
  }

  protected async createAndAssign(event: Event): Promise<void> {
    event.preventDefault();
    const accountId = this.session.account()?.accountId;
    const name = this.newName().trim();
    if (!accountId || !name || this.disabled()) return;
    const folderId = crypto.randomUUID();
    this.pending.set(true);
    this.notice.set('');
    try {
      await this.folderState.putFolder(accountId, folderId, name);
      if (!this.folderState.lastMutationUnfulfilled())
        await this.folderState.assign(accountId, this.streamId, folderId);
    } catch {
      this.pending.set(false);
      this.notice.set(this.i18n.t('streams.noConnection'));
      return;
    }
    this.pending.set(false);
    if (this.folderState.lastMutationUnfulfilled()) {
      this.notice.set(this.i18n.t('streams.createFailed'));
      return;
    }
    this.creatingNew.set(false);
    this.close();
  }
}
