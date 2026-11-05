import { formatDate } from '@angular/common';
import '@angular/common/locales/global/de';
import type { Entry } from '@dream-stream/contracts';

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
}
export function searchStream(
  entries: Entry[],
  query: string,
): {
  rows: { entry: Entry; parts: SearchPart[]; dateParts?: SearchPart[] }[];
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
    const parts = split(entry.content.text);
    return entry.type === 'heading'
      ? {
          entry,
          parts,
          dateParts: split(formatDate(entry.createdAt, 'dd.MM.yyyy', 'de')),
        }
      : { entry, parts };
  });
  return { rows, hits };
}
