import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FLIP_DURATION_MS,
  FLIP_EASING,
  RowFlip,
  flipMoves,
  measureRows,
  sameMembers,
  startRowsAt,
  steadyAnchor,
  type RowLayout,
} from './row-flip';

const layout = (
  tops: Record<string, number>,
  view = { top: 0, bottom: 800 },
  height = 40,
): RowLayout => ({
  boxes: new Map(
    Object.entries(tops).map(([id, top]) => [
      id,
      { top, bottom: top + height },
    ]),
  ),
  view,
});

describe('flipMoves (#184, AC 11)', () => {
  it('inverts every row that changed its position', () => {
    const moves = flipMoves(
      layout({ a: 0, b: 40, c: 80 }),
      layout({ b: 0, a: 40, c: 80 }),
    );
    expect(moves).toEqual([
      { id: 'b', dy: 40 },
      { id: 'a', dy: -40 },
    ]);
  });

  it('ignores rows that only appear or disappear (enter/leave own them)', () => {
    expect(
      flipMoves(layout({ a: 0, gone: 40 }), layout({ a: 0, fresh: 40 })),
    ).toEqual([]);
  });

  it('skips rows outside the visible area before and after the move', () => {
    const moves = flipMoves(
      layout({ a: 0, far: 2_000, farther: 2_040 }, { top: 0, bottom: 400 }),
      layout({ a: 40, far: 2_040, farther: 2_000 }, { top: 0, bottom: 400 }),
    );
    expect(moves.map((move) => move.id)).toEqual(['a']);
    // A row that slides into the visible area is animated.
    expect(
      flipMoves(
        layout({ in: 2_000 }, { top: 0, bottom: 400 }),
        layout({ in: 100 }, { top: 0, bottom: 400 }),
      ),
    ).toEqual([{ id: 'in', dy: 1_900 }]);
  });

  it('animates nothing when more rows move than the limit', () => {
    const many = (offset: number) =>
      layout(
        Object.fromEntries(
          Array.from({ length: 5 }, (_, i) => [`r${i}`, i * 40 + offset]),
        ),
      );
    expect(flipMoves(many(0), many(40), 4)).toEqual([]);
    expect(flipMoves(many(0), many(40), 5)).toHaveLength(5);
  });
});

describe('startRowsAt (#184, AC 11)', () => {
  it('stacks dropped rows at the drop line, other rows keep their box', () => {
    const dropped = startRowsAt(
      layout({ a: 0, b: 40, c: 80 }),
      ['a', 'b'],
      120,
    );
    expect(dropped.boxes.get('a')).toEqual({ top: 120, bottom: 160 });
    expect(dropped.boxes.get('b')).toEqual({ top: 160, bottom: 200 });
    expect(dropped.boxes.get('c')).toEqual({ top: 80, bottom: 120 });
    // The dropped rows glide up from the line into their new slots.
    expect(
      flipMoves(dropped, layout({ c: 0, a: 40, b: 80 })).map((m) => m.dy),
    ).toEqual([80, 80, 80]);
  });
});

describe('measureRows (#184, AC 11)', () => {
  const at = (top: number, height: number) =>
    ({ top, bottom: top + height }) as DOMRect;
  const element = (box: DOMRect, scrollTop = 0): HTMLElement => {
    const el = document.createElement('div');
    el.getBoundingClientRect = () => box;
    Object.defineProperty(el, 'scrollTop', { value: scrollTop });
    return el;
  };

  it('measures on-screen positions, so a scroll change between First and Last is part of the glide', () => {
    const viewport = element(at(50, 400), 500);
    const first = measureRows(viewport, [['a', element(at(60, 40))]]);
    // The list scrolled by 45 px while the row moved one slot (40 px) up:
    // on screen it travelled 85 px, not 40.
    const scrolled = element(at(50, 400), 545);
    const last = measureRows(scrolled, [['a', element(at(-25, 40))]]);
    expect(first.boxes.get('a')).toEqual({ top: 60, bottom: 100 });
    expect(flipMoves(first, last)).toEqual([{ id: 'a', dy: 85 }]);
  });

  it('clips the visible area to the list frame and the window', () => {
    const viewport = element(at(-100, 2_000), 300);
    const { view } = measureRows(viewport, []);
    expect(view).toEqual({ top: 0, bottom: window.innerHeight });
  });
});

