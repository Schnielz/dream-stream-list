import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  computed,
  inject,
  output,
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
 * ADR-36 §4: naming dialog shared by „+ Neuer Ordner“ (create) and a
 * folder's „Umbenennen“ (rename); online-only, no success message, a short
 * German hint only when the wish was not reached (ADR-36 §2 idempotency /
 * 409 adoption).
 */
@Component({
  selector: 'app-folder-name-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './folder-name-dialog.html',
  styleUrl: './folder-name-dialog.css',
})
export class FolderNameDialog {
  protected readonly i18n = inject(I18n);
  protected readonly session = inject(SessionState);
  private readonly folderState = inject(FolderStateService);
  private readonly changes = inject(ChangeDetectorRef);
  private readonly dialogRef =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly nameMaxLength = CONTRACT_LIMITS.streamName.maxLength;
  protected readonly value = signal('');
  protected readonly pending = signal(false);
  protected readonly notice = noticeSignal(this.i18n);
  private readonly editingId = signal<string | null>(null);

  /**
   * #340: „Ordner löschen“ shows only in rename mode; the parent owns the
   * actual delete (and its confirm), this just emits the folder id.
   */
  readonly deleteRequested = output<string>();
  protected readonly renaming = computed(() => this.editingId() !== null);

  protected readonly title = computed(() =>
    this.editingId()
      ? this.i18n.t('streams.folderName.renameTitle')
      : this.i18n.t('streams.folderName.createTitle'),
  );
  protected readonly submitLabel = computed(() =>
    this.editingId()
      ? this.i18n.t('streams.rename')
      : this.i18n.t('streams.create'),
  );
  protected readonly disabled = computed(
    () => this.pending() || !this.session.streamsEditable(),
  );

  /** Opens for creating a new folder. */
  openCreate(): void {
    this.editingId.set(null);
    this.value.set('');
    this.notice.set('');
    this.show();
  }

  /** Opens pre-filled for renaming an existing folder. */
  openRename(folderId: string, currentName: string): void {
    this.editingId.set(folderId);
    this.value.set(currentName);
    this.notice.set('');
    this.show();
  }

  /**
   * #380: writes the field before it can be typed into; a later render would
   * mix the prefill with input that already arrived.
   */
  private show(): void {
    this.changes.detectChanges();
    showModalDialog(this.dialogRef().nativeElement);
  }

  protected close(): void {
    closeModalDialog(this.dialogRef().nativeElement);
  }

  /** #340: closes first, then hands the delete off to the parent. */
  protected requestDelete(): void {
    const folderId = this.editingId();
    if (!folderId) return;
    this.close();
    this.deleteRequested.emit(folderId);
  }

  protected input(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.value.set(event.target.value);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    const name = this.value().trim();
    const accountId = this.session.account()?.accountId;
    if (!name || !accountId || this.disabled()) return;
    const editingId = this.editingId();
    const folderId = editingId ?? crypto.randomUUID();
    this.pending.set(true);
    this.notice.set('');
    try {
      await this.folderState.putFolder(accountId, folderId, name);
    } catch {
      this.pending.set(false);
      this.notice.set(this.i18n.t('streams.noConnection'));
      return;
    }
    this.pending.set(false);
    if (this.folderState.lastMutationUnfulfilled()) {
      this.notice.set(
        editingId
          ? this.i18n.t('streams.folderName.renameFailed')
          : this.i18n.t('streams.createFailed'),
      );
      return;
    }
    this.close();
  }
}
