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
import { ConfirmDialog } from './confirm-dialog';
import { EntryImageStore, imageReadError } from './entry-image-store';
import { SAVED_MESSAGE, SessionState } from './session-state';
import { StreamNav } from './stream-nav';

/**
 * #298 review P3.2: offset of the top-right corner of an `object-fit:
 * contain` image inside its stage (letterboxing), so the „−“ sits on the
 * picture itself. Unknown sizes fall back to the stage corner (0, 0).
 */
export function letterboxInset(
  stage: { readonly w: number; readonly h: number } | null | undefined,
  natural: { readonly w: number; readonly h: number } | null | undefined,
): { top: number; right: number } {
  if (!stage?.w || !stage.h || !natural?.w || !natural.h)
    return { top: 0, right: 0 };
  const scale = Math.min(stage.w / natural.w, stage.h / natural.h);
  return {
    top: Math.max(0, (stage.h - natural.h * scale) / 2),
    right: Math.max(0, (stage.w - natural.w * scale) / 2),
  };
}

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
      <strong>{{ text() }}</strong>
      <button
        type="button"
        class="close"
        aria-label="Bildansicht schließen"
        autofocus
        (click)="close()"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </header>
    <div
      class="stage"
      data-testid="image-stage"
      #stage
      (pointerdown)="swipeStart($event)"
      (pointerup)="swipeEnd($event)"
      (pointercancel)="swipeCancel()"
    >
      <div
        class="track"
        [style.transform]="'translateX(' + -100 * position() + '%)'"
      >
        @for (image of images(); track image.imageId; let i = $index) {
          @let view = views()[image.imageId];
          <div
            class="slide"
            [attr.aria-hidden]="i !== position()"
            [attr.data-slide]="i"
          >
            @if (view?.url) {
              <img
                [src]="view?.url"
                [alt]="text()"
                draggable="false"
                (load)="onImageLoad($event, image.imageId)"
              />
            } @else if (i === position()) {
              <p role="status">{{ view?.error || 'Bild wird geladen …' }}</p>
            }
          </div>
        }
      </div>
      @if (images().length > 1) {
        <!-- #286 AC8: the image halves page; no buttons below the image. -->
        <button
          type="button"
          class="half previous"
          aria-label="Vorheriges Bild"
          [disabled]="position() === 0"
          (click)="tap(-1)"
        ></button>
        <button
          type="button"
          class="half next"
          aria-label="Nächstes Bild"
          [disabled]="position() >= images().length - 1"
          (click)="tap(1)"
        ></button>
      }
      <!-- #298: round red „−“ over the image's own top-right corner
           (#298 review P3.2: computed from the actual rendered image box,
           not the stage's, so a letterboxed/non-square image is not
           floating off the picture), always visible here (unlike the
           hover-only picker/draft-strip buttons). -->
      <button
        type="button"
        class="remove"
        aria-label="Bild entfernen"
        [style.top.px]="removeInset().top"
        [style.right.px]="removeInset().right"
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
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12h14" />
        </svg>
      </button>
    </div>
    <footer>
      <span class="position" aria-live="polite" aria-atomic="true"
        >Bild {{ position() + 1 }} von {{ images().length }}</span
      >
      @if (error()) {
        <button type="button" (click)="retry()">Bild erneut laden</button>
      }
    </footer>
    <!-- #293: problems only; a confirmed write needs no message. -->
    <p role="status">
      {{
        state.uncertain()
          ? 'Unklar, ob das gespeichert wurde. Bitte Ansicht schließen und „Ergebnis aufklären“ tippen.'
          : problem()
      }}
    </p>
  </dialog>`,
  styleUrls: ['./image-remove.css'],
  styles: `
    dialog {
      box-sizing: border-box;
      color: var(--ink);
      background: var(--surface, Canvas);
      border: 1px solid var(--border, var(--line));
      border-radius: 16px;
      /* #286 AC8: one fixed size for every aspect ratio. */
      width: min(1100px, calc(100vw - 24px));
      max-width: calc(100vw - 24px);
      height: min(860px, calc(var(--visual-height, 100dvh) - 24px));
      max-height: calc(var(--visual-height, 100dvh) - 24px);
      padding: 12px;
    }
    dialog[open] {
      display: flex;
      flex-direction: column;
      gap: 8px;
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
    .close {
      display: grid;
      place-items: center;
      width: 44px;
      height: 44px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      background: none;
      color: var(--ink);
      cursor: pointer;
    }
    .close svg {
      width: 20px;
      height: 20px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.7;
      stroke-linecap: round;
    }
    .stage {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
      touch-action: pan-y pinch-zoom;
      user-select: none;
    }
    /* #298: always visible here, unlike the hover-only variant (#293). */
    .stage > button.remove {
      opacity: 1;
    }
    .track {
      display: flex;
      height: 100%;
      transition: transform 280ms ease-out;
    }
    .slide {
      flex: 0 0 100%;
      display: grid;
      place-items: center;
      min-width: 0;
      height: 100%;
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .half {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 50%;
      padding: 0;
      border: 0;
      background: none;
      cursor: pointer;
    }
    .half:disabled {
      cursor: default;
    }
    /* Invisible halves: no global hover/press tint over the picture. */
    .half:hover:not(:disabled),
    .half:active:not(:disabled) {
      background: none;
    }
    .half:focus-visible {
      outline: 3px solid var(--accent);
      outline-offset: -3px;
    }
    .previous {
      left: 0;
    }
    .next {
      right: 0;
    }
    .position {
      flex: 1;
      font-size: 14px;
    }
    p {
      margin: 0;
    }
    @media (prefers-reduced-motion: reduce) {
      .track {
        transition: none;
      }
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
  private readonly confirmDialog = inject(ConfirmDialog);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly stageEl = viewChild<ElementRef<HTMLElement>>('stage');
  protected readonly position = signal(0);
  protected readonly problem = computed(() => {
    const message = this.state.writeMessage();
    return message === SAVED_MESSAGE ? '' : message;
  });
  private readonly image = computed(() => this.images()[this.position()]);
  /** Loaded full images of this open view only (memory, revoked on close). */
  protected readonly views = signal<
    Readonly<Record<string, { url?: string; error?: string }>>
  >({});
  protected readonly error = computed(() => {
    const image = this.image();
    return image ? (this.views()[image.imageId]?.error ?? '') : '';
  });
  private readonly loading = new Set<string>();
  /** #298 review P3.2: `naturalWidth`/`naturalHeight` per loaded image. */
  private readonly naturalSizes = signal<
    Readonly<Record<string, { readonly w: number; readonly h: number }>>
  >({});
  /** The `.stage`'s own content box; null until observed once. */
  private readonly stageSize = signal<{ w: number; h: number } | null>(null);
  private stageObserved = false;
  /**
   * #298 review P3.2: top/right offset of the „−“ button so it sits on the
   * current image's own rendered corner rather than the stage's – the
   * image uses `object-fit: contain`, so a non-square image is letterboxed
   * and its visible box can be smaller than the stage in either dimension.
   * Falls back to the stage's corner (0, 0 – today's behaviour) until both
   * measurements are known, which is never wrong, only momentarily less
   * precise.
   */
  protected readonly removeInset = computed(() => {
    const image = this.image();
    return letterboxInset(
      this.stageSize(),
      image ? this.naturalSizes()[image.imageId] : undefined,
    );
  });
  private opened = false;
  private alive = true;
  private swipe: { x: number; y: number } | null = null;
  /** When a pointer last paged; its own trailing click must not page again. */
  private pointerPaged = -Infinity;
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
    // The shown image and its neighbours, so a slide never shows a gap.
    effect(() => {
      const images = this.images();
      const position = this.position();
      untracked(() => {
        for (const image of images.slice(
          Math.max(0, position - 1),
          position + 2,
        ))
          void this.load(image.imageId);
      });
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
    // #298 review P3.2: the stage's own content box, kept current across
    // resizes (rotation, viewport changes, keyboard overlap via
    // --visual-height) so `removeInset` never uses a stale size.
    // `inject()` is only valid here in the constructor, not inside the
    // effect callback below (no injection context there).
    const destroyRef = inject(DestroyRef);
    afterRenderEffect(() => {
      const element = this.stageEl()?.nativeElement;
      if (!element || this.stageObserved) return;
      this.stageObserved = true;
      const update = () =>
        this.stageSize.set({ w: element.clientWidth, h: element.clientHeight });
      update();
      // Without ResizeObserver (old engines, jsdom) the first measurement
      // stays; the corner falls back gracefully, never breaks the viewer.
      if (typeof ResizeObserver !== 'function') return;
      const observer = new ResizeObserver(update);
      observer.observe(element);
      destroyRef.onDestroy(() => observer.disconnect());
    });
    inject(DestroyRef).onDestroy(() => {
      this.alive = false;
      for (const view of Object.values(this.views()))
        if (view.url) URL.revokeObjectURL(view.url);
      this.dialog()?.nativeElement.close();
      if (this.opened) this.nav.closeLayer('image');
      this.release();
    });
  }
  private async load(imageId: string): Promise<void> {
    const view = this.views()[imageId];
    if (view?.url || view?.error || this.loading.has(imageId)) return;
    this.loading.add(imageId);
    try {
      const blob = await this.store.full(imageId);
      if (this.alive && blob)
        this.views.update((views) => ({
          ...views,
          [imageId]: { url: URL.createObjectURL(blob) },
        }));
    } catch (error) {
      if (this.alive)
        this.views.update((views) => ({
          ...views,
          [imageId]: { error: imageReadError(error) },
        }));
    } finally {
      this.loading.delete(imageId);
    }
  }
  protected retry(): void {
    const image = this.image();
    if (!image) return;
    this.views.update((views) => {
      const next = { ...views };
      delete next[image.imageId];
      return next;
    });
    void this.load(image.imageId);
  }
  /** #298 review P3.2: feeds `removeInset`'s letterbox calculation. */
  protected onImageLoad(event: Event, imageId: string): void {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    this.naturalSizes.update((sizes) => ({
      ...sizes,
      [imageId]: { w: img.naturalWidth, h: img.naturalHeight },
    }));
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
  /**
   * Keyboard/assistive activation of an image half. Pointer taps page on
   * pointerup: Chromium may drop the compatibility click of a touch tap
   * right after a swipe, and must not page twice when it does send it.
   */
  protected tap(delta: number): void {
    if (performance.now() - this.pointerPaged < 800) return;
    this.move(delta);
  }
  protected swipeStart(event: PointerEvent): void {
    this.swipe =
      event.isPrimary && (event.pointerType !== 'mouse' || event.button === 0)
        ? { x: event.clientX, y: event.clientY }
        : null;
  }
  protected swipeEnd(event: PointerEvent): void {
    const start = this.swipe;
    this.swipe = null;
    if (!start || !event.isPrimary || this.images().length < 2) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    let delta: number;
    if (Math.abs(dx) >= 40 && Math.abs(dx) >= Math.abs(dy))
      delta = dx < 0 ? 1 : -1;
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      const stage = event.currentTarget;
      if (!(stage instanceof HTMLElement)) return;
      const box = stage.getBoundingClientRect();
      delta = event.clientX < box.left + box.width / 2 ? -1 : 1;
    } else return;
    this.pointerPaged = performance.now();
    this.move(delta);
  }
  protected swipeCancel(): void {
    this.swipe = null;
  }
  protected async remove(): Promise<void> {
    const image = this.image();
    if (!image) return;
    if (
      !(await this.confirmDialog.confirm({
        message: 'Bild löschen?',
        confirmLabel: 'Löschen',
        danger: true,
      }))
    )
      return;
    // The confirm was async: the view may have moved on or been destroyed
    // while the user decided, or the shown image may no longer be this one.
    if (!this.alive || this.image() !== image) return;
    if (
      await this.state.writeImages({
        kind: 'detach',
        entryId: image.entryId,
        imageId: image.imageId,
      })
    ) {
      await this.store.loadIndex();
      if (this.alive) this.close();
    }
  }
}
