import {
  DestroyRef,
  Injectable,
  InjectionToken,
  inject,
  signal,
} from '@angular/core';
import {
  clockAt,
  msUntilNextTick,
  sameClock,
  type DueClockValue,
} from './due-display';

/** Source of "now"; replaced in tests. */
export const DUE_NOW = new InjectionToken<() => Date>('DUE_NOW', {
  providedIn: 'root',
  factory: () => () => new Date(),
});

/**
 * #125 (ADR-32 §6): the clock behind "Heute"/"Morgen"/overdue. Polling does
 * not re-render unchanged entries and a resumed PWA keeps yesterday's
 * labels, so the badge reads this signal instead: set at start, by one
 * `setTimeout` to the next local midnight (or the next minute while a timed
 * due of today is shown; recomputed after each tick, no `setInterval`), and
 * on `visibilitychange` (visible) / `pageshow`, because timers do not run in
 * a paused PWA. The signal only changes when a value changes.
 */
@Injectable({ providedIn: 'root' })
export class DueClock {
  private readonly now = inject(DUE_NOW);
  private readonly value = signal<DueClockValue>(clockAt(this.now()), {
    equal: sameClock,
  });
  readonly clock = this.value.asReadonly();
  /** Who currently needs minute ticks (one per editor view). */
  private readonly minuteHolders = new Set<object>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') this.refresh();
    };
    const onPageShow = () => this.refresh();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
    });
    this.schedule();
  }

  /** Whether the clock currently ticks every minute. */
  minuteTicks(): boolean {
    return this.minuteHolders.size > 0;
  }

  /**
   * Minute ticks only while a timed due of today is visible. Each view asks
   * for itself; the clock ticks per minute while any holder asks.
   */
  holdMinuteTicks(holder: object, on: boolean): void {
    const before = this.minuteTicks();
    if (on) this.minuteHolders.add(holder);
    else this.minuteHolders.delete(holder);
    if (this.minuteTicks() !== before) this.refresh();
  }

  /** A destroyed view gives up its minute ticks (back to the midnight timer). */
  releaseMinuteTicks(holder: object): void {
    this.holdMinuteTicks(holder, false);
  }

  refresh(): void {
    this.value.set(clockAt(this.now()));
    this.schedule();
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => this.refresh(),
      msUntilNextTick(this.now(), this.minuteTicks()),
    );
  }
}
