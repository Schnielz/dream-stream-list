import type { AnimationCallbackEvent } from '@angular/core';

/** What the stream looked like at the last completed render. */
export interface RenderedRows {
  readonly stream: string;
  readonly live: ReadonlySet<string>;
  readonly visible: ReadonlySet<string>;
}

/**
 * #184/AC 10: a row leaves with the collapse animation only when the view
 * filter sorts it out after a check change: it still exists, is no longer
 * visible, in the same stream, with an unchanged filter. Deleting, switching
 * streams or changing the filter itself remove rows at once.
 */
export function shouldAnimateHide(input: {
  readonly entryId: string;
  readonly stream: string;
  readonly live: ReadonlySet<string>;
  readonly visible: ReadonlySet<string>;
  readonly sameFilter: boolean;
  readonly rendered: RenderedRows;
}): boolean {
  return (
    input.sameFilter &&
    input.stream === input.rendered.stream &&
    input.live.has(input.entryId) &&
    !input.visible.has(input.entryId)
  );
}

/**
 * A row reappears with the expand animation when it was hidden by the filter
 * (or deleted moments ago and restored by Undo) in the same stream. The first
 * render of a stream never animates.
 */
export function shouldAnimateReveal(input: {
  readonly entryId: string;
  readonly stream: string;
  readonly rendered: RenderedRows;
  readonly recentlyRemoved: ReadonlySet<string>;
}): boolean {
  const { entryId, rendered } = input;
  return (
    input.stream === rendered.stream &&
    !rendered.visible.has(entryId) &&
    (rendered.live.has(entryId) || input.recentlyRemoved.has(entryId))
  );
}

export function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Longest time a row may stay in the DOM while it leaves (CSS: 320 + 220 ms). */
export const ROW_LEAVE_FALLBACK_MS = 900;
/**
 * More rows than this entering in one render ("Anzeigen" on a long list)
 * appear at once: measuring and animating each one would cost too much.
 */
export const MAX_REVEAL_ROWS = 30;

/**
 * Runs the leave/enter animation of stream rows on top of Angular's
 * `(animate.leave)`/`(animate.enter)` callbacks. A leaving row is a ghost:
 * it keeps the checked look, is inert and hidden from assistive technology,
 * and no longer counts as an entry row (`data-entry-id` is removed). It is
 * always released: on its own animation end, on the fallback timer, when
 * the same entry enters again, or at once with reduced motion.
 */
export class RowMotion {
  private readonly leaving = new Map<string, () => void>();
  /** Rows of the current render waiting to expand (one batch per render). */
  private entering: HTMLElement[] = [];
  private readonly revealing = new Map<HTMLElement, () => void>();

  constructor(
    private readonly reducedMotion: () => boolean = prefersReducedMotion,
    private readonly fallbackMs = ROW_LEAVE_FALLBACK_MS,
    private readonly maxReveal = MAX_REVEAL_ROWS,
  ) {}

  /** Number of rows still animating out (for tests and diagnostics). */
  get leavingCount(): number {
    return this.leaving.size;
  }

  leave(event: AnimationCallbackEvent, id: string, animate: boolean): void {
    this.leaving.get(id)?.();
    const row = event.target;
    if (!animate || this.reducedMotion() || !(row instanceof HTMLElement)) {
      event.animationComplete();
      return;
    }
    row.removeAttribute('data-entry-id');
    row.removeAttribute('data-queued-key');
    row.setAttribute('data-leaving-id', id);
    row.setAttribute('aria-hidden', 'true');
    row.inert = true;
    // The removed view no longer updates: show the checkmark that landed.
    row.classList.add('done');
    const box = row.querySelector<HTMLInputElement>(
      '.check-target input[type="checkbox"]',
    );
    if (box) box.checked = true;
    row.style.setProperty('--row-height', `${row.offsetHeight}px`);
    row.classList.add('row-leave');
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      row.removeEventListener('animationend', onEnd);
      if (this.leaving.get(id) === finish) this.leaving.delete(id);
      event.animationComplete();
    };
    const onEnd = (end: Event): void => {
      if (end.target === row) finish();
    };
    const timer = setTimeout(finish, this.fallbackMs);
    row.addEventListener('animationend', onEnd);
    this.leaving.set(id, finish);
  }

  enter(event: AnimationCallbackEvent, id: string, animate: boolean): void {
    // Never show a collapsing ghost next to the same entry coming back.
    this.leaving.get(id)?.();
    const row = event.target;
    if (!animate || this.reducedMotion() || !(row instanceof HTMLElement))
      return;
    // Collect the rows of this render and start them together, still
    // before the next paint: all heights are read before any class is set.
    if (!this.entering.length) queueMicrotask(() => this.revealBatch());
    this.entering.push(row);
  }

  private revealBatch(): void {
    const rows = this.entering.filter((row) => row.isConnected);
    this.entering = [];
    if (!rows.length || rows.length > this.maxReveal) return;
    const heights = rows.map((row) => row.scrollHeight);
    rows.forEach((row, i) => {
      this.revealing.get(row)?.();
      if (heights[i]) row.style.setProperty('--row-height', `${heights[i]}px`);
      row.classList.add('row-reveal');
      const done = (end?: Event): void => {
        if (end && end.target !== row) return;
        clearTimeout(timer);
        row.removeEventListener('animationend', done);
        row.classList.remove('row-reveal');
        row.style.removeProperty('--row-height');
        if (this.revealing.get(row) === done) this.revealing.delete(row);
      };
      const timer = setTimeout(done, this.fallbackMs);
      row.addEventListener('animationend', done);
      this.revealing.set(row, done);
    });
  }

  /** Releases every ghost and reveal at once (stream change, destroy). */
  finishAll(): void {
    for (const finish of [...this.leaving.values()]) finish();
    this.entering = [];
    for (const done of [...this.revealing.values()]) done();
  }
}
