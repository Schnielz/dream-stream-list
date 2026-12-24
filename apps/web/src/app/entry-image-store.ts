import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
} from '@angular/core';
import {
  isImageIndexResponse,
  type ImageIndexEntry,
  type ImageIndexResponse,
  type Language,
} from '@dream-stream/contracts';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';
import { OfflineCache } from './offline-cache';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';

export type ImageView =
  | { readonly url: string; readonly error?: never }
  | { readonly url?: never; readonly error: string };
export function imageReadError(
  error: unknown,
  language: Language = 'de',
): string {
  if (language === 'en')
    return error instanceof ApiFailure && error.status === 404
      ? 'Image unavailable'
      : 'Image currently unavailable';
  return error instanceof ApiFailure && error.status === 404
    ? 'Bild nicht verfügbar'
    : 'Bild gerade nicht verfügbar';
}
/** Account/session/stream fenced reads. Only thumbnails are persisted. */
@Injectable({ providedIn: 'root' })
export class EntryImageStore {
  private readonly session = inject(SessionState);
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);
  private readonly i18n = inject(I18n);
  readonly index = signal<readonly ImageIndexEntry[]>([]);
  readonly notice = noticeSignal(this.i18n);
  /** #286: start of the newest applied server index read (placeholders). */
  readonly indexReadAt = signal<number | null>(null);
  /** #286: start of the newest index read without a server answer. */
  readonly indexFailedAt = signal<number | null>(null);
  private readonly thumbnails = new Map<
    string,
    ReturnType<typeof signal<ImageView | null>>
  >();
  private scope = '';
  private indexSeq = 0;
  constructor() {
    let cacheVersion = this.cache.changes();
    effect(() => {
      const version = this.cache.changes();
      untracked(() => {
        if (cacheVersion === version) return;
        cacheVersion = version;
        this.clear();
        if (this.session.account() && this.session.selected())
          void this.loadIndex();
      });
    });
    effect(() => {
      const account = this.session.account();
      const stream = this.session.selected();
      this.session.entries();
      this.session.ready();
      this.session.offlineSince();
      untracked(() => {
        const key = account
          ? `${this.session.sessionGeneration()}/${account.accountId}/${stream}`
          : '';
        if (key !== this.scope) {
          this.clear();
          this.scope = key;
        }
        if (account && stream) void this.loadIndex();
      });
    });
    inject(DestroyRef).onDestroy(() => this.clear());
  }
  private clear(): void {
    this.indexSeq++;
    this.index.set([]);
    this.indexReadAt.set(null);
    this.indexFailedAt.set(null);
    this.notice.set('');
    for (const state of this.thumbnails.values()) {
      const url = state()?.url;
      if (url) URL.revokeObjectURL(url);
      state.set(null);
    }
    this.thumbnails.clear();
  }
  capture(): (() => boolean) | null {
    const account = this.session.account();
    const stream = this.session.selected();
    const generation = this.session.sessionGeneration();
    if (!account || !stream) return null;
    return () =>
      generation === this.session.sessionGeneration() &&
      this.session.account()?.accountId === account.accountId &&
      this.session.selected() === stream &&
      this.session.streams().some((item) => item.streamId === stream);
  }
  async loadIndex(): Promise<void> {
    const account = this.session.account();
    const stream = this.session.selected();
    const current = this.capture();
    if (!account || !current) return;
    const seq = ++this.indexSeq;
    const startedAt = performance.now();
    const ticket = await this.cache.captureTicket(account.accountId, stream);
    const generation = this.session.sessionGeneration();
    try {
      let result: unknown;
      let fromServer = false;
      if (
        !navigator.onLine ||
        this.session.offlineSince() ||
        this.session.offlineUnconfirmed()
      )
        result = await this.cache.readImageIndex(account.accountId, stream);
      else {
        fromServer = true;
        result = await this.api.imageIndex(stream);
        if (current() && seq === this.indexSeq && isImageIndexResponse(result))
          void this.cache.saveImageIndex(
            account.accountId,
            stream,
            result,
            ticket,
          );
      }
      if (
        !(await this.cache.ticketValid(ticket, fromServer)) ||
        !current() ||
        seq !== this.indexSeq
      )
        return;
      // Offline (cache or nothing) is no server answer either.
      if (!fromServer) this.indexFailedAt.set(startedAt);
      if (isImageIndexResponse(result)) {
        this.index.set(result.images);
        if (fromServer) this.indexReadAt.set(startedAt);
        this.notice.set('');
        this.dropMissing(result);
      } else if (result !== null) throw new Error('Invalid image index');
    } catch (error) {
      if (!current() || seq !== this.indexSeq) return;
      if (error instanceof ApiFailure && [401, 403].includes(error.status)) {
        this.clear();
        await this.cache.removeStream(account.accountId, stream);
        if (error.status === 401) this.session.rejectSession(generation);
        return;
      }
      this.notice.set(this.i18n.t('editor.imageOverviewUnavailable'));
      this.indexFailedAt.set(startedAt);
      const cached = await this.cache.readImageIndex(account.accountId, stream);
      if (
        (await this.cache.ticketValid(ticket)) &&
        current() &&
        seq === this.indexSeq &&
        cached
      )
        this.index.set(cached.images);
    }
  }
  private dropMissing(index: ImageIndexResponse): void {
    const ids = new Set(index.images.map((image) => image.imageId));
    for (const [id, state] of this.thumbnails)
      if (!ids.has(id)) {
        const url = state()?.url;
        if (url) URL.revokeObjectURL(url);
        this.thumbnails.delete(id);
      }
  }
  thumbnail(imageId: string): Signal<ImageView | null> {
    let state = this.thumbnails.get(imageId);
    if (!state) {
      state = signal<ImageView | null>(null);
      this.thumbnails.set(imageId, state);
      void this.loadThumbnail(imageId, state);
    }
    return state;
  }
  retry(imageId: string): void {
    const state = this.thumbnails.get(imageId);
    if (state && !state()?.url) void this.loadThumbnail(imageId, state);
  }
  private async loadThumbnail(
    imageId: string,
    state: ReturnType<typeof signal<ImageView | null>>,
  ): Promise<void> {
    const account = this.session.account();
    const stream = this.session.selected();
    const current = this.capture();
    if (!account || !current) return;
    const valid = () => current() && this.thumbnails.get(imageId) === state;
    const ticket = await this.cache.captureTicket(account.accountId, stream);
    try {
      const cached = await this.cache.readThumbnail(
        account.accountId,
        stream,
        imageId,
      );
      if (!valid()) return;
      const blob =
        cached ?? (await this.api.imageBlob(stream, imageId, 'thumb'));
      if (!(await this.cache.ticketValid(ticket, cached === null)) || !valid())
        return;
      state.set({ url: URL.createObjectURL(blob) });
      if (!cached)
        void this.cache.saveThumbnail(
          account.accountId,
          stream,
          imageId,
          blob,
          ticket,
        );
    } catch (error) {
      if (valid())
        state.set({ error: imageReadError(error, this.i18n.language()) });
    }
  }
  async full(imageId: string): Promise<Blob | null> {
    const current = this.capture();
    const account = this.session.account();
    if (!current || !account) return null;
    const ticket = await this.cache.captureTicket(
      account.accountId,
      this.session.selected(),
    );
    const blob = await this.api.imageBlob(
      this.session.selected(),
      imageId,
      'full',
    );
    return (await this.cache.ticketValid(ticket, true)) && current()
      ? blob
      : null;
  }
}
