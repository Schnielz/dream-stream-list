import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type { Entry } from '@dream-stream/contracts';
import { EntryImageStore } from './entry-image-store';
import { ImagePicker } from './image-picker';
import { ImageViewer } from './image-viewer';
import { SessionState } from './session-state';

@Component({
  selector: 'app-entry-images',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImagePicker, ImageViewer],
  host: { '[style.display]': "images().length || picker() ? 'block' : 'none'" },
  template: `<div
    class="images"
    (pointerdown)="$event.stopPropagation()"
    (click)="$event.stopPropagation()"
    (keydown)="$event.stopPropagation()"
  >
    <div class="grid">
      @for (image of images(); track image.imageId) {
        @let view = store.thumbnail(image.imageId)();
        <button
          type="button"
          class="thumbnail"
          [style.aspect-ratio]="image.width + ' / ' + image.height"
          [attr.aria-label]="'Bild zu ' + entry().content.text + ' öffnen'"
          (click)="open(image.imageId, $event)"
        >
          @if (view?.url) {
            <img [src]="view?.url" [alt]="entry().content.text" />
          } @else {
            <span>{{ view?.error || 'Vorschau wird geladen …' }}</span>
          }
        </button>
        @if (view?.error) {
          <button type="button" (click)="store.retry(image.imageId)">
            Vorschau erneut laden
          </button>
        }
      }
    </div>
    @if (images().length > 0 && images().length < 4 && !picker()) {
      <button
        type="button"
        class="add-image"
        [disabled]="
          !state.ready() ||
          state.queueMode() ||
          !state.online() ||
          state.offlineSince() ||
          state.offlineUnconfirmed() ||
          state.saving() ||
          state.uncertain() ||
          state.draft() ||
          state.actionDraft() ||
          state.imagesOpen() ||
          state.needsReview()
        "
        (click)="picker.set(true)"
      >
        Bild hinzufügen
      </button>
    }
    @if (picker()) {
      @defer (when picker()) {
        <app-image-picker
          [entryId]="entry().entryId"
          (closed)="closePicker()"
        />
      } @error {
        <p>Bildauswahl konnte nicht geladen werden. Bitte App aktualisieren.</p>
      }
    }
    @if (viewing(); as id) {
      @defer (when viewing()) {
        <app-image-viewer
          [images]="images()"
          [initial]="id"
          [text]="entry().content.text"
          (closed)="close()"
        />
      } @error {
        <p>Bildansicht konnte nicht geladen werden. Bitte App aktualisieren.</p>
      }
    }
  </div>`,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }
    .thumbnail {
      display: grid;
      place-items: center;
      padding: 0;
      overflow: hidden;
      min-width: 0;
      max-height: 220px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface, Canvas);
      color: inherit;
      cursor: pointer;
    }
    .thumbnail img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .thumbnail span {
      padding: 8px;
      overflow-wrap: anywhere;
    }
    .add-image {
      min-height: 44px;
      font-size: 0.8rem;
      border: 0;
      background: transparent;
      color: inherit;
      cursor: pointer;
    }
    button:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 2px;
    }
  `,
})
export class EntryImages {
  readonly entry = input.required<Entry>();
  readonly requested = input(false);
  readonly closed = output<void>();
  constructor() {
    effect(() => {
      if (this.requested()) this.picker.set(true);
    });
  }
  protected readonly store = inject(EntryImageStore);
  protected readonly state = inject(SessionState);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly images = computed(() =>
    this.store
      .index()
      .filter((image) => image.entryId === this.entry().entryId)
      .sort((a, b) => a.position - b.position),
  );
  protected readonly picker = signal(false);
  protected readonly viewing = signal<string | null>(null);
  private trigger: HTMLElement | null = null;
  protected open(id: string, event: Event): void {
    this.trigger =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.viewing.set(id);
  }
  /**
   * AC6: the closed picker hands the focus back to its row – the grid's
   * „Bild hinzufügen“ when shown, else the row menu – never to the body.
   */
  protected closePicker(): void {
    this.picker.set(false);
    this.closed.emit();
    afterNextRender(
      () => {
        const host = this.host.nativeElement;
        const target =
          host.querySelector<HTMLElement>('.add-image:not(:disabled)') ??
          host.closest('li')?.querySelector<HTMLElement>('[data-edit]');
        target?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }
  protected close(): void {
    this.viewing.set(null);
    const focus = this.trigger?.isConnected
      ? this.trigger
      : this.host.nativeElement.querySelector<HTMLElement>('button');
    focus?.focus({ preventScroll: true });
  }
}
