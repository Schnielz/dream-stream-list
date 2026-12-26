import { Injectable, inject } from '@angular/core';
import {
  CONTRACT_LIMITS,
  isSearchResponse,
  stripMarkdown,
  type Entry,
  type SearchArchiveMode,
  type SearchHit,
} from '@dream-stream/contracts';
import { OfflineCache } from './offline-cache';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState, isUnreachable } from './session-state';
import { matchesQuery } from './search-snippet';
import { I18n } from './i18n/i18n';

/** Outcome of one overview content search (#179, ADR-27). */
export type CrossSearchResult =
  | {
      readonly kind: 'online';
      readonly hits: readonly SearchHit[];
      readonly truncated: boolean;
    }
  | {
      /** ADR-24: searched in the read cache; may be outdated. */
      readonly kind: 'offline';
      readonly hits: readonly SearchHit[];
      readonly truncated: boolean;
      /** Oldest copy that was searched (ISO time). */
      readonly savedAt: string;
      /** Streams of the list without a cached copy (not searched). */
      readonly missing: number;
    }
  /** Offline and no stream is cached: nothing could be searched. */
  | { readonly kind: 'no-cache' }
  | { readonly kind: 'failed'; readonly message: string };

/** One stream of the overview with its cached copy, if any. */
export interface CachedStreamCopy {
  readonly streamId: string;
  readonly name: string;
  readonly entries: readonly Entry[];
}

/**
 * Searches cached copies with the same rules as the server: stream order,
 * then entry order, German case folding, at most 50 hits.
 */
export function searchCachedStreams(
  streams: readonly CachedStreamCopy[],
  query: string,
  limit: number = CONTRACT_LIMITS.search.maxHits,
): { hits: SearchHit[]; truncated: boolean } {
  const hits: SearchHit[] = [];
  for (const stream of streams)
    for (const entry of stream.entries) {
      if (!matchesQuery(stripMarkdown(entry.content.text), query)) continue;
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
              checked: entry.content.checked,
              text: entry.content.text,
            }
          : {
              ...base,
              type: 'heading',
              checked: null,
              text: entry.content.text,
            },
      );
    }
  return { hits, truncated: false };
}

/** Name shown for a stream in the overview (same fallback as the list). */
export function streamLabel(name: string | undefined, index: number): string {
  return name || `Stream ${index + 1}`;
}

/**
 * Online first via `GET /v1/search`; offline, on an unconfirmed session or
 * an unreachable server it searches the per-account read cache instead.
 * ADR-40: searches without the archived streams, or in them only.
 */
@Injectable({ providedIn: 'root' })
export class CrossSearch {
  private readonly i18n = inject(I18n);
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);
  readonly changes = this.cache.changes;
  private readonly session = inject(SessionState);

  async search(
    query: string,
    archive: SearchArchiveMode = 'exclude',
  ): Promise<CrossSearchResult> {
    const account = this.session.account();
    if (!account) return { kind: 'no-cache' };
    const ticket = await this.cache.captureTicket(account.accountId, '');
    const offline =
      navigator.onLine === false ||
      this.session.offlineUnconfirmed() ||
      this.session.offlineSince() !== null;
    if (!offline) {
      const generation = this.session.sessionGeneration();
      try {
        const response = await this.api.search(query, archive);
        if (!(await this.cache.ticketValid(ticket, true)))
          return {
            kind: 'failed',
            message: this.i18n.t('streams.search.changedRetry'),
          };
        if (!isSearchResponse(response))
          return {
            kind: 'failed',
            message: this.i18n.t('streams.search.failed'),
          };
        return {
          kind: 'online',
          hits: response.hits,
          truncated: response.truncated,
        };
      } catch (error) {
        if (error instanceof ApiFailure && error.status === 401) {
          // Back to the login form; the old session's results are dropped.
          this.session.rejectSession(generation);
          return {
            kind: 'failed',
            message: this.i18n.t('streams.search.sessionExpired'),
          };
        }
        if (!isUnreachable(error))
          return {
            kind: 'failed',
            message: this.i18n.t('streams.search.failed'),
          };
      }
    }
    const result = await this.searchCache(query, archive);
    return (await this.cache.ticketValid(ticket))
      ? result
      : { kind: 'no-cache' };
  }

  private async searchCache(
    query: string,
    archive: SearchArchiveMode,
  ): Promise<CrossSearchResult> {
    const account = this.session.account();
    if (!account) return { kind: 'no-cache' };
    const copies: CachedStreamCopy[] = [];
    let missing = 0;
    let savedAt: string | null = null;
    const streams = this.session.streams();
    const state = await this.cache.readArchivedStreams(account.accountId);
    const archived = new Set(state?.streamIds);
    const wanted = (streamId: string) =>
      archived.has(streamId) === (archive === 'only');
    // Nothing to search is not the same as nothing cached.
    if (streams.length && !streams.some((s) => wanted(s.streamId)))
      return {
        kind: 'offline',
        hits: [],
        truncated: false,
        savedAt: state?.savedAt ?? new Date().toISOString(),
        missing: 0,
      };
    // The index of the full list keeps the fallback names stable.
    for (const [index, stream] of streams.entries()) {
      if (!wanted(stream.streamId)) continue;
      const cached = await this.cache.readEntries(
        account.accountId,
        stream.streamId,
      );
      if (!cached) {
        missing++;
        continue;
      }
      if (savedAt === null || cached.savedAt < savedAt)
        savedAt = cached.savedAt;
      copies.push({
        streamId: stream.streamId,
        name: streamLabel(stream.name, index),
        entries: cached.entries,
      });
    }
    if (savedAt === null) return { kind: 'no-cache' };
    return {
      kind: 'offline',
      ...searchCachedStreams(copies, query),
      savedAt,
      missing,
    };
  }
}
