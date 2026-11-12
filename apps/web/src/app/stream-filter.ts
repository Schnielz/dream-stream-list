import {
  Injectable,
  InjectionToken,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { Entry } from '@dream-stream/contracts';
import { SessionState } from './session-state';

/**
 * View filter of a stream (#184). A pure client view preference: it never
 * changes data, API or contracts. Each future filter adds one field here,
 * one default in DEFAULT_STREAM_FILTER and one predicate below. Plain JSON
 * values only, so the shape could later become a query parameter or a
 * server setting in packages/contracts.
 */
export interface StreamFilter {
  /** Show checked items ("Abgehakte anzeigen"). */
  readonly showChecked: boolean;
}

export const DEFAULT_STREAM_FILTER: StreamFilter = Object.freeze({
  showChecked: true,
});

/** What the filter needs to know about an entry beyond its stored data. */
export interface EntryVisibilityContext {
  /** Effective checked state, including a waiting outbox change. */
  readonly checked: boolean;
  /** Always visible (e.g. its editor is open), so no draft gets lost. */
  readonly pinned?: boolean;
}

/** Stored entries and queued creations share these fields. */
export type FilterableEntry = Pick<Entry, 'type'>;

type EntryPredicate = (
  entry: FilterableEntry,
  filter: StreamFilter,
  context: EntryVisibilityContext,
) => boolean;

const STREAM_FILTER_PREDICATES: readonly EntryPredicate[] = [
  (entry, filter, context) =>
    filter.showChecked || entry.type !== 'item' || !context.checked,
];

export function isEntryVisible(
  entry: FilterableEntry,
  filter: StreamFilter,
  context: EntryVisibilityContext,
): boolean {
  return (
    !!context.pinned ||
    STREAM_FILTER_PREDICATES.every((visible) => visible(entry, filter, context))
  );
}

export function countHiddenEntries<T extends FilterableEntry>(
  entries: readonly T[],
  filter: StreamFilter,
  contextOf: (entry: T) => EntryVisibilityContext,
): number {
  return entries.filter(
    (entry) => !isEntryVisible(entry, filter, contextOf(entry)),
  ).length;
}

const FILTER_KEYS = Object.keys(
  DEFAULT_STREAM_FILTER,
) as (keyof StreamFilter)[];

/** Value equality, so re-reading the same preference is not a change. */
export function sameStreamFilter(a: StreamFilter, b: StreamFilter): boolean {
  return FILTER_KEYS.every((key) => a[key] === b[key]);
}

/** True when any field differs from the default (something may be hidden). */
export function isStreamFilterActive(filter: StreamFilter): boolean {
  return !sameStreamFilter(filter, DEFAULT_STREAM_FILTER);
}

const STORAGE_VERSION = 1;

export function streamFilterStorageKey(accountId: string): string {
  return `dream-stream-view-filter:${accountId}`;
}

export function serializeStreamFilter(filter: StreamFilter): string {
  return JSON.stringify({
    v: STORAGE_VERSION,
    showChecked: filter.showChecked,
  });
}

/**
 * Reads a stored filter. Never throws: corrupt values or another version
 * give the default, unknown fields are ignored, missing or mistyped fields
 * take their default.
 */
export function parseStreamFilter(raw: string | null): StreamFilter {
  if (raw === null) return DEFAULT_STREAM_FILTER;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_STREAM_FILTER;
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (value as { v?: unknown }).v !== STORAGE_VERSION
  )
    return DEFAULT_STREAM_FILTER;
  const stored = value as { showChecked?: unknown };
  return {
    showChecked:
      typeof stored.showChecked === 'boolean'
        ? stored.showChecked
        : DEFAULT_STREAM_FILTER.showChecked,
  };
}

/** Returns the storage to use, or null when none is available. */
export const STREAM_FILTER_STORAGE = new InjectionToken<() => Storage | null>(
  'STREAM_FILTER_STORAGE',
  {
    providedIn: 'root',
    factory: () => () => {
      try {
        return globalThis.localStorage ?? null;
      } catch {
        // Accessing localStorage itself can throw (blocked storage).
        return null;
      }
    },
  },
);

/**
 * The stream filter of the signed-in account on this device: global for all
 * streams, stored in localStorage per account id. Without an account the
 * default applies; a failing storage keeps the choice for this page only.
 */
@Injectable({ providedIn: 'root' })
export class StreamFilterState {
  private readonly session = inject(SessionState);
  private readonly storage = inject(STREAM_FILTER_STORAGE);
  /** Choices of this page session per account (survive storage failures). */
  private readonly chosen = signal<ReadonlyMap<string, StreamFilter>>(
    new Map(),
  );

  readonly filter = computed<StreamFilter>(
    () => {
      const accountId = this.session.account()?.accountId;
      if (!accountId) return DEFAULT_STREAM_FILTER;
      return this.chosen().get(accountId) ?? this.read(accountId);
    },
    { equal: sameStreamFilter },
  );

  update(change: Partial<StreamFilter>): void {
    const accountId = this.session.account()?.accountId;
    if (!accountId) return;
    const next: StreamFilter = { ...this.filter(), ...change };
    this.chosen.update((map) => new Map(map).set(accountId, next));
    try {
      this.storage()?.setItem(
        streamFilterStorageKey(accountId),
        serializeStreamFilter(next),
      );
    } catch {
      // Private mode or full quota: the choice stays for this page session.
    }
  }

  private read(accountId: string): StreamFilter {
    try {
      return parseStreamFilter(
        this.storage()?.getItem(streamFilterStorageKey(accountId)) ?? null,
      );
    } catch {
      return DEFAULT_STREAM_FILTER;
    }
  }
}
