import { Directive, effect, forwardRef, input } from '@angular/core';
import {
  type CdkVirtualScrollViewport,
  VIRTUAL_SCROLL_STRATEGY,
  type VirtualScrollStrategy,
} from '@angular/cdk/scrolling';
import { Subject } from 'rxjs';

export interface VirtualStreamRecord {
  readonly id: string;
  readonly text: string;
}

export interface VisibleScrollAnchor {
  readonly id: string;
  readonly offsetWithinRecord: number;
}

export interface VirtualRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Deterministic geometry seam for the CDK strategy. Heights are cached by stable record ID,
 * so a remote insertion can retain the currently visible reading anchor.
 */
export class MeasuredVirtualGeometry {
  private readonly heightsById = new Map<string, number>();
  private recordsById = new Map<string, VirtualStreamRecord>();
  private records: readonly VirtualStreamRecord[];

  constructor(
    records: readonly VirtualStreamRecord[],
    private readonly estimatedHeight: number,
  ) {
    this.assertHeight(estimatedHeight);
    this.records = [];
    this.replaceRecords(records);
  }

  get length(): number {
    return this.records.length;
  }

  get totalHeight(): number {
    return this.offsetForIndex(this.length);
  }

  replaceRecords(records: readonly VirtualStreamRecord[]): void {
    const nextById = new Map<string, VirtualStreamRecord>();
    for (const record of records) {
      if (nextById.has(record.id)) {
        throw new Error(`Duplicate virtual stream record ID: ${record.id}`);
      }
      nextById.set(record.id, record);
    }
    this.records = records;
    this.recordsById = nextById;
  }

  setMeasuredHeight(id: string, height: number): boolean {
    if (!this.recordsById.has(id)) {
      return false;
    }
    this.assertHeight(height);
    const previous = this.heightsById.get(id) ?? this.estimatedHeight;
    if (previous === height) {
      return false;
    }
    this.heightsById.set(id, height);
    return true;
  }

  captureAnchor(scrollOffset: number): VisibleScrollAnchor | null {
    if (this.length === 0) {
      return null;
    }
    const index = this.indexAtOffset(scrollOffset);
    const record = this.records[index];
    if (record === undefined) {
      return null;
    }
    return {
      id: record.id,
      offsetWithinRecord: Math.max(
        0,
        scrollOffset - this.offsetForIndex(index),
      ),
    };
  }

  restoreAnchor(anchor: VisibleScrollAnchor | null): number | null {
    if (anchor === null) {
      return null;
    }
    const index = this.indexOfId(anchor.id);
    if (index === -1) {
      return null;
    }
    return this.offsetForIndex(index) + anchor.offsetWithinRecord;
  }

  indexOfId(id: string): number {
    return this.records.findIndex((record) => record.id === id);
  }

  offsetForId(id: string): number | null {
    const index = this.indexOfId(id);
    return index === -1 ? null : this.offsetForIndex(index);
  }

  offsetForIndex(index: number): number {
    let offset = 0;
    for (
      let current = 0;
      current < Math.min(index, this.length);
      current += 1
    ) {
      offset += this.heightForIndex(current);
    }
    return offset;
  }

  indexAtOffset(offset: number): number {
    const clampedOffset = Math.max(0, offset);
    let currentOffset = 0;
    for (let index = 0; index < this.length; index += 1) {
      const nextOffset = currentOffset + this.heightForIndex(index);
      if (clampedOffset < nextOffset) {
        return index;
      }
      currentOffset = nextOffset;
    }
    return Math.max(0, this.length - 1);
  }

  rangeForViewport(
    scrollOffset: number,
    viewportHeight: number,
    bufferHeight: number,
  ): VirtualRange {
    if (this.length === 0) {
      return { start: 0, end: 0 };
    }
    const start = this.indexAtOffset(Math.max(0, scrollOffset - bufferHeight));
    const end = Math.min(
      this.length,
      this.indexAtOffset(scrollOffset + viewportHeight + bufferHeight) + 1,
    );
    return { start, end };
  }

  private heightForIndex(index: number): number {
    const record = this.records[index];
    if (record === undefined) {
      throw new Error(`Virtual row index is out of bounds: ${index}`);
    }
    return this.heightsById.get(record.id) ?? this.estimatedHeight;
  }

  private assertHeight(height: number): void {
    if (!Number.isFinite(height) || height <= 0) {
      throw new Error(
        `Virtual row height must be finite and positive: ${height}`,
      );
    }
  }
}

/**
 * Deliberately small CDK VirtualScrollStrategy: measured rendered rows update a stable-ID
 * geometry cache; no experimental autosize strategy is used.
 */
export class MeasuredVariableVirtualScrollStrategy implements VirtualScrollStrategy {
  private readonly scrolledIndexChanges = new Subject<number>();
  private readonly bufferHeight = 400;
  private viewport: CdkVirtualScrollViewport | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeMeasurementScheduled = false;
  private shouldScrollToEndOnFirstRender = false;
  private geometry = new MeasuredVirtualGeometry([], 44);

  readonly scrolledIndexChange = this.scrolledIndexChanges.asObservable();

