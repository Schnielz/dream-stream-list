import { formatDate } from '@angular/common';
import '@angular/common/locales/global/de';
import '@angular/common/locales/global/en-GB';
import type { Entry, Language } from '@dream-stream/contracts';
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
  language: Language = 'de',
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
          dateParts: split(
            formatDate(
              entry.createdAt,
              language === 'en' ? 'dd/MM/yyyy' : 'dd.MM.yyyy',
              language === 'en' ? 'en-GB' : 'de',
            ),
          ),
        }
      : { entry, parts, links };
  });
  return { rows, hits };
}

/**
 * Arrow up/down on a drag handle: moves the block past the neighbouring
 * visible entry. Positions are computed in the full order, so entries hidden
 * by the view filter (#184) keep their place and are never lost.
 */
export function moveByKey(
  order: string[],
  visible: ReadonlySet<string>,
  ids: ReadonlySet<string>,
  up: boolean,
): string[] {
  const shown = order.filter((id) => visible.has(id) || ids.has(id));
  const indexes = shown.flatMap((entryId, i) => (ids.has(entryId) ? [i] : []));
  if (!indexes.length) return order;
  const target =
    shown[up ? Math.min(...indexes) - 1 : Math.max(...indexes) + 1];
  return target ? moveEntries(order, new Set(ids), target, !up) : order;
}

/**
 * Where focus goes when the row `id` is hidden: the next row that is still
 * shown, else the previous one, else null (caller picks a fallback).
 */
export function nextVisibleNeighbour(
  previous: readonly string[],
  id: string,
  shown: ReadonlySet<string>,
): string | null {
  const at = previous.indexOf(id);
  if (at < 0) return null;
  return (
    previous.slice(at + 1).find((other) => shown.has(other)) ??
    previous
      .slice(0, at)
      .reverse()
      .find((other) => shown.has(other)) ??
    null
  );
}
