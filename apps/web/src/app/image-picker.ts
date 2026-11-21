import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { EntryImageStore } from './entry-image-store';
import { ImageUploadBatch } from './image-upload';
import { prepareImage } from './image-resize';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';

@Component({
  selector: 'app-image-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: ` <section
    aria-label="Bildauswahl"
    tabindex="-1"
    (pointerdown)="$event.stopPropagation()"
    (click)="$event.stopPropagation()"
  >
    <p>
      Bis zu vier JPEG/PNG/WebP · vor Upload auf 2048 px verkleinert · online
      speichern
    </p>
    <label
      >Bilder auswählen<input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        [disabled]="disabled() || batch.files().length >= available()"
        (change)="choose($event)"
    /></label>
    <div class="previews">
      @for (file of batch.files(); track file.id) {
        <figure>
          <img [src]="file.preview" alt="Ausgewähltes Bild" />
          <figcaption>{{ phaseLabel(file.phase) }}</figcaption>
          <button
            type="button"
            [disabled]="disabled()"
            (click)="remove(file.id)"
          >
            Auswahl entfernen
          </button>
        </figure>
      }
    </div>
    <p role="status">{{ message() || batch.message() }}</p>
    @if (batch.files().length) {
      <button type="button" [disabled]="disabled()" (click)="send()">
        Uploads senden
      </button>
      @if (unclear()) {
        <button type="button" [disabled]="disabled()" (click)="check()">
          Uploads prüfen
        </button>
      }
      @if (missing()) {
        <button type="button" [disabled]="disabled()" (click)="resend()">
          Erneut senden
        </button>
      }
      @if (entryId()) {
        <button
          type="button"
          [disabled]="disabled() || !uploaded()"
          (click)="attach()"
        >
          Bilder am Eintrag speichern
        </button>
      }
    }
    <button
      type="button"
      [disabled]="batch.busy() || state.saving() || !!state.uncertain()"
      (click)="close()"
    >
      Bildauswahl schließen
    </button>
  </section>`,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    section {
      outline: none;
      padding: 0.5rem 0;
      max-height: min(280px, calc(var(--visual-height, 100dvh) * 0.3));
      overflow-y: auto;
    }
    p {
      font-size: 0.85rem;
      margin: 0.4rem 0;
      overflow-wrap: anywhere;
    }
    input {
      display: block;
      max-width: 100%;
    }
    .previews {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.5rem;
    }
    figure {
      margin: 0;
      min-width: 0;
    }
    img {
      width: 100%;
      max-height: 140px;
      object-fit: contain;
    }
    button {
      min-height: 44px;
      max-width: 100%;
      margin: 0.2rem;
    }
  `,
})
export class ImagePicker {
  readonly entryId = input('');
  readonly closed = output<void>();
  protected readonly state = inject(SessionState);
  private readonly nav = inject(StreamNav);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly api = inject(ReadApi);
  private readonly store = inject(EntryImageStore);
  private readonly stream = this.state.selected();
  private readonly generation = this.state.sessionGeneration();
  private alive = true;
  protected readonly message = signal('');
  protected readonly preparing = signal(false);
  protected readonly batch = new ImageUploadBatch({
    put: (id, blob) => this.api.uploadImage(this.stream, id, blob),
    check: async (id) => {
      await this.api.imageBlob(this.stream, id, 'thumb');
    },
    rejected: (error) =>
      error instanceof ApiFailure &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408,
    conflict: (error) => error instanceof ApiFailure && error.status === 409,
    absent: (error) => error instanceof ApiFailure && error.status === 404,
  });
  protected readonly available = computed(
    () =>
      4 -
      this.store.index().filter((image) => image.entryId === this.entryId())
        .length,
  );
  protected readonly unclear = computed(() =>
    this.batch.files().some((file) => file.phase === 'unclear'),
  );
  protected readonly missing = computed(() =>
    this.batch.files().some((file) => file.phase === 'missing'),
  );
  protected readonly uploaded = computed(
    () =>
      this.batch.files().length > 0 &&
      this.batch.files().every((file) => file.phase === 'uploaded'),
  );
  protected readonly disabled = computed(
    () =>
      this.preparing() ||
      this.batch.busy() ||
      this.state.saving() ||
      !!this.state.uncertain() ||
      !this.state.online() ||
      !this.state.ready() ||
      !!this.state.offlineSince() ||
      this.state.offlineUnconfirmed() ||
      this.state.queueMode() ||
      !!this.state.actionDraft() ||
      (!this.entryId() &&
        (this.state.draft()?.kind === 'edit' || this.state.imagesOpen())) ||
      this.state.needsReview(),
  );
  constructor() {
    effect(() => {
      const files = this.batch.files();
      const preparing = this.preparing();
      const entry = this.entryId();
      untracked(() => {
        if (!entry) {
          this.state.composerImageIds.set(
            files
              .filter((file) => file.phase === 'uploaded')
              .map((file) => file.id),
          );
          this.state.composerImagesPending.set(
            preparing || files.some((file) => file.phase !== 'uploaded'),
          );
          this.state.composerImagesNext.set(
            files.some((file) => file.phase === 'unclear')
              ? 'check'
              : files.some((file) => file.phase === 'missing')
                ? 'resend'
                : 'send',
          );
        }
      });
    });
    effect(() => {
      const account = this.state.account();
      const draft = this.state.draft();
      const index = this.store.index();
      untracked(() => {
        if (!account || !this.current()) {
          this.batch.clear();
          return;
        }
        if (!this.entryId() && !draft) this.batch.clear();
        if (this.entryId())
          for (const file of this.batch.files())
            if (
              index.some(
                (image) =>
                  image.entryId === this.entryId() && image.imageId === file.id,
              )
            )
              this.batch.remove(file.id);
      });
    });
    effect(() => {
      if (this.entryId()) this.state.imagesOpen.set(true);
    });
    // AC6: the deferred picker takes the focus once rendered (menu, details
    // and dialog hand-over otherwise leave it on the body or the row).
    afterNextRender(() => this.focusStart());
    // A row picker is a back layer: Back closes it instead of hitting the
    // stream's switch lock (imagesOpen). The composer picker is no lock.
    let layer = false;
    afterNextRender(() => {
      if (!this.entryId() || !this.alive) return;
      layer = true;
      this.nav.openLayer('picker', () => this.backClose());
    });
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (this.batch.files().length) event.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    inject(DestroyRef).onDestroy(() => {
      this.alive = false;
      this.batch.clear();
      if (layer) this.nav.closeLayer('picker');
      if (this.entryId()) this.state.imagesOpen.set(false);
      else {
        this.state.composerImageIds.set([]);
        this.state.composerImagesPending.set(false);
        this.state.composerImagesNext.set('send');
      }
      window.removeEventListener('beforeunload', beforeUnload);
    });
  }
  private current(): boolean {
    return (
      this.alive &&
      this.generation === this.state.sessionGeneration() &&
      this.stream === this.state.selected()
    );
  }
  protected phaseLabel(phase: string): string {
    return phase === 'uploaded'
      ? 'Hochgeladen (noch nicht gespeichert)'
      : phase === 'unclear'
        ? 'Ausgang unklar – prüfen'
        : phase === 'missing'
          ? 'Nicht angekommen – erneut senden'
          : phase === 'rejected'
            ? 'Abgelehnt – Datei erhalten'
            : 'Ausgewählt';
  }
  protected async choose(event: Event): Promise<void> {
    if (!(event.target instanceof HTMLInputElement)) return;
    const files = Array.from(event.target.files ?? []);
    // Always reset, so the same file can be chosen again after any outcome.
    event.target.value = '';
    if (this.disabled() || !files.length) return;
    if (files.length + this.batch.files().length > this.available()) {
      this.message.set(
        'Höchstens vier Bilder je Eintrag. Bitte weniger auswählen.',
      );
      return;
    }
    if (!this.entryId() && !this.state.draft()) {
      this.state.beginCreate('item');
      this.state.setDraftText(
        `Bild vom ${new Intl.DateTimeFormat('de-DE').format(new Date())}`,
        'image-caption',
      );
    }
    this.preparing.set(true);
    this.message.set('Bilder werden vorbereitet …');
    try {
      for (const file of files) {
        const blob = await prepareImage(file);
        if (!this.current()) return;
        this.batch.add(blob);
      }
      this.message.set(
        'Auswahl erhalten. „Uploads senden“ lädt die Bilder hoch; erst Speichern hängt sie an.',
      );
    } catch (error) {
      if (this.current())
        this.message.set(
          error instanceof Error
            ? error.message
            : 'Bild konnte nicht vorbereitet werden.',
        );
    } finally {
      if (this.current()) this.preparing.set(false);
    }
  }
  protected remove(id: string): void {
    if (this.disabled()) return;
    this.batch.remove(id);
    this.message.set(
      'Auswahl entfernt. Bereits hochgeladene, nicht angehängte Bilder verfallen nach 24 Stunden.',
    );
  }
  protected async send(): Promise<void> {
    await this.run(() => this.batch.send(), UNCLEAR_SEND);
  }
  protected async resend(): Promise<void> {
    await this.run(() => this.batch.resend(), UNCLEAR_SEND);
  }
  protected async check(): Promise<void> {
    await this.run(
      () => this.batch.check(),
      'Prüfen gerade nicht möglich (Bildspeicher nicht erreichbar). Später erneut „Uploads prüfen“; Dateien bleiben erhalten.',
    );
  }
  private async run(
    work: () => Promise<void>,
    fallback: string,
  ): Promise<void> {
    if (this.disabled() || !this.current()) return;
    this.state.saving.set(true);
    this.message.set('');
    try {
      await work();
    } catch (error) {
      if (!this.current()) return;
      const status = error instanceof ApiFailure ? error.status : 0;
      const messages: Record<number, string> = {
        409: 'Bild-ID oder Kontingent abgelehnt. „Uploads senden“ versucht es mit neuer Kennung; Auswahl bleibt erhalten.',
        413: 'Bild zu groß (höchstens 10 MB beim Upload).',
        415: 'Nur JPEG, PNG oder WebP sind erlaubt.',
        422: 'Bild ungültig oder zu groß (höchstens 24 Megapixel).',
        429: 'Zu viele Uploads. Bitte später bewusst erneut versuchen.',
      };
      this.message.set(messages[status] ?? fallback);
      if (status === 401) this.state.rejectSession(this.generation);
    } finally {
      if (this.current()) this.state.saving.set(false);
    }
  }
  protected async attach(): Promise<void> {
    if (this.disabled() || !this.uploaded() || !this.current()) return;
    for (const file of this.batch.files()) {
      const ok = await this.state.writeImages({
        kind: 'attach',
        entryId: this.entryId(),
        imageId: file.id,
      });
      if (!this.current()) return;
      if (!ok) {
        this.message.set(
          'Nicht alle Bilder bestätigt. Dateien bleiben erhalten; Ergebnis beziehungsweise aktuellen Stand prüfen.',
        );
        return;
      }
      this.batch.remove(file.id);
    }
    await this.store.loadIndex();
    this.message.set('Bilder gespeichert – vom Server bestätigt.');
  }
  protected close(): void {
    if (!this.confirmDiscard()) return;
    this.closed.emit();
  }
  private confirmDiscard(): boolean {
    return (
      !this.batch.files().length ||
      window.confirm(
        'Nicht gespeicherte Bildauswahl verwerfen? Hochgeladene Bilder verfallen nach 24 Stunden.',
      )
    );
  }
  /**
   * Back removed the picker's history entry. A running upload/write or a
   * refused discard keeps the picker open with a new entry.
   */
  private backClose(): void {
    if (!this.alive) return;
    const busy =
      this.batch.busy() || this.state.saving() || !!this.state.uncertain();
    if (busy || !this.confirmDiscard()) {
      if (busy)
        this.message.set(
          'Erst Upload/Speichern abwarten, dann Bildauswahl schließen.',
        );
      this.nav.openLayer('picker', () => this.backClose());
      return;
    }
    this.closed.emit();
  }
  private focusStart(): void {
    if (!this.alive) return;
    const root = this.host.nativeElement;
    const target =
      [
        ...root.querySelectorAll<HTMLElement>('input[type="file"], button'),
      ].find((control) => !control.matches(':disabled')) ??
      root.querySelector<HTMLElement>('section');
    target?.focus({ preventScroll: true });
  }
}

const UNCLEAR_SEND =
  'Upload-Ausgang unklar / Bildspeicher gerade nicht verfügbar. „Uploads prüfen“ statt erneut senden. Dateien bleiben erhalten.';
