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
import { ImageUploadBatch } from './image-upload';
import { prepareImage } from './image-resize';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';
import { closeModalDialog, showModalDialog } from './modal-dialog';

@Component({
  selector: 'app-image-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      aria-label="Bildauswahl"
      aria-labelledby="image-picker-title"
      (cancel)="cancel($event)"
      (pointerdown)="$event.stopPropagation()"
      (click)="$event.stopPropagation()"
      (keydown)="$event.stopPropagation()"
    >
      <header>
        <h2 id="image-picker-title">Bilder auswählen</h2>
        <button
          type="button"
          class="icon"
          aria-label="Bildauswahl schließen"
          [disabled]="preparing()"
          (click)="close()"
        >
          ×
        </button>
      </header>
      <div class="body">
        <p>Bis zu vier JPEG/PNG/WebP · vor Upload auf 2048 px verkleinert.</p>
        <p class="count">
          {{ files().length }} / {{ available() }} Bilder ausgewählt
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
            ▧ Galerie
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
            ◉ Foto aufnehmen
          </button>
        </div>
        <p class="hint">
          Systemkamera oder Dateiauswahl, je nach Browser. Abbrechen ändert
          nichts.
        </p>
        <div class="previews">
          @for (file of files(); track file.id) {
            <figure>
              <img [src]="file.preview" alt="Bildvorschau" />
              <button
                type="button"
                class="remove icon"
                aria-label="Bild aus Auswahl entfernen"
                [disabled]="disabled()"
                (click)="remove(file.id)"
              >
                ×
              </button>
            </figure>
          }
        </div>
        <p role="status">{{ message() }}</p>
        <p class="hint">
          {{
            entryId()
              ? 'Speichern startet die Übertragung. Danach kannst du die App weiter bedienen.'
              : 'Die Auswahl bleibt lokal. Erst Posten im Eingabefeld startet die Übertragung.'
          }}
        </p>
      </div>
      <footer>
        <button type="button" [disabled]="preparing()" (click)="close()">
          Auswahl behalten und schließen
        </button>
        <button
          type="button"
          class="primary"
          [disabled]="disabled() || !files().length"
          (click)="confirm()"
        >
          {{ entryId() ? 'Speichern' : 'Übernehmen' }}
        </button>
      </footer>
    </dialog>
  `,
  styleUrl: './image-picker.css',
})
export class ImagePicker implements OnInit {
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
  protected readonly message = signal('');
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
        error instanceof Error ? error.message : 'Bildauswahl nicht verfügbar.',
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
      this.message.set(
        'Höchstens vier Bilder je Eintrag. Bitte weniger auswählen.',
      );
      return;
    }
    if (!this.entryId() && !this.state.draft()) {
      // The modal owns imagesOpen, so beginCreate's normal gate is bypassed only
      // via the explicit local composer helper (no server write here).
      this.state.beginImageCaption();
    }
    this.preparing.set(true);
    this.message.set('Bilder werden vorbereitet …');
    try {
      for (const file of files) {
        const blob = await prepareImage(file);
        if (!this.current()) return;
        if (!this.state.imageOperations.addPrepared(batch, blob)) {
          this.message.set(this.state.imageOperations.notice());
          return;
        }
      }
      this.message.set('Auswahl bleibt lokal erhalten.');
    } catch (error) {
      if (this.current())
        this.message.set(
          error instanceof Error
            ? error.message
            : 'Bild konnte nicht vorbereitet werden.',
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
    this.message.set('Bild aus lokaler Auswahl entfernt.');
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
          'Für diesen Eintrag ist noch ein Bildvorgang offen. Bitte zuerst klären.',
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
      this.message.set(
        'Bilder werden noch vorbereitet. Die Auswahl bleibt erhalten.',
      );
      if (byBack) this.nav.openLayer('picker', () => this.close(true));
      return;
    }
    const dialog = this.dialog()?.nativeElement;
    if (dialog) closeModalDialog(dialog);
    this.closed.emit();
  }
}
