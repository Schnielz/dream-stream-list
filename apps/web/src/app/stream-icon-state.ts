import { Injectable, computed, inject, signal } from '@angular/core';
import type { StreamIcon, StreamIconColor } from '@dream-stream/contracts';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { OfflineCache, type CachedStreamIconThumb } from './offline-cache';

const EMPTY_ICONS: ReadonlyMap<string, StreamIcon> = new Map();

/** A short German reason the UI can turn into a message (ADR-38 §4/§7). */
export type StreamIconWriteResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | 'offline'
        | 'invalid'
        | 'forbidden'
        | 'notFound'
        | 'tooLarge'
        | 'unsupportedFormat'
        | 'quota'
        | 'conflict';
    };

function toMap(icons: readonly StreamIcon[]): ReadonlyMap<string, StreamIcon> {
  return new Map(icons.map((icon) => [icon.streamId, icon] as const));
}

interface ThumbEntry {
  readonly imageId: string;
  readonly blob: Blob;
  readonly url: string;
}

/**
 * ADR-38 (#282 PR 1): shared, owner-written stream icons, online-only
 * (§4 "Online first": writes are disabled offline, reads keep showing the
 * cache). Loaded with the stream list and on background refresh, same
 * cadence as `FolderStateService`. Results for an account/session that is
 * no longer current are dropped (ADR-17). ADR-38 §7 (#282 PR 2): an icon
 * can carry an own uploaded image instead of an emoji; its `thumb` is
 * cached offline as a blob (`apps/web/src/app/offline-cache.ts`).
 */
