import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DUE_NOW, DueClock } from './due-clock';

/**
 * #125 (ADR-32 §6): relabel at local midnight, at the next minute while a
 * timed due of today is shown, and on resume (visibilitychange/pageshow)
 * when timers did not run.
 */

let now: Date;
function setup(): DueClock {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: DUE_NOW, useValue: () => now }],
  });
  return TestBed.inject(DueClock);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.useRealTimers();
});

it('rolls over at local midnight with one timer, recomputed after each tick', () => {
  now = new Date(2026, 10, 16, 23, 59, 0);
  const clock = setup();
  expect(clock.clock()).toEqual({
    today: '2026-11-16',
    nowMinute: new Date(2026, 10, 16, 23, 59).getTime(),
  });
  now = new Date(2026, 10, 17, 0, 0, 0);
  vi.advanceTimersByTime(60_000);
  expect(clock.clock().today).toBe('2026-11-17');
  expect(vi.getTimerCount()).toBe(1);
});

it('ticks every minute only while asked to', () => {
  now = new Date(2026, 10, 16, 14, 29, 30);
  const clock = setup();
  clock.holdMinuteTicks(clock, true);
  now = new Date(2026, 10, 16, 14, 30, 0);
  vi.advanceTimersByTime(30_000);
  expect(clock.clock().nowMinute).toBe(
    new Date(2026, 10, 16, 14, 30).getTime(),
  );
  clock.holdMinuteTicks(clock, false);
  now = new Date(2026, 10, 16, 14, 31, 0);
  vi.advanceTimersByTime(60_000);
  // Midnight timer only: the minute is not refreshed.
  expect(clock.clock().nowMinute).toBe(
    new Date(2026, 10, 16, 14, 30).getTime(),
  );
});

it('catches up on resume when the paused PWA ran no timer (visibilitychange, pageshow)', () => {
  now = new Date(2026, 10, 16, 23, 59, 0);
  const clock = setup();
  // Device slept past midnight; the pending timer has not fired.
  now = new Date(2026, 10, 17, 7, 12, 0);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(clock.clock()).toEqual({
    today: '2026-11-17',
    nowMinute: new Date(2026, 10, 17, 7, 12).getTime(),
  });
  now = new Date(2026, 10, 18, 6, 0, 0);
  window.dispatchEvent(new Event('pageshow'));
  expect(clock.clock().today).toBe('2026-11-18');
});

it('keeps the same signal value when nothing changed', () => {
  now = new Date(2026, 10, 16, 10, 0, 0);
  const clock = setup();
  const first = clock.clock();
  clock.refresh();
  expect(clock.clock()).toBe(first);
});

it('removes its timer and listeners on destroy', () => {
  now = new Date(2026, 10, 16, 10, 0, 0);
  const clock = setup();
  TestBed.resetTestingModule();
  expect(vi.getTimerCount()).toBe(0);
  now = new Date(2026, 10, 17, 10, 0, 0);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(clock.clock().today).toBe('2026-11-16');
});

it('ticks every minute while any holder asks, and stops once all released', () => {
  now = new Date(2026, 10, 16, 14, 29, 30);
  const clock = setup();
  const a = {};
  const b = {};
  clock.holdMinuteTicks(a, true);
  clock.holdMinuteTicks(b, true);
  clock.holdMinuteTicks(a, false);
  expect(clock.minuteTicks()).toBe(true);
  now = new Date(2026, 10, 16, 14, 30, 0);
  vi.advanceTimersByTime(30_000);
  expect(clock.clock().nowMinute).toBe(
    new Date(2026, 10, 16, 14, 30).getTime(),
  );
  clock.releaseMinuteTicks(b);
  expect(clock.minuteTicks()).toBe(false);
  now = new Date(2026, 10, 16, 14, 31, 0);
  vi.advanceTimersByTime(60_000);
  expect(clock.clock().nowMinute).toBe(
    new Date(2026, 10, 16, 14, 30).getTime(),
  );
});
