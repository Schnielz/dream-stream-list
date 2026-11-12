import { prefersReducedMotion } from './row-motion';

/**
 * #184/AC 11: rows glide to their new place after a local reorder (FLIP:
 * First, Last, Invert, Play) with the Web Animations API, no package.
 */
export const FLIP_DURATION_MS = 380;
/**
 * Calm ease-out (#187: 200 ms felt hectic on the phone). The collapse
 * timings of AC 10 (row-motion.ts) stay unchanged.
 */
export const FLIP_EASING = 'ease-out';
/** More moving rows than this jump without animation (keeps it cheap). */
export const MAX_FLIP_ROWS = 30;
/** An arm whose order change never arrives (offline, rejected) expires. */
export const FLIP_ARM_TTL_MS = 10_000;

/**
 * Vertical extent in viewport (client) coordinates: what the user sees, so
 * a scroll change between First and Last is part of the glide.
 */
export interface RowBox {
  readonly top: number;
  readonly bottom: number;
}
/** Row boxes by id plus the part of the content the user can see. */
export interface RowLayout {
  readonly boxes: ReadonlyMap<string, RowBox>;
  readonly view: RowBox;
}
export interface FlipMove {
  readonly id: string;
  /** Old minus new top: the row starts translated by this and glides to 0. */
  readonly dy: number;
}

const overlaps = (box: RowBox, view: RowBox): boolean =>
  box.bottom > view.top && box.top < view.bottom;

/**
 * Rows present before and after that changed their position and are visible
 * at least at one end. Rows that only appear or disappear belong to the
 * enter/leave animation. Too many moving rows: none animates.
 */
export function flipMoves(
  first: RowLayout,
  last: RowLayout,
  maxRows = MAX_FLIP_ROWS,
): FlipMove[] {
  const moves: FlipMove[] = [];
  for (const [id, to] of last.boxes) {
    const from = first.boxes.get(id);
    if (!from) continue;
    const dy = from.top - to.top;
    if (Math.abs(dy) < 1) continue;
    if (!overlaps(from, first.view) && !overlaps(to, last.view)) continue;
    moves.push({ id, dy });
  }
  return moves.length > maxRows ? [] : moves;
}

/**
 * A drop: the dragged rows (in list order) start stacked at the drop line
 * instead of their old slot, so they glide from where they were let go.
 */
export function startRowsAt(
  layout: RowLayout,
  ids: readonly string[],
  top: number,
): RowLayout {
  const boxes = new Map(layout.boxes);
  let y = top;
  for (const id of ids) {
    const box = boxes.get(id);
    if (!box) continue;
    const height = box.bottom - box.top;
    boxes.set(id, { top: y, bottom: y + height });
    y += height;
  }
  return { boxes, view: layout.view };
}

/** The part of the scrolling `viewport` inside the window, on screen. */
export function visibleArea(viewport: HTMLElement): RowBox {
  const frame = viewport.getBoundingClientRect();
  return {
    top: Math.max(frame.top, 0),
    bottom: Math.min(frame.bottom, window.innerHeight),
  };
}

/**
 * Measures `rows` where they are on screen; the visible part is the list
 * frame clipped to the window, so a list scrolled with the page still
 * counts only what the user sees.
 */
export function measureRows(
  viewport: HTMLElement,
  rows: Iterable<readonly [string, HTMLElement]>,
): RowLayout {
  const boxes = new Map<string, RowBox>();
  for (const [id, row] of rows) {
    const box = row.getBoundingClientRect();
    boxes.set(id, { top: box.top, bottom: box.bottom });
  }
  return { boxes, view: visibleArea(viewport) };
}

/** A local move before its render: visible rows and where they were. */
export interface LocalMove {
  /** Expiry (ms timestamp): a later render is not the move's. */
  readonly until: number;
  /** Visible entry ids in order before the move. */
  readonly ids: readonly string[];
  /** Row boxes in viewport coordinates before the move. */
  readonly boxes: ReadonlyMap<string, RowBox>;
  /** Top of the list frame in viewport coordinates before the move. */
  readonly frameTop: number;
}

/** The same ids in any order: a pure reorder of the rendered rows. */
export function sameMembers(
  before: readonly string[],
  after: readonly string[],
): boolean {
  if (before.length !== after.length) return false;
  const set = new Set(before);
  return after.every((id) => set.has(id));
}

/**
 * A scroll anchor for the render of a local move that also brings rows
 * added or removed elsewhere: the topmost row reaching into the frame
 * before the move whose place among the rows present before and after is
 * unchanged (not a moved row or one it passed), with its old offset to the
 * frame top.
 */
export function steadyAnchor(
  move: LocalMove,
  after: readonly string[],
): { id: string; offset: number } | null {
  const now = new Set(after);
  const kept = move.ids.filter((id) => now.has(id));
  const keptSet = new Set(kept);
  const order = after.filter((id) => keptSet.has(id));
  let best: { id: string; offset: number } | null = null;
  kept.forEach((id, index) => {
    const box = move.boxes.get(id);
    if (order[index] !== id || !box || box.bottom <= move.frameTop) return;
    const offset = box.top - move.frameTop;
    if (!best || offset < best.offset) best = { id, offset };
  });
  return best;
}

/**
 * Holds the First layout of one local order change and plays the glide
 * when the new order is rendered. Only local moves arm it, so a reorder
 * from polling or another device simply jumps.
 */
export class RowFlip {
  private first: {
    readonly stream: string;
    readonly layout: RowLayout;
    readonly timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private readonly running = new Map<Element, Animation>();

  constructor(
    private readonly reducedMotion: () => boolean = prefersReducedMotion,
    private readonly ttlMs = FLIP_ARM_TTL_MS,
  ) {}

  get armed(): boolean {
    return !!this.first;
  }

  /** Records the First positions; stops glides still in flight. */
  arm(stream: string, layout: RowLayout): void {
    this.cancel();
    if (this.reducedMotion()) return;
    const timer = setTimeout(() => {
      if (this.first?.timer === timer) this.first = null;
    }, this.ttlMs);
    this.first = { stream, layout, timer };
  }

  /** Inverts and plays every moved row; disarms in any case. */
  play(
    stream: string,
    last: RowLayout,
    rows: ReadonlyMap<string, HTMLElement>,
  ): FlipMove[] {
    const first = this.first;
    this.disarm();
    if (!first || first.stream !== stream || this.reducedMotion()) return [];
    const moves = flipMoves(first.layout, last);
    for (const { id, dy } of moves) {
      const row = rows.get(id);
      if (!row || typeof row.animate !== 'function') continue;
      const animation = row.animate(
        [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
        { duration: FLIP_DURATION_MS, easing: FLIP_EASING },
      );
      this.running.set(row, animation);
      animation.onfinish = () => {
        if (this.running.get(row) === animation) this.running.delete(row);
      };
    }
    return moves;
  }

  /** A row that starts collapsing (AC 10) must not glide at the same time. */
  release(row: Element): void {
    this.running.get(row)?.cancel();
    this.running.delete(row);
  }

  /** New reorder, stream switch, destroy: no glide outlives its cause. */
  cancel(): void {
    this.disarm();
    for (const animation of this.running.values()) animation.cancel();
    this.running.clear();
  }

  private disarm(): void {
    if (this.first) clearTimeout(this.first.timer);
    this.first = null;
  }
}
