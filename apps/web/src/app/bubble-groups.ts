/** A visible row, as far as grouping needs it. */
export interface GroupRow {
  readonly id: string;
  readonly heading: boolean;
  /** Name of another account that added it; `null` for own entries. */
  readonly author: string | null;
}

export interface GroupPlace {
  readonly first: boolean;
  readonly last: boolean;
}

/**
 * #420: runs of adjacent items form one group of bubbles; a heading or
 * another author starts a new one. Headings get no entry.
 */
export function groupBubbles(
  rows: readonly GroupRow[],
): ReadonlyMap<string, GroupPlace> {
  const places = new Map<string, GroupPlace>();
  const joins = (row: GroupRow, other: GroupRow | undefined) =>
    !!other && !other.heading && other.author === row.author;
  rows.forEach((row, index) => {
    if (row.heading) return;
    places.set(row.id, {
      first: !joins(row, rows[index - 1]),
      last: !joins(row, rows[index + 1]),
    });
  });
  return places;
}
