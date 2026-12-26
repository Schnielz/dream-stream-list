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
import { type Entry, stripMarkdown } from '@dream-stream/contracts';
import { EntryImageStore } from './entry-image-store';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';
import { ImageDraftStrip } from './image-draft-strip';
import { ImagePicker } from './image-picker';
import { ImagePlaceholder } from './image-placeholder';
import { ImageViewer } from './image-viewer';
import { ImageOperations, type ImageScope } from './image-operations';
import { SessionState } from './session-state';

@Component({
  selector: 'app-entry-images',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImagePicker, ImageViewer, ImagePlaceholder, ImageDraftStrip],
  host: { '[style.display]': "shown() ? 'block' : 'none'" },
  template: `<div
    class="images"
    (pointerdown)="stopUnlessBare($event)"
    (click)="stopUnlessBare($event)"
    (keydown)="$event.stopPropagation()"
  >
    <div class="grid">
      @for (image of images(); track image.imageId) {
        @let view = store.thumbnail(image.imageId)();
        <button
          type="button"
          class="thumbnail"
          [style.aspect-ratio]="image.width + ' / ' + image.height"
          [attr.aria-label]="
            i18n.t('editor.openImageFor', { text: plain(entry().content.text) })
          "
          (click)="open(image.imageId, $event)"
        >
          @if (view?.url) {
            <img [src]="view?.url" [alt]="plain(entry().content.text)" />
          } @else {
            <span>{{ view?.error || i18n.t('editor.previewLoading') }}</span>
          }
        </button>
        @if (view?.error) {
          <button type="button" (click)="store.retry(image.imageId)">
            {{ i18n.t('editor.previewRetry') }}
          </button>
        }
      }
    </div>
    @for (op of operations(); track op.id) {
      <app-image-placeholder [op]="op" />
    }
    @for (item of confirmedHere(); track item.id) {
      <app-image-placeholder [confirmed]="item" />
    }
    @if (selection(); as selection) {
      <!-- #286 AC3: a closed picker keeps the entry's selection here. -->
      <app-image-draft-strip
        [label]="i18n.t('editor.imagesSelectedUnsaved')"
        [files]="selection.files()"
        [disabled]="!canSave()"
        (opened)="picker.set(true)"
        (removed)="selection.remove($event)"
      />
      <button
        type="button"
        class="save-images"
        [disabled]="!canSave()"
        (click)="saveSelection()"
      >
        {{ i18n.t('editor.saveImages') }}
      </button>
      @if (message()) {
        <p class="message" role="status">{{ message() }}</p>
      }
    }
    @if (picker()) {
      @defer (when picker()) {
        <app-image-picker
          [entryId]="entry().entryId"
          (closed)="closePicker()"
        />
      } @error {
        <p>{{ i18n.t('editor.imagePickerLoadFailed') }}</p>
      }
    }
    @if (viewing(); as id) {
      @defer (when viewing()) {
        <app-image-viewer
          [images]="images()"
          [initial]="id"
          [text]="plain(entry().content.text)"
          (closed)="close()"
        />
      } @error {
        <p>{{ i18n.t('editor.imageViewerLoadFailed') }}</p>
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
    /*
     * #298: without a selection/placeholder below it, the strip was the
     * row's last content and had no bottom spacing at all (every other
     * row content ends in 10px, e.g. .entry-text/.entry-links in
     * stream-editor-bubbles.css). Only when it is the last visible thing
     * here – the common case, a saved entry's images – so this does not
     * add to the selection controls' or a placeholder's own spacing.
     */
    .grid:last-child {
      margin-bottom: 10px;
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
    app-image-draft-strip {
      margin-top: 8px;
    }
    .save-images {
      min-height: 44px;
      margin: 6px 0 8px;
      padding: 8px 12px;
      font: inherit;
      font-size: 13px;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--paper);
      color: var(--ink);
      cursor: pointer;
    }
    .save-images:disabled {
      opacity: 0.5;
    }
    .message {
      margin: 0 0 8px;
      font-size: 13px;
      overflow-wrap: anywhere;
    }
    button:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 2px;
    }
  `,
})
export class EntryImages {
  protected readonly plain = stripMarkdown;
  protected readonly i18n = inject(I18n);
  readonly entry = input.required<Entry>();
  readonly requested = input(false);
  readonly closed = output<void>();
  constructor() {
    effect(() => {
      if (this.requested()) this.picker.set(true);
    });
  }
  /**
   * #321 part B 6: a bare tap on `.images` or `.grid` itself (padding,
   * grid gaps, an empty grid cell) must bubble out to the row's free-area
   * tap (`lineTap`); only a tap on an interactive child or a sub-dialog
   * (the picker/viewer `<dialog>`s live inside this row DOM) stays local.
   */
  protected stopUnlessBare(event: Event): void {
    const target = event.target;
    if (
      target === event.currentTarget ||
      (target instanceof Element && target.classList.contains('grid'))
    )
      return;
    event.stopPropagation();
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
  private readonly owner = inject(ImageOperations);
  private readonly here = (scope: ImageScope) =>
    scope.accountId === this.state.account()?.accountId &&
    scope.stream === this.state.selected();
  /** #286 AC6: running or failed attachments of this entry. */
  protected readonly operations = computed(() =>
    this.owner
      .operations()
      .filter(
        (op) =>
          op.command.kind !== 'createWithImages' &&
          op.command.entryId === this.entry().entryId &&
          this.here(op.scope),
      ),
  );
  protected readonly confirmedHere = computed(() =>
    this.owner
      .confirmed()
      .filter(
        (each) =>
          each.entryId === this.entry().entryId && this.here(each.scope),
      ),
  );
  protected readonly selection = computed(() =>
    this.owner.selection(this.state.selected(), this.entry().entryId),
  );
  protected readonly message = noticeSignal(this.i18n);
  protected readonly shown = computed(
    () =>
      !!this.images().length ||
      this.picker() ||
      !!this.viewing() ||
      !!this.operations().length ||
      !!this.confirmedHere().length ||
      !!this.selection(),
  );
  protected readonly canSave = computed(
    () =>
      this.state.ready() &&
      this.state.online() &&
      !this.state.offlineSince() &&
      !this.state.offlineUnconfirmed() &&
      !this.state.queueMode() &&
      !this.state.saving() &&
      !this.state.uncertain() &&
      !this.state.draft() &&
      !this.state.actionDraft() &&
      !this.state.imagesOpen() &&
      !this.state.needsReview(),
  );
  protected saveSelection(): void {
    if (!this.canSave()) return;
    this.message.set(
      this.owner.start(this.state.selected(), {
        kind: 'attach',
        entryId: this.entry().entryId,
        imageId: '',
      })
        ? ''
        : this.owner.notice() || this.i18n.t('editor.imagesStillOpen'),
    );
  }
  protected readonly viewing = signal<string | null>(null);
  private trigger: HTMLElement | null = null;
  protected open(id: string, event: Event): void {
    this.trigger =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.viewing.set(id);
  }
  /**
   * AC6: the closed picker hands the focus back to its row – the kept
   * selection's first preview when shown, else the row menu – never to the
   * body.
   */
  protected closePicker(): void {
    this.picker.set(false);
    this.closed.emit();
    afterNextRender(
      () => {
        const host = this.host.nativeElement;
        const target =
          host.querySelector<HTMLElement>(
            'app-image-draft-strip button:not(:disabled)',
          ) ?? host.closest('li')?.querySelector<HTMLElement>('[data-edit]');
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
