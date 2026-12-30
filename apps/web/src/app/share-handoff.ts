import {
  Injectable,
  Injector,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { StreamIcon } from '@dream-stream/contracts';
import { SessionState, imageCaption } from './session-state';
import {
  type SharedContent,
  interpretShare,
  shareParamsFromSearch,
} from './share-target';
import { prepareImage } from './image-resize';
import { SHARE_INBOX } from './share-inbox';
import { creationOrderLabels, sortedByActivity } from './stream-order';
import { StreamIconState } from './stream-icon-state';
import { ArchivedStreamsState } from './archived-streams-state';
import { StreamNav } from './stream-nav';
import { ImageOperations, type ImageOperation } from './image-operations';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/** Android share target, including the phase 3a photo inbox (#230). */
export const SHARE_PATH = '/share';
/** Only the share payload (public page title/URL), never credentials. */
export const SHARE_STORAGE_KEY = 'dream-stream-share';

export type ShareError = 'read' | 'type' | 'size' | 'full';

export interface SharedImage {
  readonly id: string;
  readonly blob: Blob;
  /** Object URL used only by the current share view. */
  readonly url: string;
  readonly type: string;
}

/** SharedContent plus the non-serializable photo inbox metadata. */
export interface ShareContent extends SharedContent {
  readonly images: readonly SharedImage[];
  readonly inboxId: string | null;
  readonly dropped: number;
  readonly skipped: boolean;
  readonly shareError: ShareError | null;
  readonly failed: boolean;
  /** Stable inbox image ids removed locally, so a reload keeps the removal. */
  readonly removedImageIds: readonly string[];
}

interface StoredShare {
  url: string | null;
  text: string;
  truncated: boolean;
  inboxId: string | null;
  dropped: number;
  skipped: boolean;
  shareError: ShareError | null;
  failed: boolean;
  removedImageIds: readonly string[];
}

export type ShareState =
  | { readonly kind: 'empty' }
  | { readonly kind: 'edit' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'problem'; readonly streamId: string };

/** Result of saving into one of the chosen streams. */
type TargetOutcome =
  | { readonly kind: 'saved' }
  /** Nothing was handed to a draft: the share can be offered again. */
  | { readonly kind: 'kept'; readonly reason: string }
  /** The stream now holds a draft, an unclear write or open uploads. */
  | { readonly kind: 'held'; readonly detail: string }
  /** Logout or account switch: nothing more to show. */
  | { readonly kind: 'aborted' };

export interface ShareStreamChoice {
  readonly streamId: string;
  readonly label: string;
  /** ADR-38 §4: the stream's icon, if any (shared across members). */
  readonly icon: StreamIcon | undefined;
  /** ADR-38 §7: the icon's own image URL (thumb/blob), if any. */
  readonly imageUrl: string | null;
}

function parseShareError(value: unknown): ShareError | null {
  return value === 'read' ||
    value === 'type' ||
    value === 'size' ||
    value === 'full'
    ? value
    : null;
}

@Injectable({ providedIn: 'root' })
export class ShareHandoff {
  private readonly i18n = inject(I18n);
  private readonly session = inject(SessionState);
  private readonly nav = inject(StreamNav);
  private readonly streamIconState = inject(StreamIconState);
  private readonly archivedState = inject(ArchivedStreamsState);
  private readonly inbox = inject(SHARE_INBOX);
  private readonly imageOperations = inject(ImageOperations);
  private readonly injector = inject(Injector);
  /** What was shared; null once handed to a draft or dismissed. */
  readonly content = signal<ShareContent | null>(null);
  /** The editable entry text (starts as the suggestion). */
  readonly text = signal('');
  readonly state = signal<ShareState | null>(null);
  /** Result message for the live region. */
  readonly message = noticeSignal(this.i18n);
  /** null until the person touched the list (then the default applies). */
  private readonly chosen = signal<ReadonlySet<string> | null>(null);
  private intakeVersion = 0;
  /** Account the visible share was shown/adopted under; none while logged out. */
  private owner: string | undefined;

  readonly visible = computed(() => this.state() !== null);
  /** Short, everyday hints for files that could not all be taken over. */
  readonly hints = computed(() => {
    const content = this.content();
    if (!content) return [];
    const hints: string[] = [];
    if (content.failed || content.shareError === 'read')
      hints.push(this.i18n.t('shell.shareFailed'));
    else if (content.shareError === 'type')
      hints.push(this.i18n.t('shell.shareType'));
    else if (content.shareError === 'size')
      hints.push(this.i18n.t('shell.shareSize'));
    else if (content.shareError === 'full')
      hints.push(this.i18n.t('shell.shareFull'));
    if (content.dropped > 0) hints.push(this.i18n.t('shell.shareDropped'));
    if (content.skipped) hints.push(this.i18n.t('shell.shareSkipped'));
    return hints;
  });
  readonly choices = computed<ShareStreamChoice[]>(() => {
    const streams = this.session.streams();
    // #283 part 1: same overview order; labels still follow creation order.
    const labels = creationOrderLabels(streams);
    const icons = this.streamIconState.icons();
    // ADR-40: archived streams are no target; names keep using the full list.
    const archived = this.archivedState.archivedIds();
    return sortedByActivity(
      streams.filter((stream) => !archived.has(stream.streamId)),
    ).map((stream) => ({
      streamId: stream.streamId,
      label: labels.get(stream.streamId) ?? stream.name,
      icon: icons.get(stream.streamId),
      imageUrl: this.streamIconState.iconImageUrl(stream.streamId),
    }));
  });
  /**
   * Picked streams in list order; with exactly one stream it is the only
   * sensible target and starts picked.
   */
  readonly targets = computed<readonly ShareStreamChoice[]>(() => {
    const choices = this.choices();
    const chosen = this.chosen();
    if (!chosen) return choices.length === 1 ? choices : [];
    return choices.filter((choice) => chosen.has(choice.streamId));
  });
  /** Why confirming is impossible right now; '' when it is possible. */
  readonly blocker = computed(() => {
    const session = this.session;
    if (session.online() && session.outbox.count() > 0)
      return this.i18n.t('shell.waitingChangesSendFirst');
    if (!session.online() || session.queueMode())
      return this.i18n.t('shell.offlineEntryNotCreatedKept');
    if (session.offlineSince() || session.offlineUnconfirmed())
      return this.i18n.t('shell.signInNotVerifiedConnectFirst');
    const targets = this.targets();
    const open = this.content()?.images.length
      ? targets.find((target) =>
          session.imageOperations.selection(target.streamId),
        )
      : undefined;
    if (open) {
      const reason = this.i18n.t('shell.shareStreamImagesOpen');
      return targets.length > 1 ? `${open.label}: ${reason}` : reason;
    }
    if (!session.canSwitch())
      return this.i18n.t('shell.unsavedDraftFinishFirst');
    return '';
  });
  readonly canConfirm = computed(
    () =>
      this.state()?.kind === 'edit' &&
      this.targets().length > 0 &&
      !!this.text().trim() &&
      !this.blocker(),
  );

  constructor() {
    void this.inbox.pruneShares().catch(() => undefined);
    this.take();
    // Stream ids and results belong to one account: another account starts
    // over with its own picks; a finished result is dropped. A share that
    // arrived while logged out belongs to nobody yet and is adopted by the
    // account that logs in; once adopted, logout or an account switch drops
    // it, so another account never sees it.
    let accountId = this.session.account()?.accountId;
    this.owner = accountId;
    effect(() => {
      const current = this.session.account()?.accountId;
      untracked(() => {
        if (current !== accountId) {
          accountId = current;
          this.chosen.set(null);
          if (this.owner !== undefined && this.owner !== current) {
            this.owner = undefined;
            this.reset();
          } else {
            const kind = this.state()?.kind;
            if (kind === 'problem' || kind === 'saving') this.reset();
          }
        }
        if (this.owner === undefined && current !== undefined && this.visible())
          this.owner = current;
      });
    });
  }

  /** Takes over `/share?…` once and removes it from the address bar. */
  private take(): void {
    const version = ++this.intakeVersion;
    const path = window.location.pathname;
    if (path === SHARE_PATH || path === `${SHARE_PATH}/`) {
      const query = new URLSearchParams(window.location.search);
      const base = interpretShare(
        shareParamsFromSearch(window.location.search),
      );
      const content = this.makeContent(base, {
        inboxId: query.get('inbox'),
        shareError: parseShareError(query.get('shareError')),
        failed: query.get('failed') === '1',
      });
      window.history.replaceState(window.history.state, '', '/');
      this.begin(content);
      this.store(this.content());
      if (content?.inboxId)
        void this.loadInbox(content.inboxId, content, version);
      return;
    }
    this.restore(version);
  }

  private makeContent(
    base: SharedContent | null,
    controls: {
      inboxId: string | null;
      shareError: ShareError | null;
      failed: boolean;
    },
  ): ShareContent | null {
    if (!base && !controls.inboxId && !controls.shareError && !controls.failed)
      return null;
    return {
      url: base?.url ?? null,
      text: base?.text ?? '',
      truncated: base?.truncated ?? false,
      images: [],
      inboxId: controls.inboxId,
      dropped: 0,
      skipped: false,
      shareError: controls.shareError,
      failed: controls.failed,
      removedImageIds: [],
    };
  }

  private begin(content: ShareContent | null): void {
    const next =
      content && content.images.length > 0 && !content.text.trim()
        ? { ...content, text: imageCaption() }
        : content;
    this.content.set(next);
    this.text.set(next?.text ?? '');
    this.chosen.set(null);
    this.message.set('');
    const usable = !!next && (!!next.text.trim() || next.images.length > 0);
    this.state.set(next && usable ? { kind: 'edit' } : { kind: 'empty' });
  }

  private store(content: ShareContent | null): void {
    const value: StoredShare | null = content
      ? {
          url: content.url,
          text: content.text,
          truncated: content.truncated,
          inboxId: content.inboxId,
          dropped: content.dropped,
          skipped: content.skipped,
          shareError: content.shareError,
          failed: content.failed,
          removedImageIds: [...content.removedImageIds],
        }
      : null;
    try {
      sessionStorage.setItem(SHARE_STORAGE_KEY, JSON.stringify(value));
    } catch {
      // Memory only: a reload then loses the share, nothing else.
    }
  }

  private restore(version: number): void {
    try {
      const raw = sessionStorage.getItem(SHARE_STORAGE_KEY);
      if (raw === null) return;
      const value: unknown = JSON.parse(raw);
      if (value === null) return this.begin(null);
      if (typeof value !== 'object') return this.forget();
      const stored = value as Record<string, unknown>;
      if (typeof stored['text'] !== 'string') return this.forget();
      const inboxId =
        typeof stored['inboxId'] === 'string' && stored['inboxId']
          ? stored['inboxId']
          : null;
      const shareError = parseShareError(stored['shareError']);
      const failed = stored['failed'] === true;
      const dropped =
        typeof stored['dropped'] === 'number' &&
        Number.isFinite(stored['dropped']) &&
        stored['dropped'] > 0
          ? Math.floor(stored['dropped'])
          : 0;
      const skipped = stored['skipped'] === true;
      if (
        !stored['text'].trim() &&
        !inboxId &&
        !shareError &&
        !failed &&
        !dropped &&
        !skipped
      )
        return this.forget();
      const removedImageIds = Array.isArray(stored['removedImageIds'])
        ? stored['removedImageIds'].filter(
            (id): id is string => typeof id === 'string',
          )
        : [];
      const content: ShareContent = {
        url: typeof stored['url'] === 'string' ? stored['url'] : null,
        text: stored['text'],
        truncated: stored['truncated'] === true,
        images: [],
        inboxId,
        dropped,
        skipped,
        shareError,
        failed,
        removedImageIds,
      };
      this.begin(content);
      this.store(this.content());
      if (inboxId) void this.loadInbox(inboxId, content, version);
    } catch {
      this.forget();
    }
  }

  private async loadInbox(
    id: string,
    previous: ShareContent,
    version: number,
  ): Promise<void> {
    const images: SharedImage[] = [];
    try {
      const record = await this.inbox.readShare(id);
      if (version !== this.intakeVersion) return;
      if (!record) {
        this.begin(previous);
        this.store(this.content());
        return;
      }
      const removed = new Set(previous.removedImageIds);
      for (const [index, file] of record.files.slice(0, 4).entries()) {
        const imageId = `${id}:${index}`;
        if (removed.has(imageId)) continue;
        images.push({
          id: imageId,
          blob: file.blob,
          type: file.type || file.blob.type,
          url: URL.createObjectURL(file.blob),
        });
      }
      const next: ShareContent = {
        ...previous,
        images,
        dropped: record.dropped,
        skipped: record.skipped,
      };
      this.begin(next);
      this.store(this.content());
    } catch {
      // Revoke any URLs created before a malformed record or a blocked URL
      // API interrupted the intake; the text share remains usable.
      this.revokeUrls(images.map((image) => image.url));
      if (version === this.intakeVersion) {
        this.begin(previous);
        this.store(this.content());
      }
    }
  }

  private revokeUrls(urls: readonly string[]): void {
    for (const url of urls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // A blocked URL API must not prevent the rest of the cleanup.
      }
    }
  }

  private forget(): void {
    try {
      sessionStorage.removeItem(SHARE_STORAGE_KEY);
    } catch {
      // Nothing stored.
    }
  }

  private async deleteInbox(id: string): Promise<void> {
    try {
      await this.inbox.deleteShare(id);
    } catch {
      // The visible share must still be dismissible if storage is blocked.
    }
  }

  private reset(): void {
    const content = this.content();
    if (content?.inboxId) void this.deleteInbox(content.inboxId);
    if (content) this.revokeUrls(content.images.map((image) => image.url));
    this.intakeVersion++;
    this.forget();
    this.content.set(null);
    this.text.set('');
    this.chosen.set(null);
    this.message.set('');
    this.state.set(null);
  }

  /** Adds the stream to the targets, or removes it again. */
  choose(streamId: string): void {
    if (this.state()?.kind !== 'edit') return;
    const next = new Set(this.targets().map((target) => target.streamId));
    if (!next.delete(streamId)) next.add(streamId);
    this.chosen.set(next);
  }

  setText(text: string): void {
    if (this.state()?.kind === 'edit') this.text.set(text);
  }

  /** Remove one shared photo without touching the other photos or text. */
  removeImage(id: string): void {
    if (this.state()?.kind !== 'edit') return;
    const current = this.content();
    const image = current?.images.find((each) => each.id === id);
    if (!current || !image) return;
    this.revokeUrls([image.url]);
    const next: ShareContent = {
      ...current,
      images: current.images.filter((each) => each.id !== id),
      removedImageIds: [...current.removedImageIds, id],
    };
    this.content.set(next);
    this.text.set(next.text);
    this.state.set(
      next.text.trim() || next.images.length > 0
        ? { kind: 'edit' }
        : { kind: 'empty' },
    );
    this.store(next);
  }

  /** Cancel / close: back to the normal app, nothing is created. */
  dismiss(): void {
    if (this.state()?.kind === 'saving') return;
    this.reset();
  }

  /** Shows the stream the draft was kept in. */
  openTarget(): void {
    const state = this.state();
    if (state?.kind !== 'problem') return;
    if (this.session.selected() === state.streamId) this.nav.show();
    this.reset();
  }

  /**
   * Creates one entry per chosen stream, one after the other, through the
   * normal create path (server confirmation before „gespeichert“). It stops
   * at the first stream that did not confirm. Answers that arrive after
   * logout, an account switch or a 401 are discarded (session generation).
   */
  async confirm(): Promise<void> {
    if (!this.canConfirm()) return;
    const targets = this.targets();
    const text = this.text();
    const photos = [...(this.content()?.images ?? [])];
    const prepared: Blob[] = [];
    const several = targets.length > 1;
    const generation = this.session.sessionGeneration();
    const accountId = this.session.account()?.accountId;
    const current = () =>
      generation === this.session.sessionGeneration() &&
      accountId === this.session.account()?.accountId;
    this.state.set({ kind: 'saving' });
    this.message.set(this.i18n.t('shell.savingEllipsis'));
    for (const [index, target] of targets.entries()) {
      const outcome = await this.saveInto(target.streamId, {
        text,
        photos,
        prepared,
        several,
        current,
      });
      if (!current() || outcome.kind === 'aborted') return;
      if (outcome.kind === 'saved') continue;
      const saved = targets.slice(0, index);
      if (outcome.kind === 'kept')
        this.keep(outcome.reason, saved, targets.slice(index));
      else this.hold(outcome.detail, saved, target, targets.slice(index + 1));
      return;
    }
    await this.finish(targets, current);
  }

  private async saveInto(
    streamId: string,
    share: {
      readonly text: string;
      readonly photos: readonly SharedImage[];
      /** Resized photos, filled by the first stream and reused. */
      readonly prepared: Blob[];
      readonly several: boolean;
      readonly current: () => boolean;
    },
  ): Promise<TargetOutcome> {
    const session = this.session;
    const { photos, current } = share;
    const kept = (reason: string): TargetOutcome => ({ kind: 'kept', reason });
    const unexpected = () => this.i18n.t('shell.unexpectedErrorCheckStream');
    let handedOver = false;
    try {
      // The situation may have changed since the previous stream.
      const blocker = this.blocker();
      if (blocker) return kept(blocker);
      await session.select(streamId);
      if (!current()) return { kind: 'aborted' };
      if (session.selected() !== streamId || !session.ready())
        return kept(this.i18n.t('shell.streamLoadFailedNothingCreated'));
      if (photos.length > 0 && session.imageOperations.selection(streamId))
        return kept(this.i18n.t('shell.shareStreamImagesOpen'));
      session.beginCreate('item');
      if (!session.draft())
        return kept(this.i18n.t('shell.openOperationNothingCreated'));
      if (photos.length > 0) {
        const refused = await this.stagePhotos(streamId, share);
        if (!current()) return { kind: 'aborted' };
        if (refused) return kept(refused);
        session.composerImagesPending.set(true);
      }
      session.setDraftText(
        share.text,
        photos.length > 0 && share.text === imageCaption()
          ? 'image-caption'
          : undefined,
      );
      // From here on the session owns the text (draft, 401 stash, unclear
      // result handling); the share must not be offered a second time.
      this.forget();
      const earlier = new Set(this.imageOperations.operations());
      handedOver = photos.length === 0;
      await session.saveDraft();
      if (!current()) return { kind: 'aborted' };
      if (photos.length === 0) return this.textOutcome();
      if (session.draft()) {
        // start() refused or the draft could not be handed over: keep the
        // inbox record, discard only this attempt's local selection/draft.
        session.discardDraft();
        return kept(
          session.writeMessage() ||
            session.imageOperations.notice() ||
            unexpected(),
        );
      }
      // One stream shows the upload progress itself. With several, every
      // upload must be confirmed before the share counts as saved.
      const upload = this.imageOperations
        .operations()
        .find((op) => !earlier.has(op) && op.scope.stream === streamId);
      if (!share.several || !upload) return { kind: 'saved' };
      await this.settled(upload);
      if (!current()) return { kind: 'aborted' };
      return this.imageOperations.operations().includes(upload)
        ? { kind: 'held', detail: upload.status() }
        : { kind: 'saved' };
    } catch (error) {
      if (!current()) return { kind: 'aborted' };
      // A dispatched write may have arrived: never offer it again.
      if (handedOver) return { kind: 'held', detail: unexpected() };
      if (photos.length > 0) session.imageOperations.discardSelection(streamId);
      session.discardDraft();
      return kept(
        photos.length > 0 && error instanceof Error && error.message
          ? error.message
          : unexpected(),
      );
    }
  }

  /** Stages the photos for one stream; returns why it was refused, if so. */
  private async stagePhotos(
    streamId: string,
    share: {
      readonly photos: readonly SharedImage[];
      readonly prepared: Blob[];
      readonly current: () => boolean;
    },
  ): Promise<string> {
    const images = this.session.imageOperations;
    const batch = images.stage(streamId, '');
    for (const [index, photo] of share.photos.entries()) {
      let blob = share.prepared[index];
      if (!blob) {
        const file = new File([photo.blob], 'geteilt', {
          type: photo.type || photo.blob.type,
        });
        blob = await prepareImage(file, this.i18n.language());
        share.prepared[index] = blob;
      }
      if (!share.current()) return '';
      if (!images.addPrepared(batch, blob)) {
        images.discardSelection(streamId);
        this.session.discardDraft();
        return (
          images.notice() || this.i18n.t('shell.unexpectedErrorCheckStream')
        );
      }
    }
    return '';
  }

  /** Waits until the upload is confirmed (removed) or has stopped. */
  private settled(upload: ImageOperation): Promise<void> {
    return new Promise((resolve) => {
      const watch = effect(
        () => {
          if (
            this.imageOperations.operations().includes(upload) &&
            upload.busy()
          )
            return;
          watch.destroy();
          resolve();
        },
        { injector: this.injector, manualCleanup: true },
      );
    });
  }

  private textOutcome(): TargetOutcome {
    const session = this.session;
    if (
      session.writeMessage() === this.i18n.t('shell.savedMessage') &&
      !session.draft()
    )
      return { kind: 'saved' };
    const detail = session.uncertain()
      ? this.i18n.t('shell.outcomeUnclearResolveDraftKeptInStream')
      : session.draft()
        ? this.i18n.t('shell.notSavedTextKeptAsDraft', {
            error: session.writeMessage(),
          })
        : // Unclear answer already handed to the queue (ADR-24 §3).
          session.writeMessage();
    return { kind: 'held', detail };
  }

  /** Nothing was handed over: stay editable for the missing streams only. */
  private keep(
    reason: string,
    saved: readonly ShareStreamChoice[],
    missing: readonly ShareStreamChoice[],
  ): void {
    this.chosen.set(new Set(missing.map((target) => target.streamId)));
    this.store(this.content());
    this.state.set({ kind: 'edit' });
    this.message.set(
      [
        this.named('shell.shareSavedIn', saved),
        this.named('shell.shareNotSavedIn', missing),
        reason,
      ]
        .filter(Boolean)
        .join(' '),
    );
  }

  /** The failing stream keeps the text; say what happened everywhere else. */
  private hold(
    detail: string,
    saved: readonly ShareStreamChoice[],
    failed: ShareStreamChoice,
    notAttempted: readonly ShareStreamChoice[],
  ): void {
    const images = this.content()?.images ?? [];
    this.revokeUrls(images.map((image) => image.url));
    this.content.set(null);
    this.state.set({ kind: 'problem', streamId: failed.streamId });
    this.message.set(
      [
        this.named('shell.shareSavedIn', saved),
        `${failed.label}: ${detail}`,
        this.named('shell.shareNotAttempted', notAttempted),
      ]
        .filter(Boolean)
        .join(' '),
    );
  }

  private named(
    key:
      | 'shell.shareSavedIn'
      | 'shell.shareNotSavedIn'
      | 'shell.shareNotAttempted',
    streams: readonly ShareStreamChoice[],
  ): string {
    return streams.length
      ? this.i18n.t(key, {
          names: streams.map((stream) => stream.label).join(', '),
        })
      : '';
  }

  /** Everything confirmed: no result view, straight to where it went. */
  private async finish(
    targets: readonly ShareStreamChoice[],
    current: () => boolean,
  ): Promise<void> {
    const content = this.content();
    if (content?.inboxId) await this.deleteInbox(content.inboxId);
    if (!current()) return;
    if (content) this.revokeUrls(content.images.map((image) => image.url));
    this.content.set(null);
    this.reset();
    if (targets.length > 1) {
      if (this.nav.view() === 'stream') this.nav.toList();
    } else if (this.session.selected() === targets[0]?.streamId)
      this.nav.show();
  }
}
