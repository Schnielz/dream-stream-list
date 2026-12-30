import { Injectable, computed, inject, signal } from '@angular/core';
import {
  isStreamPreviewsResponse,
  type StreamPreview,
} from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';

const NONE: ReadonlyMap<string, StreamPreview> = new Map();

const byStream = (previews: readonly StreamPreview[]) =>
  new Map(previews.map((preview) => [preview.streamId, preview]));

/**
 * ADR-45 §2 (#420): last item and open count per stream for the overview.
 * `BackgroundSync` decides when to read; the per-account read cache serves
 * offline starts. Answers for an account that is no longer current are
 * dropped (ADR-17), failures keep the last state.
 */
@Injectable({ providedIn: 'root' })
export class StreamPreviewState {
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);

  /** Equal contents: a refresh without a change must not notify anyone. */
  private readonly map = signal(NONE, {
    equal: (a, b) => JSON.stringify([...a]) === JSON.stringify([...b]),
  });
  readonly previews = computed(() => this.map());

  private currentAccountId: string | null = null;
  /** Advanced by every account change; older answers are then dropped. */
  private sequence = 0;
  private answered = false;
  private failed = false;
  /** The last request failed: `BackgroundSync` asks again after a good poll. */
  get needsRetry(): boolean {
    return this.failed;
  }
  private running: Promise<void> | null = null;
  /** A refresh was asked for while a request was in flight. */
  private again = false;

  /** Call once an account is known; safe to call again on a switch. */
  setAccount(accountId: string | null): void {
    if (this.currentAccountId === accountId) return;
    this.currentAccountId = accountId;
    this.sequence++;
    this.answered = false;
    this.failed = false;
    this.running = null;
    this.again = false;
    this.map.set(NONE);
  }

  /** The cached state, unless the server has answered meanwhile. */
  async loadFromCache(accountId: string): Promise<void> {
    const cached = await this.cache.readStreamPreviews(accountId);
    if (this.currentAccountId !== accountId || this.answered || !cached) return;
    this.map.set(byStream(cached.previews));
  }

  /** At most one request in flight plus one follow-up. */
  refresh(accountId: string): Promise<void> {
    if (this.currentAccountId !== accountId) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    return (this.running = this.drain(accountId, this.sequence));
  }

  private async drain(accountId: string, sequence: number): Promise<void> {
    try {
      do {
        this.again = false;
        await this.read(accountId, sequence);
      } while (this.again && sequence === this.sequence);
    } finally {
      if (sequence === this.sequence) this.running = null;
    }
  }

  private async read(accountId: string, sequence: number): Promise<void> {
    let response: unknown;
    try {
      response = await this.api.streamPreviews();
    } catch (error) {
      if (error instanceof NetworkFailure || error instanceof ApiFailure) {
        if (sequence === this.sequence) this.failed = true;
        return;
      }
      throw error;
    }
    if (sequence !== this.sequence || !isStreamPreviewsResponse(response))
      return;
    this.answered = true;
    this.failed = false;
    this.map.set(byStream(response.previews));
    void this.cache.saveStreamPreviews(accountId, response.previews);
  }
}
