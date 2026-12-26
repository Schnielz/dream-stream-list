import {
  CONTRACT_LIMITS,
  stripMarkdown,
  type SearchResponse,
} from '@dream-stream/contracts';

/** A member stream with its live order, as stored. */
export interface SearchableStream {
  readonly streamId: string;
  readonly name: string;
  readonly order: readonly string[];
}

/** A live entry of one of those streams, as stored. */
export interface SearchableEntry {
  readonly entryId: string;
  readonly streamId: string;
  readonly type: 'item' | 'heading';
  readonly text: string;
  readonly checked: boolean | null;
}

/**
 * Case-insensitive literal matching with the German locale (ADR-27). SQL
 * `lower()`/`LIKE` only fold ASCII, so umlauts are compared here instead.
 */
export function foldForSearch(text: string): string {
  return text.toLocaleLowerCase('de');
}

/**
 * Collects hits in stream order, then in each stream's live entry order,
 * and stops after the contract limit. Entries outside the given streams or
 * missing from their order are never returned.
 */
export function collectSearchHits(
  streams: readonly SearchableStream[],
  entries: readonly SearchableEntry[],
  query: string,
  limit: number = CONTRACT_LIMITS.search.maxHits,
): SearchResponse {
  const needle = foldForSearch(query);
  const byId = new Map(entries.map((entry) => [entry.entryId, entry]));
  const hits: SearchResponse['hits'] = [];
  for (const stream of streams) {
    for (const entryId of stream.order) {
      const entry = byId.get(entryId);
      if (!entry || entry.streamId !== stream.streamId) continue;
      // #386: match what is shown; the response keeps the stored text.
      if (!foldForSearch(stripMarkdown(entry.text)).includes(needle)) continue;
      if (hits.length === limit) return { hits, truncated: true };
      const base = {
        streamId: stream.streamId,
        streamName: stream.name,
        entryId: entry.entryId,
      };
      hits.push(
        entry.type === 'item'
          ? {
              ...base,
              type: 'item',
              checked: entry.checked === true,
              text: entry.text,
            }
          : { ...base, type: 'heading', checked: null, text: entry.text },
      );
    }
  }
  return { hits, truncated: false };
}
