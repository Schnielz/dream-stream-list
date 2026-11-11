import { formatDate } from '@angular/common';
import '@angular/common/locales/global/de';
import type { Entry } from '@dream-stream/contracts';
import { entryLinks, linkSegments, type EntryLink } from './links';

/** The moved block always retains stream order, not selection-click order. */
export function moveEntries(
  order: string[],
  ids: Set<string>,
  target: string,
  after: boolean,
): string[] {
  if (ids.has(target) || !order.includes(target)) return order;
  const rest = order.filter((id) => !ids.has(id));
  rest.splice(
    rest.indexOf(target) + Number(after),
    0,
    ...order.filter((id) => ids.has(id)),
  );
  return rest;
}

export interface SearchPart {
  text: string;
  hit: number;
  /** A URL shown in compact form (only without a search query). */
  link?: boolean;
}
export function searchStream(
  entries: Entry[],
  query: string,
): {
  rows: {
    entry: Entry;
    parts: SearchPart[];
    dateParts?: SearchPart[];
    links: EntryLink[];
  }[];
  hits: { entryId: string; part: number }[];
} {
  const hits: { entryId: string; part: number }[] = [];
  // Literal matching; text is rendered through Angular interpolation, never HTML.
  const pattern = query
    ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    : null;
  const rows = entries.map((entry) => {
    const split = (text: string): SearchPart[] => {
      const parts: SearchPart[] = [];
      let at = 0;
      for (const match of pattern ? text.matchAll(pattern) : []) {
        if (match.index > at)
          parts.push({ text: text.slice(at, match.index), hit: -1 });
        parts.push({ text: match[0], hit: hits.length });
        hits.push({ entryId: entry.entryId, part: parts.length - 1 });
        at = match.index + match[0].length;
      }
      if (at < text.length || !parts.length)
        parts.push({ text: text.slice(at), hit: -1 });
      return parts;
    };
    // A search shows the full text so every hit stays visible; otherwise
    // URLs are shown in compact form (display only, #126).
    const parts = pattern
      ? split(entry.content.text)
      : linkSegments(entry.content.text).map((segment) =>
          segment.link
            ? { text: segment.text, hit: -1, link: true }
            : { text: segment.text, hit: -1 },
        );
    const links = entryLinks(entry.content.text);
    return entry.type === 'heading'
      ? {
          entry,
          parts,
          links,
          dateParts: split(formatDate(entry.createdAt, 'dd.MM.yyyy', 'de')),
        }
      : { entry, parts, links };
  });
  return { rows, hits };
}