@Injectable({ providedIn: 'root' })
export class StreamIconState {
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);

  private readonly iconsMap =
    signal<ReadonlyMap<string, StreamIcon>>(EMPTY_ICONS);
  readonly icons = computed(() => this.iconsMap());
  readonly loadedFromCache = signal(false);

  /** `streamId` → its current icon-image thumb blob (object URL revoked on replace). */
  private readonly thumbMap = signal<ReadonlyMap<string, ThumbEntry>>(
    new Map(),
  );
  /** Exposed read-only so avatars using it re-render when a thumb arrives. */
  readonly thumbSignal = computed(() => this.thumbMap());
  private get thumbs(): ReadonlyMap<string, ThumbEntry> {
    return this.thumbMap();
  }

  private currentAccountId: string | null = null;

  /** Call once an account is known; safe to call again on a switch. */
  setAccount(accountId: string | null): void {
    if (this.currentAccountId === accountId) return;
    this.currentAccountId = accountId;
    this.iconsMap.set(EMPTY_ICONS);
    this.loadedFromCache.set(false);
    this.clearThumbs();
  }

  private isCurrent(accountId: string): boolean {
    return this.currentAccountId === accountId;
  }

  private clearThumbs(): void {
    for (const entry of this.thumbs.values()) URL.revokeObjectURL(entry.url);
    this.thumbMap.set(new Map());
  }

  private thumbList(): CachedStreamIconThumb[] {
    return [...this.thumbs.entries()].map(([streamId, entry]) => ({
      streamId,
      imageId: entry.imageId,
      blob: entry.blob,
    }));
  }

  private adoptThumb(streamId: string, imageId: string, blob: Blob): void {
    const existing = this.thumbs.get(streamId);
    if (existing) URL.revokeObjectURL(existing.url);
    const next = new Map(this.thumbs);
    next.set(streamId, {
      imageId,
      blob,
      url: URL.createObjectURL(blob),
    });
    this.thumbMap.set(next);
  }

  /**
   * ADR-38 §7: prefers the cached blob for the icon's current `imageId`
   * when there is one (works offline, avoids a repeated network load for
   * an image already held); otherwise the live thumb route; otherwise
   * `null`. No `navigator.onLine` check any more — an `<img error>`
   * falls back to the letter/emoji on its own (`stream-avatar.ts`).
   */
  iconImageUrl(streamId: string): string | null {
    const icon = this.iconsMap().get(streamId);
    if (!icon?.imageId) return null;
    const cached = this.thumbSignal().get(streamId);
    if (cached && cached.imageId === icon.imageId) return cached.url;
    return `/v1/streams/${encodeURIComponent(streamId)}/images/${encodeURIComponent(icon.imageId)}?variant=thumb`;
  }

  /** Loads the cached icons first (if any), then the live ones. */
  async loadFromCache(accountId: string): Promise<void> {
    const cached = await this.cache.readStreamIcons(accountId);
    if (!this.isCurrent(accountId) || !cached) return;
    this.iconsMap.set(toMap(cached.icons));
    this.loadedFromCache.set(true);
    this.clearThumbs();
    for (const thumb of cached.thumbs ?? [])
      this.adoptThumb(thumb.streamId, thumb.imageId, thumb.blob);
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
    await this.refreshThumbs(accountId, icons);
  }

  /**
   * ADR-38 §7: fetches the `thumb` only for `imageId`s not already cached,
   * drops thumbs no longer referenced by any icon, then saves the result.
   * A failed fetch simply leaves that icon without a cached thumb (no
   * retry loop here — the next `refresh` tries again).
   */
  private async refreshThumbs(
    accountId: string,
    icons: readonly StreamIcon[],
  ): Promise<void> {
    const referenced = new Map(
      icons
        .filter(
          (icon): icon is StreamIcon & { imageId: string } =>
            icon.imageId !== null,
        )
        .map((icon) => [icon.streamId, icon.imageId] as const),
    );
    let changed = false;
    const working = new Map(this.thumbs);
    for (const [streamId, entry] of [...working])
      if (referenced.get(streamId) !== entry.imageId) {
        URL.revokeObjectURL(entry.url);
        working.delete(streamId);
        changed = true;
      }
    if (changed) this.thumbMap.set(working);
    for (const [streamId, imageId] of referenced) {
      if (this.thumbs.get(streamId)?.imageId === imageId) continue;
      const blob = await this.fetchThumb(streamId, imageId);
      if (!this.isCurrent(accountId)) return;
      if (blob) this.adoptThumb(streamId, imageId, blob);
    }
    if (!this.isCurrent(accountId)) return;
    void this.cache.saveStreamIcons(accountId, icons, this.thumbList());
  }

  /** Same-origin, credentialed; only an `image/*` 2xx response is kept. */
  private async fetchThumb(
    streamId: string,
    imageId: string,
  ): Promise<Blob | null> {
    try {
      const response = await fetch(
        `/v1/streams/${encodeURIComponent(streamId)}/images/${encodeURIComponent(imageId)}?variant=thumb`,
        {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'ngsw-bypass': 'true' },
          signal: AbortSignal.timeout(20000),
        },
      );
      if (!response.ok) return null;
      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.startsWith('image/')) return null;
      return await response.blob();
    } catch {
      return null;
    }
  }

  private static resultOf(
    error: unknown,
  ): StreamIconWriteResult | Promise<StreamIconWriteResult> {
    if (error instanceof NetworkFailure)
      return { ok: false, reason: 'offline' };
    if (error instanceof ApiFailure) {
      if (error.status === 403) return { ok: false, reason: 'forbidden' };
      if (error.status === 404) return { ok: false, reason: 'notFound' };
      if (error.status === 400 || error.status === 422)
        return { ok: false, reason: 'invalid' };
      // ADR-38 §7 (#282 PR 2): the upload step reuses the entry-image API,
      // whose quota/size/format errors need their own short message.
      // Only a 409 needs the body, which is read asynchronously.
      if (error.status === 409)
        return error.code().then((code) => ({
          ok: false,
          reason: code === 'QUOTA_EXCEEDED' ? 'quota' : 'conflict',
        }));
      if (error.status === 413) return { ok: false, reason: 'tooLarge' };
      if (error.status === 415)
        return { ok: false, reason: 'unsupportedFormat' };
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
    if (!icon?.imageId) {
      const existing = this.thumbs.get(streamId);
      if (existing) {
        URL.revokeObjectURL(existing.url);
        const remaining = new Map(this.thumbs);
        remaining.delete(streamId);
        this.thumbMap.set(remaining);
      }
    }
    void this.cache.saveStreamIcons(
      accountId,
      [...next.values()],
      this.thumbList(),
    );
  }

  /** Owner-only; online-only (ADR-38 §4). An emoji clears any set image. */
  async set(
    accountId: string,
    streamId: string,
    emoji: string | null,
    color: StreamIconColor,
  ): Promise<StreamIconWriteResult> {
    let icon: StreamIcon;
    try {
      icon = await this.api.putStreamIcon(streamId, emoji, color, null);
    } catch (error) {
      return StreamIconState.resultOf(error);
    }
    this.adopt(accountId, icon, streamId);
    return { ok: true };
  }

  /**
   * ADR-38 §7 (#282 PR 2): uploads `file` with a fresh client-chosen ID
   * (the existing entry-image upload client), then sets it as the icon.
   * Errors propagate as the existing upload errors (`ApiFailure` /
   * `NetworkFailure`, mapped by `resultOf`) so the UI shows the same
   * everyday-German messages as entry images; `putStreamIcon` is never
   * called when the upload itself failed.
   */
  async setImage(
    accountId: string,
    streamId: string,
    file: Blob,
    color: StreamIconColor,
  ): Promise<StreamIconWriteResult> {
    const imageId = crypto.randomUUID();
    try {
      await this.api.uploadImage(streamId, imageId, file);
    } catch (error) {
      return StreamIconState.resultOf(error);
    }
    let icon: StreamIcon;
    try {
      icon = await this.api.putStreamIcon(streamId, null, color, imageId);
    } catch (error) {
      return StreamIconState.resultOf(error);
    }
    if (!this.isCurrent(accountId)) return { ok: true };
    this.adopt(accountId, icon, streamId);
    // Cache the new thumb right away, so the image is offline-ready without
    // waiting for the next background refresh (up to 60 s).
    void this.refreshThumbs(accountId, [...this.iconsMap().values()]);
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
