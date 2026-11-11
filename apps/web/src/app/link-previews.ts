import { Injectable, inject, signal, type Signal } from '@angular/core';
import type { LinkPreviewResponse } from '@dream-stream/contracts';
import { ApiFailure, ReadApi } from './read-api';

export type LinkPreviewState =
  | { status: 'loading' }
  | { status: 'ready'; preview: LinkPreviewResponse; imageUrl: string | null }
  /** No usable preview (yet): the link chip stays the only link. */
  | { status: 'none' };

/** Failed lookups (offline, 503) are retried after this long. */
const RETRY_MS = 5 * 60_000;
const PARALLEL = 3;
const MAX_ENTRIES = 300;

/**
 * Loads and remembers link previews (ADR-25). Memory only: nothing about
 * linked pages is written to the device; logout clears it.
 */
@Injectable({ providedIn: 'root' })
export class LinkPreviews {
  private readonly api = inject(ReadApi);
  private readonly states = new Map<
    string,
    { state: ReturnType<typeof signal<LinkPreviewState>> }
  >();
  private readonly queue: string[] = [];
  private running = 0;
  private generation = 0;

  /** Starts loading if needed; the signal follows the result. */
  get(url: string): Signal<LinkPreviewState> {
    let entry = this.states.get(url);
    if (!entry) {
      entry = {
        state: signal<LinkPreviewState>({ status: 'loading' }),
      };
      this.states.set(url, entry);
      this.trim();
      this.enqueue(url);
    } else {
      // Recently used entries survive trimming longest.
      this.states.delete(url);
      this.states.set(url, entry);
    }
    return entry.state.asReadonly();
  }

  clear(): void {
    this.generation++;
    this.states.clear();
    this.queue.length = 0;
  }

  private trim(): void {
    for (const [key, entry] of this.states) {
      if (this.states.size <= MAX_ENTRIES) break;
      // Never drop what is still loading: its card would wait forever.
      if (entry.state().status !== 'loading') this.states.delete(key);
    }
  }

  private enqueue(url: string): void {
    if (!this.queue.includes(url)) this.queue.push(url);
    this.pump();
  }

  private pump(): void {
    while (this.running < PARALLEL && this.queue.length) {
      const url = this.queue.shift()!;
      this.running++;
      const generation = this.generation;
      void this.load(url, generation).finally(() => {
        if (generation === this.generation) this.running--;
        else this.running = Math.max(0, this.running - 1);
        this.pump();
      });
    }
  }

  private async load(url: string, generation: number): Promise<void> {
    let next: LinkPreviewState;
    let retry = false;
    try {
      const preview = await this.api.linkPreview(url);
      next =
        preview.title || preview.image
          ? {
              status: 'ready',
              preview,
              imageUrl: preview.image
                ? `/v1/link-preview/images/${preview.image.id}`
                : null,
            }
          : { status: 'none' };
    } catch (error) {
      next = { status: 'none' };
      // 422: not previewable, final. Anything else may work later.
      retry = !(error instanceof ApiFailure && error.status === 422);
    }
    if (generation !== this.generation) return;
    const entry = this.states.get(url);
    if (!entry) return;
    entry.state.set(next);
    // The card's computed() does not ask again by itself: retry from here.
    if (retry)
      setTimeout(() => {
        if (generation !== this.generation || this.states.get(url) !== entry)
          return;
        entry.state.set({ status: 'loading' });
        this.enqueue(url);
      }, RETRY_MS);
  }
}
