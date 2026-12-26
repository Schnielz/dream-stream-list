/**
 * #386 (ADR-41): the visible parts of an entry text. Built from the parser's
 * runs, rendered through Angular templates only (`MarkdownText`), never HTML.
 */
import { markdownRuns, parseMarkdown } from '@dream-stream/contracts';
import { linkSegments } from './links';

export interface SearchPart {
  text: string;
  /** Index of the search hit this part belongs to, else -1. */
  hit: number;
  /** A markdown link label, or a URL shown in compact form. */
  link?: boolean;
  /** Target of a markdown link. */
  href?: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Set on all parts of a list line. */
  list?: 'bullet' | 'ordered';
  line?: number;
}

type Format = Omit<SearchPart, 'text' | 'hit'>;

const sameFormat = (a: Format, b: Format): boolean =>
  a.line === b.line &&
  a.href === b.href &&
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.strike === b.strike &&
  a.code === b.code;

/** Visible text split by format and list line. */
function formattedParts(text: string): SearchPart[] {
  const { blocks } = parseMarkdown(text);
  const parts: SearchPart[] = [];
  let line = 0;
  for (const run of markdownRuns(text)) {
    if (run.kind === 'marker' || run.kind === 'bullet') continue;
    // A line break belongs to the line it ends.
    while ((blocks[line + 1]?.start ?? Infinity) <= run.start) line += 1;
    const type = blocks[line]?.type;
    const part: SearchPart = {
      text: text.slice(run.start, run.end),
      hit: -1,
      ...(run.bold && { bold: true }),
      ...(run.italic && { italic: true }),
      ...(run.strike && { strike: true }),
      ...(run.code && { code: true }),
      ...(run.href !== null && { link: true, href: run.href }),
      ...(type && type !== 'paragraph' && { list: type, line }),
    };
    const last = parts.at(-1);
    if (last && sameFormat(last, part)) last.text += part.text;
    else parts.push(part);
  }
  return parts.length ? parts : [{ text: '', hit: -1 }];
}

/** `compact` shows bare URLs in short form (#126). */
export function markdownParts(
  text: string,
  { compact = false } = {},
): SearchPart[] {
  const parts = formattedParts(text);
  if (!compact) return parts;
  return parts.flatMap((part) =>
    part.link || part.code
      ? [part]
      : linkSegments(part.text).map((segment) => ({
          ...part,
          text: segment.text,
          ...(segment.link && { link: true }),
        })),
  );
}

/** Splits parts at match boundaries; match i gets the hit `firstHit + i`. */
export function markMatches(
  parts: readonly SearchPart[],
  matches: readonly { start: number; end: number }[],
  firstHit: number,
): SearchPart[] {
  const result: SearchPart[] = [];
  let at = 0;
  let next = 0;
  for (const part of parts) {
    const end = at + part.text.length;
    let from = at;
    const push = (to: number, hit: number) => {
      if (to > from)
        result.push({
          ...part,
          text: part.text.slice(from - at, to - at),
          hit,
        });
      from = Math.max(from, to);
    };
    while (next < matches.length && matches[next]!.start < end) {
      const match = matches[next]!;
      push(match.start, -1);
      push(Math.min(match.end, end), firstHit + next);
      if (match.end > end) break;
      next += 1;
    }
    push(end, -1);
    if (!part.text) result.push(part);
    at = end;
  }
  return result;
}
