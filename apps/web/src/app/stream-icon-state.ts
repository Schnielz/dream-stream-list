import { Injectable, computed, inject, signal } from '@angular/core';
import type { StreamIcon, StreamIconColor } from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache } from './offline-cache';

const EMPTY_ICONS: ReadonlyMap<string, StreamIcon> = new Map();

/** A short German reason the UI can turn into a message (ADR-38 §4). */
export type StreamIconWriteResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'offline' | 'invalid' | 'forbidden' | 'notFound';
    };

function toMap(icons: readonly StreamIcon[]): ReadonlyMap<string, StreamIcon> {
  return new Map(icons.map((icon) => [icon.streamId, icon] as const));
}

/**
 * ADR-38 (#282 PR 1): shared, owner-written stream icons, online-only
 * (§4 "Online first": writes are disabled offline, reads keep showing the
 * cache). Loaded with the stream list and on background refresh, same
 * cadence as `FolderStateService`. Results for an account/session that is
 * no longer current are dropped (ADR-17).
 */
@Injectable({ providedIn: 'root' })
export class StreamIconState {
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);

  private readonly iconsMap =
    signal<ReadonlyMap<string, StreamIcon>>(EMPTY_ICONS);
  readonly icons = computed(() => this.iconsMap());
  readonly loadedFromCache = signal(false);

  private currentAccountId: string | null = null;

  /** Call once an account is known; safe to call again on a switch. */
  setAccount(accountId: string | null): void {
    if (this.currentAccountId === accountId) return;
    this.currentAccountId = accountId;
    this.iconsMap.set(EMPTY_ICONS);
    this.loadedFromCache.set(false);
  }

  private isCurrent(accountId: string): boolean {
    return this.currentAccountId === accountId;
  }

  /** Loads the cached icons first (if any), then the live ones. */
  async loadFromCache(accountId: string): Promise<void> {
    const cached = await this.cache.readStreamIcons(accountId);
    if (!this.isCurrent(accountId) || !cached) return;
    this.iconsMap.set(toMap(cached.icons));
    this.loadedFromCache.set(true);
  }

  /**
   * Called with the stream list on initial load and on background
   * refresh (ADR-38 §4). Network/auth failures are swallowed here: the
   * stream list's own error handling already covers the session, and the
   * icons simply keep showing the last cached state.
   */
  async refresh(accountId: string): Promise<void> {
    let icons: readonly StreamIcon[];
    try {
      ({ icons } = await this.api.streamIcons());
    } catch (error) {
      if (error instanceof NetworkFailure || error instanceof ApiFailure)
        return;
      throw error;
    }
    if (!this.isCurrent(accountId)) return;
    this.iconsMap.set(toMap(icons));
    void this.cache.saveStreamIcons(accountId, icons);
  }

  private static resultOf(error: unknown): StreamIconWriteResult {
    if (error instanceof NetworkFailure)
      return { ok: false, reason: 'offline' };
    if (error instanceof ApiFailure) {
      if (error.status === 403) return { ok: false, reason: 'forbidden' };
      if (error.status === 404) return { ok: false, reason: 'notFound' };
      if (error.status === 400) return { ok: false, reason: 'invalid' };
    }
    throw error;
  }

  private adopt(
    accountId: string,
    icon: StreamIcon | undefined,
    streamId: string,
  ): void {
    if (!this.isCurrent(accountId)) return;
    const next = new Map(this.iconsMap());
    if (icon) next.set(streamId, icon);
    else next.delete(streamId);
    this.iconsMap.set(next);
    void this.cache.saveStreamIcons(accountId, [...next.values()]);
  }

  /** Owner-only; online-only (ADR-38 §4). */
  async set(
    accountId: string,
    streamId: string,
    emoji: string | null,
    color: StreamIconColor,
  ): Promise<StreamIconWriteResult> {
    let icon: StreamIcon;
    try {
      icon = await this.api.putStreamIcon(streamId, emoji, color);
    } catch (error) {
      return StreamIconState.resultOf(error);
    }
    this.adopt(accountId, icon, streamId);
    return { ok: true };
  }

  /** Owner-only; online-only (ADR-38 §4). Idempotent when already removed. */
  async remove(
    accountId: string,
    streamId: string,
  ): Promise<StreamIconWriteResult> {
    try {
      await this.api.deleteStreamIcon(streamId);
    } catch (error) {
      return StreamIconState.resultOf(error);
    }
    this.adopt(accountId, undefined, streamId);
    return { ok: true };
  }
}
