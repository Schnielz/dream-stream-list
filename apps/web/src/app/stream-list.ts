import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  output,
  signal,
  untracked,
} from '@angular/core';
import { CONTRACT_LIMITS, type SearchHit } from '@dream-stream/contracts';
import { CrossSearch, type CrossSearchResult } from './cross-search';
import type { Stream } from './read-api';
import { buildSnippet, type Snippet } from './search-snippet';
import { SessionState } from './session-state';
import { SharedMarker } from './shared-marker';
import { creationOrderLabels, sortedByActivity } from './stream-order';
import { StreamNav } from './stream-nav';

/** Wait after the last keystroke before the content search runs (AC 5). */
export const CONTENT_SEARCH_DEBOUNCE_MS = 250;

type ContentState =
  { readonly kind: 'idle' } | { readonly kind: 'loading' } | CrossSearchResult;

interface ContentRow {
  readonly hit: SearchHit;
  /** For the shared marker (ADR-30 §7: hits name stream and symbol). */
  readonly stream: Stream | undefined;
  readonly snippet: Snippet;
  readonly kindLabel: 'Überschrift' | 'Erledigt' | 'Eintrag';
}

/**
 * Searchable list of the user's streams (chat-list style entry screen).
 * Stream names are filtered immediately; entry contents of all streams are
 * searched debounced below in „In Einträgen“ (#179, ADR-27).
 */
@Component({
  selector: 'app-stream-list',
  imports: [SharedMarker],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-list.html',
  styleUrl: './stream-list.css',
})
export class StreamList {
  protected readonly session = inject(SessionState);
  protected readonly nav = inject(StreamNav);
  private readonly crossSearch = inject(CrossSearch);
  readonly create = output<void>();
  /** Longer queries would be rejected by the server contract (ADR-27). */
  protected readonly queryMaxLength = CONTRACT_LIMITS.search.queryMaxLength;
  /** Kept in StreamNav so the results are back after leaving a stream. */
  protected readonly query = this.nav.overviewQuery;
  protected readonly trimmedQuery = computed(() => this.query().trim());
  protected readonly items = computed(() => {
    const needle = this.trimmedQuery().toLocaleLowerCase('de');
    const defaultId = this.session.account()?.defaultStreamId;
    const streams = this.session.streams();
    // #283 part 1: fallback labels follow creation order; the display
    // order is sorted by activity, never the position in `streams()`.
    const labels = creationOrderLabels(streams);
    return sortedByActivity(streams)
      .map((stream) => ({
        stream,
        label: labels.get(stream.streamId) ?? stream.name,
        isDefault: stream.streamId === defaultId,
      }))
      .filter((item) => item.label.toLocaleLowerCase('de').includes(needle));
  });
  protected readonly content = signal<ContentState>({ kind: 'idle' });
  /** Query the shown content result belongs to (used for highlighting). */
  private readonly searchedQuery = signal('');
  protected readonly rows = computed<ContentRow[]>(() => {
    const state = this.content();
    if (state.kind !== 'online' && state.kind !== 'offline') return [];
    const query = this.searchedQuery();
    const streams = new Map(
      this.session.streams().map((stream) => [stream.streamId, stream]),
    );
    return state.hits.map((hit) => ({
      hit,
      stream: streams.get(hit.streamId),
      snippet: buildSnippet(hit.text, query),
      kindLabel:
        hit.type === 'heading'
          ? 'Überschrift'
          : hit.checked
            ? 'Erledigt'
            : 'Eintrag',
    }));
  });
  /** „Offline – veraltet, Stand von …“ for a result from the read cache. */
  protected readonly staleLabel = computed(() => {
    const state = this.content();
    if (state.kind !== 'offline') return '';
    const time = new Date(state.savedAt);
    const today = new Date().toDateString() === time.toDateString();
    const stamp = time.toLocaleString('de-DE', {
      ...(today ? {} : { day: '2-digit', month: '2-digit' }),
      hour: '2-digit',
      minute: '2-digit',
    });
    return `Offline – veraltet, Stand von ${stamp}`;
  });
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sequence = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.sequence++;
    });
    // Back from a stream: show the results for the kept query again.
    const initial = this.trimmedQuery();
    if (initial) void this.runSearch(initial);
    // Transfer cache notifications also invalidate already shown search hits.
    let cacheVersion = this.crossSearch.changes();
    effect(() => {
      const version = this.crossSearch.changes();
      untracked(() => {
        if (version === cacheVersion) return;
        cacheVersion = version;
        const query = this.trimmedQuery();
        if (query) void this.runSearch(query);
      });
    });
    // A logout or account switch drops results that belong to the old account.
    let accountId = this.session.account()?.accountId;
    effect(() => {
      const current = this.session.account()?.accountId;
      untracked(() => {
        if (current === accountId) return;
        accountId = current;
        clearTimeout(this.timer);
        this.sequence++;
        this.content.set({ kind: 'idle' });
      });
    });
  }

  protected input(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    this.query.set(event.target.value);
    clearTimeout(this.timer);
    const query = this.trimmedQuery();
    if (!query) {
      this.sequence++;
      this.content.set({ kind: 'idle' });
      return;
    }
    this.timer = setTimeout(
      () => void this.runSearch(query),
      CONTENT_SEARCH_DEBOUNCE_MS,
    );
  }

  private async runSearch(query: string): Promise<void> {
    const sequence = ++this.sequence;
    const generation = this.session.sessionGeneration();
    this.content.set({ kind: 'loading' });
    const result = await this.crossSearch.search(query);
    // Only the newest query of the same session may show its answer.
    if (
      sequence !== this.sequence ||
      generation !== this.session.sessionGeneration()
    )
      return;
    this.searchedQuery.set(query);
    this.content.set(result);
  }

  protected open(streamId: string): void {
    void this.nav.open(streamId);
  }

  protected openHit(hit: SearchHit): void {
    void this.nav.openSearchHit(
      hit.streamId,
      hit.entryId,
      this.searchedQuery(),
    );
  }
}
