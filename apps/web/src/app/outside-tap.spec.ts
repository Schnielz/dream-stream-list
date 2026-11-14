import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OUTSIDE_TAP_CLICK_MS, watchOutsideTap } from './outside-tap';

/** A pointer event with `pointerId` (jsdom may lack PointerEvent). */
function pointer(type: string, pointerId: number): Event {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    detail: 1,
  });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
}
/** A click as the browser sends it after a key press or `el.click()`. */
function keyboardClick(): Event {
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    detail: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: -1 });
  return event;
}

describe('watchOutsideTap (#199)', () => {
  let open: boolean;
  let stop: () => void;
  let popup: HTMLElement;
  let below: HTMLButtonElement;
  const clicked = vi.fn();
  const close = vi.fn(() => (open = false));

  beforeEach(() => {
    vi.useFakeTimers();
    open = true;
    clicked.mockClear();
    close.mockClear();
    popup = document.createElement('div');
    below = document.createElement('button');
    below.addEventListener('click', clicked);
    document.body.append(popup, below);
    stop = watchOutsideTap({
      isOpen: () => open,
      isInside: (target) => target instanceof Node && popup.contains(target),
      close,
    });
  });
  afterEach(() => {
    stop();
    popup.remove();
    below.remove();
    vi.useRealTimers();
  });

  it('closes on an outside tap and swallows that gesture including its click', () => {
    expect(below.dispatchEvent(pointer('pointerdown', 3))).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
    below.dispatchEvent(pointer('pointerup', 3));
    below.dispatchEvent(pointer('click', 3));
    expect(clicked).not.toHaveBeenCalled();
    // The next tap works normally.
    below.dispatchEvent(pointer('pointerdown', 4));
    below.dispatchEvent(pointer('pointerup', 4));
    below.dispatchEvent(pointer('click', 4));
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('ignores taps inside the popup', () => {
    expect(popup.dispatchEvent(pointer('pointerdown', 1))).toBe(true);
    expect(close).not.toHaveBeenCalled();
  });

  it('does not swallow a keyboard click after a gesture that ended in pointercancel', () => {
    below.dispatchEvent(pointer('pointerdown', 2));
    below.dispatchEvent(pointer('pointercancel', 2));
    below.dispatchEvent(keyboardClick());
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('does not swallow a programmatic click after pointercancel, even much later', () => {
    below.dispatchEvent(pointer('pointerdown', 2));
    below.dispatchEvent(pointer('pointercancel', 2));
    vi.advanceTimersByTime(10_000);
    below.click();
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('ends swallowing on a key press', () => {
    below.dispatchEvent(pointer('pointerdown', 2));
    below.dispatchEvent(pointer('pointerup', 2));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    below.dispatchEvent(keyboardClick());
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('does not swallow a keyboard click that comes while the tap is still pending', () => {
    below.dispatchEvent(pointer('pointerdown', 2));
    below.dispatchEvent(pointer('pointerup', 2));
    below.dispatchEvent(keyboardClick());
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('forgets a gesture whose click does not arrive within the window', () => {
    below.dispatchEvent(pointer('pointerdown', 2));
    below.dispatchEvent(pointer('pointerup', 2));
    vi.advanceTimersByTime(OUTSIDE_TAP_CLICK_MS);
    below.dispatchEvent(pointer('click', 2));
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('does not swallow the click of another pointer', () => {
    below.dispatchEvent(pointer('pointerdown', 2));
    below.dispatchEvent(pointer('pointerup', 2));
    below.dispatchEvent(pointer('click', 7));
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('removes its listeners when stopped', () => {
    stop();
    expect(below.dispatchEvent(pointer('pointerdown', 2))).toBe(true);
    expect(close).not.toHaveBeenCalled();
  });
});
