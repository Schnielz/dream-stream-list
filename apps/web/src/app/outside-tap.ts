/** After pointerup, the click of the same gesture arrives within this time. */
export const OUTSIDE_TAP_CLICK_MS = 500;

export interface OutsideTapOptions {
  /** Whether the popup is open (only then an outside tap closes it). */
  readonly isOpen: () => boolean;
  /** Whether the event target lies inside the popup or its toggle. */
  readonly isInside: (target: EventTarget | null) => boolean;
  /** Closes the popup; called once per outside tap. */
  readonly close: () => void;
}

interface SwallowedGesture {
  readonly pointerId: number;
  /** pointerup seen: only the following click is still swallowed. */
  ended: boolean;
}

/**
 * #199: a tap/click outside an open popup only closes it. Capture listeners
 * on `target` run before any handler underneath and swallow the rest of that
 * pointer gesture (focus move, mouse compat events and its click), so nothing
 * below is checked or opened. Only the click of the same gesture is
 * swallowed: a gesture that ends in pointercancel (touch scroll), any key
 * press and keyboard/programmatic clicks end the swallowing at once.
 * Returns a function that removes the listeners.
 */
export function watchOutsideTap(
  options: OutsideTapOptions,
  target: Window = window,
): () => void {
  let gesture: SwallowedGesture | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const forget = () => {
    gesture = null;
    clearTimeout(timer);
  };
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };
  const ownPointer = (event: PointerEvent) =>
    gesture?.pointerId === event.pointerId;

  const onPointerDown = (event: PointerEvent) => {
    forget();
    if (!options.isOpen() || options.isInside(event.target)) return;
    options.close();
    gesture = { pointerId: event.pointerId, ended: false };
    swallow(event);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!gesture || !ownPointer(event)) return;
    swallow(event);
    gesture.ended = true;
    // A click that does not come within the window is not this gesture's.
    clearTimeout(timer);
    timer = setTimeout(forget, OUTSIDE_TAP_CLICK_MS);
  };
  const onPointerCancel = (event: PointerEvent) => {
    // A scroll took the gesture over: no click follows.
    if (gesture && ownPointer(event)) forget();
  };
  const onMouse = (event: MouseEvent) => {
    if (gesture) swallow(event);
  };
  const onClick = (event: MouseEvent) => {
    if (!gesture) return;
    const own = gesture.ended && fromPointer(event, gesture.pointerId);
    forget();
    if (own) swallow(event);
  };

  const listeners = [
    ['pointerdown', onPointerDown],
    ['pointerup', onPointerUp],
    ['pointercancel', onPointerCancel],
    ['mousedown', onMouse],
    ['mouseup', onMouse],
    ['click', onClick],
    ['keydown', forget],
  ] as const;
  for (const [type, listener] of listeners)
    target.addEventListener(type, listener as EventListener, true);
  return () => {
    forget();
    for (const [type, listener] of listeners)
      target.removeEventListener(type, listener as EventListener, true);
  };
}

/**
 * Whether a click comes from the pointer `pointerId`. Keyboard and
 * programmatic clicks have no pointer (pointerId -1) and `detail` 0.
 */
function fromPointer(event: MouseEvent, pointerId: number): boolean {
  const id = (event as Partial<PointerEvent>).pointerId;
  if (typeof id === 'number' && id >= 0) return id === pointerId;
  return event.detail > 0;
}
