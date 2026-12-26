import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterRenderEffect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { Entry } from '@dream-stream/contracts';
import { I18n } from './i18n/i18n';
import { MarkdownText } from './markdown-text';
import type { SumView } from './section-sums';

export interface SectionRowBox {
  readonly id: string;
  readonly heading: boolean;
  readonly top: number;
  readonly bottom: number;
  readonly chipTop?: number;
}

/** The first complete row owns the section, not a partly clipped predecessor.
 * If no row fits (e.g. a tall preview), keep the section of the intersecting row.
 * The overlay never changes these measurements or the existing scroll anchor.
 */
export function stickySectionId(
  rows: readonly SectionRowBox[],
  top: number,
  bottom: number,
): string | null {
  if (bottom <= top) return null;
  const first =
    rows.find((row) => row.top >= top - 0.5 && row.bottom <= bottom + 0.5) ??
    rows.find((row) => row.bottom > top && row.top < bottom);
  if (!first) return null;
  let heading: SectionRowBox | undefined;
  for (const row of rows) {
    if (row.heading) heading = row;
    if (row === first) break;
  }
  return heading && (heading.chipTop ?? heading.top) < top + 8
    ? heading.id
    : null;
}

interface FloatingSection {
  readonly entry: Entry;
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly maxHeight: number;
}

/** Purely visual companion to the unchanged, flat and interactive list. */
@Component({
  selector: 'app-sticky-section-heading',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, MarkdownText],
  template: `
    @if (floating(); as section) {
      <div
        class="sticky-section-heading"
        aria-hidden="true"
        inert
        [style.top.px]="section.top"
        [style.left.px]="section.left"
        [style.max-width.px]="section.width"
        [style.max-height.px]="section.maxHeight"
      >
        <span class="sticky-title"
          ><app-markdown-text [text]="section.entry.content.text"
        /></span>
        <time>{{
          section.entry.createdAt
            | date
              : (i18n.locale() === 'de-DE' ? 'dd.MM.yyyy' : 'dd/MM/yyyy')
              : ''
              : (i18n.locale() === 'de-DE' ? 'de' : 'en-GB')
        }}</time>
        @if (sums().get(section.entry.entryId); as sum) {
          <span class="sticky-sum">{{ sum.text }}</span>
        }
      </div>
    }
  `,
  styleUrl: './sticky-section-heading.css',
})
export class StickySectionHeading {
  protected readonly i18n = inject(I18n);
  readonly viewport = input.required<HTMLElement>();
  readonly entries = input.required<readonly Entry[]>();
  readonly sums = input.required<ReadonlyMap<string, SumView>>();
  protected readonly floating = signal<FloatingSection | null>(null);
  private source: HTMLElement | null = null;
  private frame: number | null = null;

  constructor() {
    const schedule = () => {
      if (this.frame !== null) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = null;
        this.measure();
      });
    };
    afterRenderEffect((cleanup) => {
      const viewport = this.viewport();
      const observer =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(schedule)
          : null;
      observer?.observe(viewport);
      const list = viewport.querySelector('ul');
      if (list) observer?.observe(list);
      document.addEventListener('scroll', schedule, true);
      window.addEventListener('resize', schedule);
      window.visualViewport?.addEventListener('resize', schedule);
      window.visualViewport?.addEventListener('scroll', schedule);
      cleanup(() => {
        observer?.disconnect();
        document.removeEventListener('scroll', schedule, true);
        window.removeEventListener('resize', schedule);
        window.visualViewport?.removeEventListener('resize', schedule);
        window.visualViewport?.removeEventListener('scroll', schedule);
      });
    });
    afterRenderEffect(() => {
      this.entries();
      this.sums();
      this.viewport();
      untracked(() => this.measure());
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.source?.style.removeProperty('opacity');
    });
  }

  private measure(): void {
    const viewport = this.viewport();
    const frame = viewport.getBoundingClientRect();
    const visual = window.visualViewport;
    let top = Math.max(frame.top, visual?.offsetTop ?? 0);
    let bottom = Math.min(
      frame.bottom,
      (visual?.offsetTop ?? 0) + (visual?.height ?? window.innerHeight),
    );
    // `main` can scroll independently at reduced heights. A fixed companion
    // must stay inside every clipping ancestor, not just the browser window.
    for (
      let parent = viewport.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      if (!/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowY))
        continue;
      const clip = parent.getBoundingClientRect();
      top = Math.max(top, clip.top + parent.clientTop);
      bottom = Math.min(bottom, clip.bottom - parent.clientTop);
    }
    const entries = new Map(
      this.entries().map((entry) => [entry.entryId, entry]),
    );
    const elements = new Map<string, HTMLElement>();
    const boxes: SectionRowBox[] = [];
    for (const row of viewport.querySelectorAll<HTMLElement>(
      'li[data-entry-id]',
    )) {
      const id = row.dataset['entryId']!;
      const entry = entries.get(id);
      if (!entry || row.hasAttribute('inert')) continue;
      const box = row.getBoundingClientRect();
      if (box.height <= 0) continue;
      const chip = row.querySelector<HTMLElement>('.heading-content');
      elements.set(id, row);
      boxes.push({
        id,
        heading: entry.type === 'heading',
        top: box.top,
        bottom: box.bottom,
        ...(chip ? { chipTop: chip.getBoundingClientRect().top } : {}),
      });
    }
    const width = Math.max(0, frame.width - 32);
    const id =
      width > 0 && bottom - top >= 64
        ? stickySectionId(boxes, top, bottom)
        : null;
    const entry = id ? entries.get(id) : undefined;
    const source = id
      ? (elements.get(id)?.querySelector<HTMLElement>('.heading-content') ??
        null)
      : null;
    if (source !== this.source) {
      this.source?.style.removeProperty('opacity');
      this.source = source;
      // Only the visual chip is hidden, never its accessible text or row tools.
      source?.style.setProperty('opacity', '0');
    }
    this.floating.set(
      entry
        ? {
            entry,
            top: top + 8,
            left: frame.left + frame.width / 2,
            width,
            maxHeight: (bottom - top) / 2,
          }
        : null,
    );
  }
}