describe('RowFlip (#184, AC 11)', () => {
  const animations: {
    el: Element;
    frames: Keyframe[];
    options: unknown;
    cancel: () => void;
  }[] = [];
  const row = (id: string): HTMLElement => {
    const el = document.createElement('li');
    el.dataset['entryId'] = id;
    el.animate = (frames, options) => {
      const animation = {
        el,
        frames: frames as Keyframe[],
        options,
        cancel: vi.fn(),
        onfinish: null,
      };
      animations.push(animation);
      return animation as unknown as Animation;
    };
    return el;
  };

  beforeEach(() => {
    animations.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('plays a translateY FLIP from the old position for the moved rows', () => {
    const flip = new RowFlip(() => false);
    const rows = new Map([
      ['a', row('a')],
      ['b', row('b')],
    ]);
    flip.arm('s', layout({ a: 0, b: 40 }));
    expect(flip.play('s', layout({ b: 0, a: 40 }), rows)).toEqual([
      { id: 'b', dy: 40 },
      { id: 'a', dy: -40 },
    ]);
    expect(animations[0]).toMatchObject({
      el: rows.get('b'),
      frames: [
        { transform: 'translateY(40px)' },
        { transform: 'translateY(0)' },
      ],
      options: { duration: FLIP_DURATION_MS, easing: FLIP_EASING },
    });
    // #187: slower and calm, roughly 350–400 ms with an ease-out curve.
    expect(FLIP_DURATION_MS).toBeGreaterThanOrEqual(350);
    expect(FLIP_DURATION_MS).toBeLessThanOrEqual(400);
    expect(FLIP_EASING).toBe('ease-out');
    expect(flip.armed).toBe(false);
  });

  it('does nothing with reduced motion', () => {
    const flip = new RowFlip(() => true);
    const rows = new Map([['a', row('a')]]);
    flip.arm('s', layout({ a: 0 }));
    expect(flip.play('s', layout({ a: 40 }), rows)).toEqual([]);
    expect(animations).toHaveLength(0);
  });

  it('plays only for the stream it was armed in and only once', () => {
    const flip = new RowFlip(() => false);
    const rows = new Map([['a', row('a')]]);
    flip.arm('s', layout({ a: 0 }));
    expect(flip.play('t', layout({ a: 40 }), rows)).toEqual([]);
    expect(flip.play('s', layout({ a: 40 }), rows)).toEqual([]);
  });

  it('expires an arm that never saw its order change', () => {
    vi.useFakeTimers();
    const flip = new RowFlip(() => false, 1_000);
    flip.arm('s', layout({ a: 0 }));
    vi.advanceTimersByTime(1_001);
    expect(flip.armed).toBe(false);
    expect(
      flip.play('s', layout({ a: 40 }), new Map([['a', row('a')]])),
    ).toEqual([]);
  });

  it('cancels running animations on a new arm, on cancel and per row', () => {
    const flip = new RowFlip(() => false);
    const rows = new Map([
      ['a', row('a')],
      ['b', row('b')],
    ]);
    flip.arm('s', layout({ a: 0, b: 40 }));
    flip.play('s', layout({ b: 0, a: 40 }), rows);
    expect(animations).toHaveLength(2);
    // A collapsing row must not also glide.
    flip.release(rows.get('a')!);
    expect(animations[1]!.cancel).toHaveBeenCalledTimes(1);
    expect(animations[0]!.cancel).not.toHaveBeenCalled();
    flip.arm('s', layout({ a: 40, b: 0 }));
    expect(animations[0]!.cancel).toHaveBeenCalledTimes(1);
    flip.cancel();
    expect(flip.armed).toBe(false);
  });
});

describe('scroll anchor of a local move (#184, AC 11)', () => {
  // a..f at 40 px, the list scrolled so that c is at the frame top (100).
  const move = (ids: string[]) => ({
    until: Infinity,
    ids,
    boxes: layout(Object.fromEntries(ids.map((id, i) => [id, 20 + i * 40])))
      .boxes,
    frameTop: 100,
  });
  const before = ['a', 'b', 'c', 'd', 'e', 'f'];

  it('recognises a pure reorder by its rows', () => {
    expect(sameMembers(before, ['a', 'b', 'd', 'c', 'e', 'f'])).toBe(true);
    expect(sameMembers(before, ['n', ...before])).toBe(false);
    expect(sameMembers(before, before.slice(1))).toBe(false);
  });

  it('anchors on the topmost visible row the move did not touch', () => {
    // c and d swapped, n added above: a and b were above the frame, so e.
    expect(
      steadyAnchor(move(before), ['n', 'a', 'b', 'd', 'c', 'e', 'f']),
    ).toEqual({ id: 'e', offset: 80 });
    // b removed elsewhere, d and e swapped: c stays the anchor.
    expect(steadyAnchor(move(before), ['a', 'c', 'e', 'd', 'f'])).toEqual({
      id: 'c',
      offset: 0,
    });
  });

  it('accepts a row only partly visible at the top', () => {
    // Frame top at 90: b (60..100) still reaches 10 px into it.
    const partly = { ...move(before), frameTop: 90 };
    expect(steadyAnchor(partly, ['n', ...before])).toEqual({
      id: 'b',
      offset: -30,
    });
  });

  it('finds none when every visible row moved', () => {
    expect(steadyAnchor(move(['c', 'd']), ['n', 'd', 'c'])).toBeNull();
  });
});
