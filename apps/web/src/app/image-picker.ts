import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
  type OnInit,
} from '@angular/core';
import { EntryImageStore } from './entry-image-store';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';
import { ImageUploadBatch } from './image-upload';
import { prepareImage } from './image-resize';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';
import { closeModalDialog, showModalDialog } from './modal-dialog';

let instances = 0;

@Component({
  selector: 'app-image-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      [attr.aria-label]="i18n.t('editor.imagePickerDialog')"
      aria-labelledby="image-picker-title"
      (cancel)="cancel($event)"
      (pointerdown)="$event.stopPropagation()"
      (click)="$event.stopPropagation()"
      (keydown)="$event.stopPropagation()"
    >
      <header>
        <h2 id="image-picker-title">{{ i18n.t('editor.imagePickerTitle') }}</h2>
        <button
          type="button"
          class="icon"
          [attr.aria-label]="i18n.t('editor.imagePickerClose')"
          [disabled]="preparing()"
          (click)="close()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </header>
      <div class="body">
        <p class="count">
          {{
            i18n.t('editor.imagesSelectedCount', {
              count: files().length,
              available: available(),
            })
          }}
        </p>
        <div class="sources">
          <input
            #gallery
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp"
            multiple
            [disabled]="disabled() || files().length >= available()"
            (change)="choose($event)"
          />
          <button
            type="button"
            [disabled]="disabled() || files().length >= available()"
            (click)="gallery.click()"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
              <circle cx="9" cy="10" r="1.8" />
              <path d="m4 17 5-5 4 4 2.5-2.5L20 17" />
            </svg>
            {{ i18n.t('editor.gallery') }}
          </button>
          <input
            #camera
            type="file"
            hidden
            accept="image/*"
            capture="environment"
            [disabled]="disabled() || files().length >= available()"
            (change)="choose($event)"
          />
          <button
            type="button"
            [disabled]="disabled() || files().length >= available()"
            (click)="camera.click()"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.3l1.5-2h5.4l1.5 2h2.3A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"
              />
              <circle cx="12" cy="12.5" r="3.5" />
            </svg>
            {{ i18n.t('editor.takePhoto') }}
          </button>
        </div>
        <div class="previews">
          @for (file of files(); track file.id; let i = $index) {
            <figure>
              <img
                [src]="file.preview"
                [alt]="i18n.t('editor.imagePreviewAlt')"
              />
              <span hidden [id]="positionId + i">{{
                i18n.t('editor.imagePosition', {
                  position: i + 1,
                  total: files().length,
                })
              }}</span>
              <!-- #293: round red „−“ on the preview's top-right corner. -->
              <button
                type="button"
                class="remove"
                [attr.aria-label]="i18n.t('editor.imageRemove')"
                [attr.aria-describedby]="positionId + i"
                [disabled]="disabled()"
                (click)="remove(file.id)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 12h10" />
                </svg>
              </button>
            </figure>
          }
        </div>
        <p role="status">{{ message() }}</p>
      </div>
      <footer>
        <button
          type="button"
          class="primary"
          [disabled]="disabled() || !files().length"
          (click)="confirm()"
        >
          {{
            entryId()
              ? i18n.t('editor.confirmSave')
              : i18n.t('editor.confirmApply')
          }}
        </button>
      </footer>
    </dialog>
  `,
  styleUrls: ['./image-picker.css', './image-remove.css'],
})
export class ImagePicker implements OnInit {
  protected readonly i18n = inject(I18n);
  protected readonly positionId = `picker-image-position-${instances++}-`;
  readonly entryId = input('');
  readonly closed = output<void>();
  protected readonly state = inject(SessionState);
  private readonly nav = inject(StreamNav);
  private readonly store = inject(EntryImageStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly stream = this.state.selected();
  private readonly generation = this.state.sessionGeneration();
  private alive = true;
  private layer = false;
  protected readonly batch = signal<ImageUploadBatch | null>(null);
  protected readonly files = computed(() => this.batch()?.files() ?? []);
  protected readonly message = noticeSignal(this.i18n);
  protected readonly preparing = signal(false);
  protected readonly available = computed(
    () =>
      4 -
      this.store.index().filter((image) => image.entryId === this.entryId())
        .length,
  );
  protected readonly disabled = computed(
    () =>
      this.preparing() ||
      this.state.saving() ||
      !!this.state.uncertain() ||
      !this.state.online() ||
      !this.state.ready() ||
      !!this.state.offlineSince() ||
      this.state.offlineUnconfirmed() ||
      this.state.queueMode() ||
      !!this.state.actionDraft() ||
      (!!this.state.draft() &&
        (this.entryId() !== '' || this.state.draft()?.kind === 'edit')) ||
      this.state.needsReview(),
  );
  ngOnInit(): void {
    try {
      this.batch.set(
        this.state.imageOperations.stage(this.stream, this.entryId()),
      );
    } catch (error) {
      this.message.set(
        error instanceof Error
          ? error.message
          : this.i18n.t('editor.imagePickerUnavailable'),
      );
    }
    this.state.imagesOpen.set(true);
  }
  constructor() {
    afterNextRender(() => {
      if (!this.alive) return;
      const dialog = this.dialog()?.nativeElement;
      if (dialog) showModalDialog(dialog);
      this.layer = true;
      this.nav.openLayer('picker', () => this.close(true));
      this.host.nativeElement
        .querySelector<HTMLElement>('.sources button')
        ?.focus({ preventScroll: true });
    });
    inject(DestroyRef).onDestroy(() => {
      this.alive = false;
      if (this.layer) this.nav.closeLayer('picker');
      this.state.imagesOpen.set(false);
      // Selection and running operations belong to the root owner, not this modal.
    });
  }
  private current(): boolean {
    return (
      this.alive &&
      this.generation === this.state.sessionGeneration() &&
      this.stream === this.state.selected()
    );
  }
  protected async choose(event: Event): Promise<void> {
    if (!(event.target instanceof HTMLInputElement)) return;
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (this.disabled() || !this.current() || !files.length) return;
    const batch = this.batch();
    if (!batch) return;
    if (files.length + batch.files().length > this.available()) {
      this.message.set(this.i18n.t('editor.maxFourImagesPickFewer'));
      return;
    }
    if (!this.entryId() && !this.state.draft()) {
      // The modal owns imagesOpen, so beginCreate's normal gate is bypassed only
      // via the explicit local composer helper (no server write here).
      this.state.beginImageCaption();
    }
    this.preparing.set(true);
    this.message.set(this.i18n.t('editor.imagesPreparing'));
    try {
      for (const file of files) {
        const blob = await prepareImage(file, this.i18n.language());
        if (!this.current()) return;
        if (!this.state.imageOperations.addPrepared(batch, blob)) {
          this.message.set(this.state.imageOperations.notice());
          return;
        }
      }
      // #293: success needs no message.
      this.message.set('');
    } catch (error) {
      if (this.current())
        this.message.set(
          error instanceof Error
            ? error.message
            : this.i18n.t('editor.imagePrepareFailed'),
        );
    } finally {
      if (this.current()) {
        this.preparing.set(false);
        if (!this.entryId())
          this.state.composerImagesPending.set(batch.files().length > 0);
      }
    }
  }
  protected remove(id: string): void {
    if (this.disabled()) return;
    this.batch()?.remove(id);
    if (!this.entryId())
      this.state.composerImagesPending.set(this.files().length > 0);
    this.message.set('');
  }
  protected confirm(): void {
    if (this.disabled()) return;
    if (
      this.entryId() &&
      !this.state.imageOperations.start(this.stream, {
        kind: 'attach',
        entryId: this.entryId(),
        imageId: '',
      })
    ) {
      this.message.set(
        this.state.imageOperations.notice() ||
          this.i18n.t('editor.imagesStillOpen'),
      );
      return;
    }
    this.close();
  }
  protected cancel(event: Event): void {
    // A native file picker's cancellation must not close its containing modal.
    if (event.target !== this.dialog()?.nativeElement) return;
    event.preventDefault();
    this.close();
  }
  protected close(byBack = false): void {
    if (!this.alive) return;
    if (this.preparing()) {
      this.message.set(this.i18n.t('editor.imagesStillPreparing'));
      if (byBack) this.nav.openLayer('picker', () => this.close(true));
      return;
    }
    // #286 AC3: closing (×, Back, Escape) applies the current selection.
    if (!this.entryId())
      this.state.composerImagesPending.set(this.files().length > 0);
    const dialog = this.dialog()?.nativeElement;
    if (dialog) closeModalDialog(dialog);
    this.closed.emit();
  }
}
