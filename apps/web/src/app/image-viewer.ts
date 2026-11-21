import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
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
import type { ImageIndexEntry } from '@dream-stream/contracts';
import { EntryImageStore, imageReadError } from './entry-image-store';
import { SessionState } from './session-state';
import { StreamNav } from './stream-nav';

@Component({
  selector: 'app-image-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<dialog
    #dialog
    aria-label="Bildansicht"
    (cancel)="$event.preventDefault(); $event.stopPropagation(); close()"
    (click)="$event.stopPropagation()"
    (pointerdown)="$event.stopPropagation()"
    (keydown)="key($event)"
  >
    <header>
      <strong>{{ text() }}</strong
      ><button type="button" autofocus (click)="close()">
        Bildansicht schließen
      </button>
    </header>
    <div
      class="picture"
      (touchstart)="touchStart($event)"
      (touchend)="touchEnd($event)"
    >
      @if (url()) {
        <img [src]="url()" [alt]="text()" />
      } @else {
        <p role="status">{{ error() || 'Bild wird geladen …' }}</p>
      }
    </div>
    <footer>
      <button type="button" [disabled]="position() === 0" (click)="move(-1)">
        Vorheriges Bild
      </button>
      <span>{{ position() + 1 }} / {{ images().length }}</span>
      <button
        type="button"
        [disabled]="position() >= images().length - 1"
        (click)="move(1)"
      >
        Nächstes Bild
      </button>
      @if (error()) {
        <button type="button" (click)="load()">Bild erneut laden</button>
      }
      <button
        type="button"
        [disabled]="
          state.saving() ||
          !!state.uncertain() ||
          !state.ready() ||
          !state.online() ||
          state.queueMode() ||
          state.offlineUnconfirmed() ||
          !!state.offlineSince() ||
          !!state.actionDraft() ||
          !!state.draft() ||
          state.needsReview()
        "
        (click)="remove()"
      >
        Bild entfernen
      </button>
    </footer>
    <p role="status">
      {{
        state.uncertain()
          ? 'Ausgang unklar. Ansicht schließen und Ergebnis aufklären.'
          : state.writeMessage()
      }}
    </p>
  </dialog>`,
  styles: `
    dialog {
      color: var(--ink);
      background: var(--surface, Canvas);
      border: 1px solid var(--border);
      border-radius: 16px;
      width: min(1100px, calc(100vw - 24px));
      max-width: calc(100vw - 24px);
      max-height: calc(100dvh - 24px);
      padding: 12px;
      box-sizing: border-box;
    }
    dialog::backdrop {
      background: #000b;
    }
    header,
    footer {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    header strong {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    button {
      min-height: 44px;
      max-width: 100%;
    }
    .picture {
      display: grid;
      place-items: center;
      min-height: 100px;
    }
    img {
      max-width: 100%;
      max-height: 65dvh;
      object-fit: contain;
    }
  `,
})
export class ImageViewer {
  readonly images = input.required<readonly ImageIndexEntry[]>();
  readonly initial = input.required<string>();
  readonly text = input.required<string>();
  readonly closed = output<void>();
  protected readonly state = inject(SessionState);
  private readonly store = inject(EntryImageStore);
  private readonly nav = inject(StreamNav);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly position = signal(0);
  private readonly image = computed(() => this.images()[this.position()]);
  protected readonly url = signal('');
  protected readonly error = signal('');
  private seq = 0;
  private opened = false;
  private alive = true;
  private x = 0;
  private release = () => {};
  constructor() {
    effect(() => {
      const images = this.images();
      const initial = this.initial();
      untracked(() => {
        if (!this.opened)
          this.position.set(
            Math.max(
              0,
              images.findIndex((image) => image.imageId === initial),
            ),
          );
      });
    });
    effect(() => {
      this.image();
      untracked(() => void this.load());
    });
    afterRenderEffect(() => {
      const element = this.dialog()?.nativeElement;
      if (element && !this.opened) {
        this.opened = true;
        this.release = this.state.holdBackgroundRefresh();
        element.showModal();
        this.nav.openLayer('image', () => this.close());
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.alive = false;
      this.seq++;
      this.revoke();
      this.dialog()?.nativeElement.close();
      if (this.opened) this.nav.closeLayer('image');
      this.release();
    });
  }
  private revoke(): void {
    if (this.url()) URL.revokeObjectURL(this.url());
    this.url.set('');
  }
  protected async load(): Promise<void> {
    const image = this.image();
    const seq = ++this.seq;
    this.revoke();
    this.error.set('');
    if (!image) return;
    try {
      const blob = await this.store.full(image.imageId);
      if (this.alive && seq === this.seq && blob)
        this.url.set(URL.createObjectURL(blob));
    } catch (error) {
      if (this.alive && seq === this.seq) this.error.set(imageReadError(error));
    }
  }
  protected close(): void {
    this.dialog()?.nativeElement.close();
    this.closed.emit();
  }
  protected move(delta: number): void {
    this.position.update((position) =>
      Math.max(0, Math.min(this.images().length - 1, position + delta)),
    );
  }
  protected key(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      this.move(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }
  protected touchStart(event: TouchEvent): void {
    this.x = event.changedTouches[0]?.clientX ?? 0;
  }
  protected touchEnd(event: TouchEvent): void {
    const delta = (event.changedTouches[0]?.clientX ?? this.x) - this.x;
    if (Math.abs(delta) > 60) this.move(delta < 0 ? 1 : -1);
  }
  protected async remove(): Promise<void> {
    const image = this.image();
    if (
      !image ||
      !window.confirm(
        'Bild endgültig vom Eintrag entfernen? Kein Undo für einzelne Bilder.',
      )
    )
      return;
    if (
      await this.state.writeImages({
        kind: 'detach',
        entryId: image.entryId,
        imageId: image.imageId,
      })
    ) {
      await this.store.loadIndex();
      this.close();
    }
  }
}
