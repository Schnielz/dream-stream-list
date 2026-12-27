import { Injectable, computed, inject, signal } from '@angular/core';
import { isPinnedStreamsResponse } from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';

const NONE: ReadonlySet<string> = new Set();

/**
 * ADR-44 (#391): the streams this account pinned. Online first: the state
 * changes only after the server confirmed, nothing is queued. Loaded with
 * the stream list, on background refresh and after folder or archive changes
 * (which drop pins on the server); the per-account read cache serves offline
 * starts. Answers for an account that is no longer current are dropped
 * (ADR-17). A refused write rejects with the `ApiFailure`; its `code()` is
 * `PIN_LIMIT` when the level is full.
 */
@Injectable({ providedIn: 'root' })
export class PinnedStreamsState {
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);

  /** Equal contents: a refresh without a change must not notify anyone. */
  private readonly ids = signal(NONE, {
    equal: (a, b) => a.size === b.size && [...a].every((id) => b.has(id)),
  });
  readonly pinnedIds = computed(() => this.ids());

  private currentAccountId: string | null = null;
  /**
   * Advanced by every refresh start, confirmed write and account change; a
   * refresh applies its answer only while nothing advanced it since.
   */
  private sequence = 0;
  private answered = false;
  /** Writes run one at a time, so an older full list never arrives last. */
  private writes: Promise<unknown> = Promise.resolve();

  /** Call once an account is known; safe to call again on a switch. */
  setAccount(accountId: string | null): void {
    if (this.currentAccountId === accountId) return;
    this.currentAccountId = accountId;
    this.sequence++;
    this.answered = false;
    this.writes = Promise.resolve();
    this.ids.set(NONE);
  }

  /** The cached state, unless the server has answered meanwhile. */
  async loadFromCache(accountId: string): Promise<void> {
    const cached = await this.cache.readPinnedStreams(accountId);
    if (this.currentAccountId !== accountId || this.answered || !cached) return;
    this.ids.set(new Set(cached.streamIds));
  }

  /** Failures keep the last known state (the stream list reports them). */
  async refresh(accountId: string): Promise<void> {
    if (this.currentAccountId !== accountId) return;
    const sequence = ++this.sequence;
    let response: unknown;
    try {
      response = await this.api.pinnedStreams();
    } catch (error) {
      if (error instanceof NetworkFailure || error instanceof ApiFailure)
        return;
      throw error;
    }
    if (sequence !== this.sequence || !isPinnedStreamsResponse(response))
      return;
    this.adopt(accountId, response.streamIds);
  }

  /** Rejects when the server did not confirm; the state is then unchanged. */
  setPinned(
    accountId: string,
    streamId: string,
    pinned: boolean,
  ): Promise<void> {
    const write = this.writes.then(async () => {
      // Never send another account's wish with the current session.
      if (this.currentAccountId !== accountId) return;
      const response = await this.api.putPinnedStream(streamId, pinned);
      if (this.currentAccountId !== accountId) return;
      if (!isPinnedStreamsResponse(response))
        throw new Error('Invalid pin response');
      this.sequence++;
      this.adopt(accountId, response.streamIds);
    });
    this.writes = write.catch(() => undefined);
    return write;
  }

  private adopt(accountId: string, streamIds: readonly string[]): void {
    this.answered = true;
    this.ids.set(new Set(streamIds));
    void this.cache.savePinnedStreams(accountId, streamIds);
  }
}