  attach(viewport: CdkVirtualScrollViewport): void {
    this.viewport = viewport;
    this.shouldScrollToEndOnFirstRender = true;
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() =>
        this.scheduleResizeMeasurement(),
      );
      this.resizeObserver.observe(viewport.elementRef.nativeElement);
    }
    this.updateViewport();
  }

  detach(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.resizeMeasurementScheduled = false;
    this.viewport = null;
  }

  onContentScrolled(): void {
    this.updateViewport();
  }

  onDataLengthChanged(): void {
    this.updateViewport();
  }

  onContentRendered(): void {
    this.remeasureRenderedRows();
  }

  onRenderedOffsetChanged(): void {}

  scrollToIndex(index: number, behavior: ScrollBehavior): void {
    const viewport = this.viewport;
    if (viewport === null) {
      return;
    }
    viewport.scrollToOffset(this.geometry.offsetForIndex(index), behavior);
    this.updateViewport();
  }

  updateRecords(records: readonly VirtualStreamRecord[]): void {
    const viewport = this.viewport;
    const scrollOffset = viewport?.measureScrollOffset() ?? 0;
    const wasAtBottom =
      viewport !== null &&
      this.isAtBottom(scrollOffset, viewport.getViewportSize());
    const anchor = this.geometry.captureAnchor(scrollOffset);
    this.geometry.replaceRecords(records);
    this.updateViewport();
    if (viewport === null) {
      return;
    }
    if (wasAtBottom) {
      this.scrollToEnd();
      return;
    }
    const anchoredOffset = this.geometry.restoreAnchor(anchor);
    if (anchoredOffset !== null) {
      viewport.scrollToOffset(anchoredOffset);
    }
  }

  scrollToId(id: string, behavior: ScrollBehavior = 'auto'): boolean {
    const offset = this.geometry.offsetForId(id);
    if (offset === null || this.viewport === null) {
      return false;
    }
    this.viewport.scrollToOffset(offset, behavior);
    this.updateViewport();
    return true;
  }

  scrollToEnd(): void {
    const viewport = this.viewport;
    if (viewport === null) {
      return;
    }
    const measuredScrollHeight = viewport.elementRef.nativeElement.scrollHeight;
    viewport.scrollToOffset(
      Math.max(
        0,
        Math.max(this.geometry.totalHeight, measuredScrollHeight) -
          viewport.getViewportSize(),
      ),
    );
    this.updateViewport();
  }

  private scheduleResizeMeasurement(): void {
    if (this.resizeMeasurementScheduled) {
      return;
    }
    this.resizeMeasurementScheduled = true;
    queueMicrotask(() => {
      this.resizeMeasurementScheduled = false;
      this.remeasureRenderedRows();
    });
  }

  private remeasureRenderedRows(): void {
    const viewport = this.viewport;
    if (viewport === null) {
      return;
    }
    const scrollOffset = viewport.measureScrollOffset();
    const forceInitialBottom = this.shouldScrollToEndOnFirstRender;
    const wasAtBottom = this.isAtBottom(
      scrollOffset,
      viewport.getViewportSize(),
    );
    const anchor = this.geometry.captureAnchor(scrollOffset);
    for (const row of viewport.elementRef.nativeElement.querySelectorAll<HTMLElement>(
      '[data-stream-record-id]',
    )) {
      const id = row.dataset['streamRecordId'];
      if (id !== undefined) {
        this.geometry.setMeasuredHeight(id, row.getBoundingClientRect().height);
      }
    }
    this.updateViewport();
    if (forceInitialBottom || wasAtBottom) {
      this.shouldScrollToEndOnFirstRender = false;
      this.scrollToEnd();
      return;
    }
    const anchoredOffset = this.geometry.restoreAnchor(anchor);
    if (anchoredOffset !== null) {
      viewport.scrollToOffset(anchoredOffset);
    }
  }

  private updateViewport(): void {
    const viewport = this.viewport;
    if (viewport === null) {
      return;
    }
    const scrollOffset = viewport.measureScrollOffset();
    const range = this.geometry.rangeForViewport(
      scrollOffset,
      viewport.getViewportSize(),
      this.bufferHeight,
    );
    viewport.setTotalContentSize(this.geometry.totalHeight);
    viewport.setRenderedRange(range);
    viewport.setRenderedContentOffset(
      this.geometry.offsetForIndex(range.start),
    );
    this.scrolledIndexChanges.next(this.geometry.indexAtOffset(scrollOffset));
  }

  private isAtBottom(scrollOffset: number, viewportHeight: number): boolean {
    return scrollOffset + viewportHeight >= this.geometry.totalHeight - 1;
  }
}

@Directive({
  selector: 'cdk-virtual-scroll-viewport[measuredVariableVirtualScroll]',
  providers: [
    {
      provide: VIRTUAL_SCROLL_STRATEGY,
      useExisting: forwardRef(() => MeasuredVariableVirtualScrollDirective),
    },
  ],
})
export class MeasuredVariableVirtualScrollDirective extends MeasuredVariableVirtualScrollStrategy {
  readonly records = input.required<readonly VirtualStreamRecord[]>({
    alias: 'measuredVirtualScrollRecords',
  });

  constructor() {
    super();
    effect(() => this.updateRecords(this.records()));
  }
}
