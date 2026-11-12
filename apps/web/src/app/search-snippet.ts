/**
 * Snippet and highlight building for the cross-stream search (#179, ADR-27).
 * Pure functions on plain text: the result is rendered segment by segment
 * through Angular interpolation, never as HTML, so neither entry text nor
 * query can inject markup. Used for server results and the offline cache.
 */

export interface TextRange {
  readonly start: number;
  readonly end: number;
}

export interface SnippetSegment {
  readonly text: string;
  readonly hit: boolean;
}

export interface Snippet {
  readonly segments: readonly SnippetSegment[];
  /** Text before the snippet was cut off (shown as leading „…“). */
  readonly cutStart: boolean;
  /** Text after the snippet was cut off (shown as trailing „…“). */
  readonly cutEnd: boolean;
}

/** Characters shown on each side of the first match (AC 2: about ±40). */
export const SNIPPET_RADIUS = 40;

/**
 * Folds text code point by code point with the German locale and remembers
 * where each folded code unit came from, so match offsets always refer to
 * the original text even when folding changes the length (e.g. „İ“).
 */
function fold(text: string): { folded: string; origin: number[] } {
  let folded = '';
  const origin: number[] = [];
  let index = 0;
  for (const char of text) {
    const lower = char.toLocaleLowerCase('de');
    folded += lower;
    for (let i = 0; i < lower.length; i++) origin.push(index);
    index += char.length;
  }
  origin.push(index);
  return { folded, origin };
}

/** Non-overlapping, case-insensitive (`de`) literal matches of `query`. */
export function findMatches(text: string, query: string): TextRange[] {
  const needle = fold(query).folded;
  if (!needle) return [];
  const { folded, origin } = fold(text);
  const ranges: TextRange[] = [];
  let from = 0;
  for (;;) {
    const at = folded.indexOf(needle, from);
    if (at < 0) return ranges;
    const start = origin[at]!;
    // End at the original code point after the last folded code unit.
    let end = origin[at + needle.length]!;
    if (end <= start) end = start + 1;
    ranges.push({ start, end });
    from = at + needle.length;
  }
}

/** True when `text` contains `query` under the same rules as the snippet. */
export function matchesQuery(text: string, query: string): boolean {
  return findMatches(text, query).length > 0;
}

const isSpace = (char: string | undefined) =>
  char !== undefined && /\s/u.test(char);

/**
 * Builds a one-line snippet around the first match: about `radius`
 * characters on each side, cut at word boundaries where possible, with
 * every match inside the window marked. Without a match the start of the
 * text is shown. Line breaks and runs of whitespace become one space.
 */
export function buildSnippet(
  text: string,
  query: string,
  radius: number = SNIPPET_RADIUS,
): Snippet {
  const matches = findMatches(text, query);
  const first = matches[0] ?? { start: 0, end: 0 };
  let start = Math.max(0, first.start - radius);
  let end = Math.min(text.length, first.end + radius);
  if (!matches.length) end = Math.min(text.length, 2 * radius);
  // Word boundaries: start after a space, end before one, never inside the
  // first match. A single word longer than the window is cut as is.
  if (start > 0 && !isSpace(text[start - 1])) {
    const space = text.slice(start, first.start).search(/\s/u);
    if (space >= 0) start += space + 1;
  }
  if (end < text.length && !isSpace(text[end])) {
    let space = end - 1;
    while (space >= first.end && !isSpace(text[space])) space--;
    if (space >= first.end) end = space;
  }
  // A match crossing the end of the window is shown completely.
  for (const match of matches)
    if (match.start < end && match.end > end) end = match.end;
  while (start < first.start && isSpace(text[start])) start++;
  while (end > first.end && isSpace(text[end - 1])) end--;

  const segments: SnippetSegment[] = [];
  const push = (from: number, to: number, hit: boolean) => {
    if (to <= from) return;
    const part = text.slice(from, to).replace(/\s+/gu, ' ');
    const last = segments[segments.length - 1];
    if (last && last.hit === hit)
      segments[segments.length - 1] = { text: last.text + part, hit };
    else segments.push({ text: part, hit });
  };
  let at = start;
  for (const match of matches) {
    if (match.end <= start || match.start >= end) continue;
    push(at, Math.max(at, match.start), false);
    push(Math.max(at, match.start), Math.min(end, match.end), true);
    at = Math.min(end, match.end);
  }
  push(at, end, false);
  return { segments, cutStart: start > 0, cutEnd: end < text.length };
}
