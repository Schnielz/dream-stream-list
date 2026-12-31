import { Injectable, computed, inject, signal } from '@angular/core';
import { isHiddenOpenCountsResponse } from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';

const NONE: ReadonlySet<string> = new Set();

/**
 * ADR-46 (#432): the streams whose open count this account hides. Online
 * first like the pins: the state changes only after the server confirmed,
 * nothing is queued, the per-account read cache serves offline starts.
 * Answers for an account that is no longer current are dropped (ADR-17).
 */
@Injectable({ providedIn: 'root' })
export class HiddenOpenCountsState {
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);

  /** Equal contents: a refresh without a change must not notify anyone. */
  private readonly ids = signal(NONE, {
    equal: (a, b) => a.size === b.size && [...a].every((id) => b.has(id)),
  });
  readonly hiddenIds = computed(() => this.ids());

  private currentAccountId: string | null = null;
  /**
   * Advanced by every refresh start, confirmed write and account change; a
   * refresh applies its answer only while nothing advanced it since.
   */
  private sequence = 0;
  private answered = false;
  private failed = false;
  /** The last read failed: `BackgroundSync` asks again after a good poll. */
  get needsRetry(): boolean {
    return this.failed;
  }
  /** Writes run one at a time, so an older full list never arrives last. */
  private writes: Promise<unknown> = Promise.resolve();

  /** Call once an account is known; safe to call again on a switch. */
  setAccount(accountId: string | null): void {
    if (this.currentAccountId === accountId) return;
    this.currentAccountId = accountId;
    this.sequence++;
    this.answered = false;
    this.failed = false;
    this.writes = Promise.resolve();
    this.ids.set(NONE);
  }

  /** The cached state, unless the server has answered meanwhile. */
  async loadFromCache(accountId: string): Promise<void> {
    const cached = await this.cache.readHiddenOpenCounts(accountId);
    if (this.currentAccountId !== accountId || this.answered || !cached) return;
    this.ids.set(new Set(cached.streamIds));
  }

  /** Failures keep the last known state (the stream list reports them). */
  async refresh(accountId: string): Promise<void> {
    if (this.currentAccountId !== accountId) return;
    const sequence = ++this.sequence;
    let response: unknown;
    try {
      response = await this.api.hiddenOpenCounts();
    } catch (error) {
      if (error instanceof NetworkFailure || error instanceof ApiFailure) {
        if (sequence === this.sequence) this.failed = true;
        return;
      }
      throw error;
    }
    if (sequence !== this.sequence || !isHiddenOpenCountsResponse(response))
      return;
    this.adopt(accountId, response.streamIds);
  }

  /** Rejects when the server did not confirm; the state is then unchanged. */
  setHidden(
    accountId: string,
    streamId: string,
    hidden: boolean,
  ): Promise<void> {
    const write = this.writes.then(async () => {
      // Never send another account's wish with the current session.
      if (this.currentAccountId !== accountId) return;
      const response = await this.api.putHiddenOpenCount(streamId, hidden);
      if (this.currentAccountId !== accountId) return;
      if (!isHiddenOpenCountsResponse(response))
        throw new Error('Invalid hidden open count response');
      this.sequence++;
      this.adopt(accountId, response.streamIds);
    });
    this.writes = write.catch(() => undefined);
    return write;
  }

  private adopt(accountId: string, streamIds: readonly string[]): void {
    this.answered = true;
    this.failed = false;
    this.ids.set(new Set(streamIds));
    void this.cache.saveHiddenOpenCounts(accountId, streamIds);
  }
}
