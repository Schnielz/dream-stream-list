import type { AnimationCallbackEvent } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_REVEAL_ROWS,
  RowMotion,
  shouldAnimateHide,
  shouldAnimateReveal,
  type RenderedRows,
} from './row-motion';

const rendered: RenderedRows = {
  stream: 's',
  live: new Set(['a', 'b', 'c']),
  visible: new Set(['a', 'b']),
};

describe('row motion decisions (#184, AC 10)', () => {
  const hide = (overrides: Partial<Parameters<typeof shouldAnimateHide>[0]>) =>
    shouldAnimateHide({
      entryId: 'a',
      stream: 's',
      live: new Set(['a', 'b']),
      visible: new Set(['b']),
      sameFilter: true,
      rendered,
      ...overrides,
    });

  it('animates a row sorted out by a check change', () => {
    expect(hide({})).toBe(true);
  });

  it('removes at once when the filter itself changed, on delete or stream switch', () => {
    expect(hide({ sameFilter: false })).toBe(false);
    expect(hide({ live: new Set(['b']) })).toBe(false);
    expect(hide({ stream: 't' })).toBe(false);
    expect(hide({ visible: new Set(['a', 'b']) })).toBe(false);
  });

  it('reveals rows that were hidden or just deleted, never on a first render', () => {
    const reveal = (entryId: string, stream = 's', removed: string[] = []) =>
      shouldAnimateReveal({
        entryId,
        stream,
        rendered,
        recentlyRemoved: new Set(removed),
      });
    expect(reveal('c')).toBe(true);
    expect(reveal('a')).toBe(false);
    expect(reveal('new')).toBe(false);
    expect(reveal('gone', 's', ['gone'])).toBe(true);
    expect(reveal('c', 't')).toBe(false);
  });
});

describe('RowMotion (#184, AC 10)', () => {
  let row: HTMLLIElement;
  let complete: ReturnType<typeof vi.fn>;
  const event = (target: Element): AnimationCallbackEvent => ({
    target,
    animationComplete: complete as unknown as () => void,
  });
  beforeEach(() => {
    vi.useFakeTimers();
    row = document.createElement('li');
    row.dataset['entryId'] = 'a';
    const label = document.createElement('label');
    label.className = 'check-target';
    const box = document.createElement('input');
    box.type = 'checkbox';
    label.append(box);
    row.append(label);
    document.body.append(row);
    complete = vi.fn();
  });
  afterEach(() => {
    row.remove();
    vi.useRealTimers();
  });

  it('removes at once with reduced motion', () => {
    const motion = new RowMotion(() => true);
    motion.leave(event(row), 'a', true);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(row.classList.contains('row-leave')).toBe(false);
    expect(motion.leavingCount).toBe(0);
  });

  it('removes at once when the row is not sorted out by the filter', () => {
    const motion = new RowMotion(() => false);
    motion.leave(event(row), 'a', false);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('shows the checked ghost, then releases it on its animation end', () => {
    const motion = new RowMotion(() => false);
    motion.leave(event(row), 'a', true);
    expect(complete).not.toHaveBeenCalled();
    expect(row.classList.contains('row-leave')).toBe(true);
    expect(row.classList.contains('done')).toBe(true);
    expect(row.querySelector('input')!.checked).toBe(true);
    // The ghost is no entry row any more and not reachable.
    expect(row.hasAttribute('data-entry-id')).toBe(false);
    expect(row.getAttribute('data-leaving-id')).toBe('a');
    expect(row.getAttribute('aria-hidden')).toBe('true');
    expect(row.inert).toBe(true);
    // A child's animation does not end the row's own animation.
    row
      .querySelector('label')!
      .dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(complete).not.toHaveBeenCalled();
    row.dispatchEvent(new Event('animationend'));
    expect(complete).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(motion.leavingCount).toBe(0);
  });

  it('never waits forever: the fallback timer releases the ghost', () => {
    const motion = new RowMotion(() => false, 900);
    motion.leave(event(row), 'a', true);
    vi.advanceTimersByTime(899);
    expect(complete).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('drops the ghost at once when the same entry comes back (no duplicate)', async () => {
    const motion = new RowMotion(() => false);
    motion.leave(event(row), 'a', true);
    const again = document.createElement('li');
    document.body.append(again);
    motion.enter(event(again), 'a', true);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(motion.leavingCount).toBe(0);
    await Promise.resolve();
    expect(again.classList.contains('row-reveal')).toBe(true);
    again.dispatchEvent(new Event('animationend'));
    expect(again.classList.contains('row-reveal')).toBe(false);
    again.remove();
  });

  it('keeps independent ghosts for rapid successive checks', () => {
    const motion = new RowMotion(() => false);
    const other = document.createElement('li');
    document.body.append(other);
    const completeOther = vi.fn();
    motion.leave(event(row), 'a', true);
    motion.leave(
      { target: other, animationComplete: completeOther },
      'b',
      true,
    );
    expect(motion.leavingCount).toBe(2);
    motion.finishAll();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(completeOther).toHaveBeenCalledTimes(1);
    expect(motion.leavingCount).toBe(0);
    other.remove();
  });

  it('reveals without animation under reduced motion', async () => {
    const motion = new RowMotion(() => true);
    motion.enter(event(row), 'a', true);
    await Promise.resolve();
    expect(row.classList.contains('row-reveal')).toBe(false);
  });

  it('a ghost of a queued creation is no queued row any more', () => {
    row.removeAttribute('data-entry-id');
    row.dataset['queuedKey'] = 'queued:wait:1';
    new RowMotion(() => false).leave(event(row), 'queued:wait:1', true);
    expect(row.hasAttribute('data-queued-key')).toBe(false);
    expect(row.getAttribute('data-leaving-id')).toBe('queued:wait:1');
  });

  it('skips the reveal when more rows than the limit enter at once', async () => {
    const motion = new RowMotion(() => false);
    const many = Array.from({ length: MAX_REVEAL_ROWS + 1 }, () => {
      const li = document.createElement('li');
      document.body.append(li);
      return li;
    });
    many.forEach((li, i) => motion.enter(event(li), `r${i}`, true));
    await Promise.resolve();
    expect(many.some((li) => li.classList.contains('row-reveal'))).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    // Up to the limit, all rows of the batch expand.
    const few = many.slice(0, MAX_REVEAL_ROWS);
    few.forEach((li, i) => motion.enter(event(li), `r${i}`, true));
    await Promise.resolve();
    expect(few.every((li) => li.classList.contains('row-reveal'))).toBe(true);
    many.forEach((li) => li.remove());
    motion.finishAll();
  });

  it('finishAll clears reveal fallback timers and reveal classes', async () => {
    const motion = new RowMotion(() => false);
    motion.enter(event(row), 'a', true);
    await Promise.resolve();
    expect(row.classList.contains('row-reveal')).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    motion.finishAll();
    expect(vi.getTimerCount()).toBe(0);
    expect(row.classList.contains('row-reveal')).toBe(false);
    // A batch still waiting for its microtask is dropped as well.
    motion.enter(event(row), 'a', true);
    motion.finishAll();
    await Promise.resolve();
    expect(row.classList.contains('row-reveal')).toBe(false);
  });
});
