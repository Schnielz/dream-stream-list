import { formatDate } from '@angular/common';
import '@angular/common/locales/global/de';
import '@angular/common/locales/global/en-GB';
import type { Entry, Language } from '@dream-stream/contracts';
import { entryLinks, type EntryLink } from './links';
import { markMatches, markdownParts, type SearchPart } from './markdown-view';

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

export type { SearchPart };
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
    const mark = (parts: SearchPart[]): SearchPart[] => {
      if (!pattern) return parts;
      const visible = parts.map((part) => part.text).join('');
      const matches = [...visible.matchAll(pattern)].map((match) => ({
        start: match.index,
        end: match.index + match[0].length,
      }));
      const marked = markMatches(parts, matches, hits.length);
      for (let i = 0; i < matches.length; i++) {
        const hit = hits.length;
        const part = marked.findIndex((each) => each.hit === hit);
        hits.push({ entryId: entry.entryId, part });
      }
      return marked;
    };
    // A search shows the full text so every hit stays visible; otherwise
    // URLs are shown in compact form (display only, #126).
    const parts = mark(
      markdownParts(entry.content.text, { compact: !pattern }),
    );
    const links = entryLinks(entry.content.text);
    return entry.type === 'heading'
      ? {
          entry,
          parts,
          links,
          dateParts: mark([
            {
              text: formatDate(
                entry.createdAt,
                language === 'en' ? 'dd/MM/yyyy' : 'dd.MM.yyyy',
                language === 'en' ? 'en-GB' : 'de',
              ),
              hit: -1,
            },
          ]),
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
