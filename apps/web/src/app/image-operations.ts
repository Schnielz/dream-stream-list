import {
  DestroyRef,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  isOnlineResult,
  type ImageCommand,
  type ImageIndexEntry,
  type ImageMutationRequest,
  type OnlineCommand,
  stripMarkdown,
} from '@dream-stream/contracts';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';
import { ImageUploadBatch } from './image-upload';
import { ApiFailure, ReadApi } from './read-api';
import { readFreshPage, type ScopedTokens } from './scoped-writes';

export interface ImageScope {
  readonly accountId: string;
  readonly generation: number;
  readonly stream: string;
  readonly tokens: ScopedTokens;
}
export interface ImageOperationContext {
  capture(stream: string): ImageScope | null;
  current(scope: ImageScope): boolean;
  changed(scope: ImageScope): void;
  expired(generation: number): void;
  /** Entry ids the given stream shows now, or null when it is not shown. */
  entryIds?(stream: string): readonly string[] | null;
}
export interface ImageOperation {
  readonly id: string;
  readonly scope: ImageScope;
  readonly command: ImageCommand;
  readonly batch: ImageUploadBatch;
  readonly status: ReturnType<typeof signal<string>>;
  readonly busy: ReturnType<typeof signal<boolean>>;
  readonly uncertain: ReturnType<typeof signal<ImageMutationRequest | null>>;
  readonly remaining: string[];
  readonly reviewText: ReturnType<typeof signal<string | null>>;
  nextId: string;
  /** Entries of the stream before a create was sent (see `heldBackEntries`). */
  readonly known: ReadonlySet<string> | null;
  expectedEntryToken: string | null;
  reviewToken: string | null;
}
/**
 * #286 AC6: a server-confirmed image write whose result the stream does not
 * show yet. Memory only; it neither fences writes nor counts as retained.
 */
export interface ConfirmedImages {
  readonly id: string;
  readonly scope: ImageScope;
  /** Known for attach; a create's entry is found through its images. */
  readonly entryId: string | null;
  /** The created entry's text (null for attach). */
  readonly text: string | null;
  readonly imageIds: readonly string[];
  /** Entry ids the stream showed before the create was sent. */
  readonly known: ReadonlySet<string> | null;
  /** `performance.now()` at confirmation. */
  readonly at: number;
}
/** What one rendered stream currently shows. */
export interface DisplayedStream {
  readonly accountId: string;
  readonly stream: string;
  readonly entryIds: ReadonlySet<string>;
  readonly index: readonly ImageIndexEntry[];
  /** Start (`performance.now()`) of the newest applied server index read. */
  readonly indexReadAt: number | null;
  /**
   * Start of the newest index read that brought no server answer (failed or
   * offline). Optional: absent means none.
   */
  readonly indexFailedAt?: number | null;
}
/**
 * The placeholder may go once its entry is displayed with every image – or
 * once an index read started after the confirmation lacks them (the entry or
 * images were removed meanwhile), so it never waits forever. A failed index
 * read after the confirmation also ends the wait: the entry then shows
 * without images (the image notice explains) instead of staying hidden.
 */
export function confirmationDisplayed(
  confirmed: ConfirmedImages,
  view: DisplayedStream,
): boolean {
  if (
    confirmed.scope.accountId !== view.accountId ||
    confirmed.scope.stream !== view.stream
  )
    return false;
  const byId = new Map(view.index.map((image) => [image.imageId, image]));
  const shown = confirmed.imageIds.map((id) => byId.get(id));
  if (shown.every((image) => image && view.entryIds.has(image.entryId)))
    return true;
  if (
    view.indexFailedAt !== undefined &&
    view.indexFailedAt !== null &&
    view.indexFailedAt > confirmed.at
  )
    return true;
  return (
    view.indexReadAt !== null &&
    view.indexReadAt > confirmed.at &&
    shown.some((image) => !image)
  );
}
/**
 * #286 review P2: rows a still waiting confirmed create may be, so the list
 * never shows them beside the placeholder while only the entry list (not
 * yet the image index) has the new entry. The create result carries no
 * entry id; a candidate is an entry absent before the create was sent with
 * the created text. Released together with the placeholder (same signals),
 * so the swap happens in one render.
 */
export function heldBackEntries(
  waiting: readonly ConfirmedImages[],
  entries: readonly {
    readonly entryId: string;
    readonly type: string;
    readonly content: { readonly text?: string };
  }[],
): ReadonlySet<string> {
  const held = new Set<string>();
  for (const confirmed of waiting) {
    if (confirmed.entryId !== null || confirmed.text === null) continue;
    for (const entry of entries)
      if (
        entry.type === 'item' &&
        entry.content.text === confirmed.text &&
        !confirmed.known?.has(entry.entryId)
      )
        held.add(entry.entryId);
  }
  return held;
}
interface StagedImages {
  readonly scope: ImageScope;
  readonly entry: string;
  readonly batch: ImageUploadBatch;
}
const rejected = (error: unknown) =>
  error instanceof ApiFailure &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 408;

/** Root/tab lifetime, memory only. Detached operations never own the current composer. */
@Injectable({ providedIn: 'root' })
export class ImageOperations {
  private readonly api = inject(ReadApi);
  private readonly i18n = inject(I18n);
  private context: ImageOperationContext | null = null;
  private readonly staged = new Map<string, StagedImages>();
  private uploadTail: Promise<void> = Promise.resolve();
  readonly operations = signal<readonly ImageOperation[]>([]);
  readonly confirmed = signal<readonly ConfirmedImages[]>([]);
  readonly notice = noticeSignal(this.i18n);
  readonly revision = signal(0);
  readonly selections = computed(() => {
    this.revision();
    return [...this.staged.values()].filter((s) => s.batch.files().length > 0);
  });
  conflicts(stream: string, command: OnlineCommand | ImageCommand): boolean {
    return this.operations().some((op) => {
      if (op.scope.stream !== stream) return false;
      if (command.kind === 'reorder' || command.kind === 'undo') return false;
      const target =
        op.command.kind === 'createWithImages' ? null : op.command.entryId;
      if (!target) return false;
      if (command.kind === 'deleteMany')
        return command.entryIds.includes(target);
      return 'entryId' in command && command.entryId === target;
    });
  }
  /** Engineering memory budget, not a new per-entry product limit. Never evicts. */
  addPrepared(batch: ImageUploadBatch, blob: Blob): boolean {
    if (batch.files().length >= 4) {
      this.notice.set(this.i18n.t('editor.maxFourImagesPerEntry'));
      return false;
    }
    const batches = [...this.staged.values()]
      .map((s) => s.batch)
      .concat(this.operations().map((op) => op.batch));
    const bytes = batches
      .flatMap((b) => b.files())
      .reduce((sum, f) => sum + f.blob.size, 0);
    if (bytes + blob.size > 128 * 1024 * 1024) {
      this.notice.set(this.i18n.t('editor.tooManyOpenImages'));
      return false;
    }
    if (!batches.includes(batch)) return false;
    batch.add(blob);
    this.revision.update((n) => n + 1);
    return true;
  }
  discard(op: ImageOperation): void {
    if (op.busy()) return;
    op.batch.clear();
    this.operations.update((ops) => ops.filter((each) => each !== op));
  }
  hasRetained(): boolean {
    return (
      !!this.operations().length ||
      [...this.staged.values()].some((s) => s.batch.files().length)
    );
  }
  hasForStream(stream: string): boolean {
    return (
      this.operations().some((op) => op.scope.stream === stream) ||
      this.selections().some((selection) => selection.scope.stream === stream)
    );
  }
  /** Transfer snapshots must not race retained attachments or target-stream uploads. */
  blocksTransfer(
    source: string,
    entryIds: readonly string[],
    targets: readonly string[] = [],
  ): boolean {
    this.revision();
    return (
      targets.some((stream) => this.hasForStream(stream)) ||
      entryIds.some((entryId) =>
        this.conflicts(source, { kind: 'attach', entryId, imageId: '' }),
      ) ||
      this.selections().some(
        (selection) =>
          selection.scope.stream === source &&
          entryIds.includes(selection.entry),
      )
    );
  }
  constructor() {
    const warn = (event: BeforeUnloadEvent) => {
      if (
        this.operations().length ||
        [...this.staged.values()].some((s) => s.batch.files().length)
      )
        event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('beforeunload', warn);
      this.clear();
    });
  }
  bind(context: ImageOperationContext): void {
    this.context = context;
  }
  private key(stream: string, entry: string): string {
    return JSON.stringify([stream, entry]);
  }
  stage(stream: string, entry = ''): ImageUploadBatch {
    const key = this.key(stream, entry);
    const existing = this.staged.get(key);
    if (existing && this.context?.current(existing.scope))
      return existing.batch;
    const scope = this.context?.capture(stream);
    if (!scope) throw new Error(this.i18n.t('editor.imagePickerNeedsSession'));
    const batch = new ImageUploadBatch({
      put: (id, blob) => this.put(scope, id, blob),
      check: async (id) => {
        this.assertCurrent(scope);
        await this.api.imageBlob(stream, id, 'thumb');
      },
      rejected,
      conflict: (error) => error instanceof ApiFailure && error.status === 409,
      absent: (error) => error instanceof ApiFailure && error.status === 404,
    });
    this.staged.set(key, { scope: structuredClone(scope), entry, batch });
    this.revision.update((n) => n + 1);
    return batch;
  }
  /** The non-empty local selection of a composer ('') or an entry. */
  selection(stream: string, entry = ''): ImageUploadBatch | null {
    this.revision();
    const batch = this.staged.get(this.key(stream, entry))?.batch;
    return batch?.files().length ? batch : null;
  }
  /** Drops confirmed placeholders the given stream view now shows. */
  settle(view: DisplayedStream): void {
    const open = this.confirmed();
    const next = open.filter((each) => !confirmationDisplayed(each, view));
    if (next.length !== open.length) this.confirmed.set(next);
  }
  /**
   * A fresh server stream list without a stream ends all local image work
   * there: nothing can be written or shown in it any more. Returns whether
   * unsent selections or unsettled operations were dropped.
   */
  retainStreams(streamIds: readonly string[]): boolean {
    const keep = new Set(streamIds);
    let dropped = false;
    for (const [key, staged] of this.staged)
      if (!keep.has(staged.scope.stream)) {
        dropped ||= staged.batch.files().length > 0;
        staged.batch.clear();
        this.staged.delete(key);
      }
    const ops = this.operations();
    const live = ops.filter((op) => keep.has(op.scope.stream));
    if (live.length !== ops.length) {
      dropped = true;
      for (const op of ops) if (!live.includes(op)) op.batch.clear();
      this.operations.set(live);
    }
    const confirmed = this.confirmed();
    if (confirmed.some((each) => !keep.has(each.scope.stream)))
      this.confirmed.set(
        confirmed.filter((each) => keep.has(each.scope.stream)),
      );
    if (dropped) this.revision.update((n) => n + 1);
    return dropped;
  }
  hasSelection(stream: string): boolean {
    this.revision();
    return !!this.staged.get(this.key(stream, ''))?.batch.files().length;
  }
  discardSelection(stream: string, entry = ''): void {
    const key = this.key(stream, entry);
    this.staged.get(key)?.batch.clear();
    this.staged.delete(key);
    this.revision.update((n) => n + 1);
  }
  start(stream: string, command: ImageCommand): boolean {
    const entry = command.kind === 'createWithImages' ? '' : command.entryId;
    const key = this.key(stream, entry);
    const staged = this.staged.get(key);
    if (
      !staged?.batch.files().length ||
      !this.context?.current(staged.scope) ||
      !navigator.onLine ||
      this.conflicts(stream, command)
    )
      return false;
    if (this.operations().length >= 16) {
      this.notice.set(this.i18n.t('editor.tooManyOpenOperations'));
      return false;
    }
    const snapshot = structuredClone(command);
    if (snapshot.kind === 'createWithImages')
      snapshot.imageIds = staged.batch.files().map((f) => f.id);
    const id = crypto.randomUUID();
    const operation: ImageOperation = {
      id,
      nextId: id,
      known:
        snapshot.kind === 'createWithImages'
          ? new Set(this.context?.entryIds?.(stream) ?? [])
          : null,
      expectedEntryToken:
        snapshot.kind === 'createWithImages'
          ? null
          : (staged.scope.tokens.entryPreconditions[snapshot.entryId] ?? null),
      reviewToken: null,
      reviewText: signal(null),
      scope: structuredClone(staged.scope),
      command: snapshot,
      batch: staged.batch,
      status: noticeSignal(this.i18n, this.i18n.t('editor.imagesTransferring')),
      busy: signal(false),
      uncertain: signal(null),
      remaining: staged.batch.files().map((f) => f.id),
    };
    this.staged.delete(key);
    this.operations.update((ops) => [...ops, operation]);
    this.revision.update((n) => n + 1);
    void this.run(operation);
    return true;
  }
  /** The existing API admits one upload per account. Waiting never locks the UI. */
  private async put(scope: ImageScope, id: string, blob: Blob): Promise<void> {
    const previous = this.uploadTail;
    let release!: () => void;
    this.uploadTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      this.assertCurrent(scope);
      await this.api.uploadImage(scope.stream, id, blob);
    } finally {
      release();
    }
  }
  private assertCurrent(scope: ImageScope): void {
    if (!this.context?.current(scope))
      throw new Error(this.i18n.t('editor.sessionLostImagesKept'));
  }
  private live(op: ImageOperation): boolean {
    if (!this.operations().includes(op)) return false;
    if (this.context?.current(op.scope)) return true;
    op.status.set(this.i18n.t('editor.sessionLostImagesKept'));
    return false;
  }
  private async run(op: ImageOperation): Promise<void> {
    if (op.busy() || !this.live(op) || op.uncertain()) return;
    op.busy.set(true);
    try {
      await op.batch.send(this.i18n.language());
      if (!this.live(op)) return;
      if (op.batch.files().some((f) => f.phase !== 'uploaded')) {
        op.status.set(this.i18n.t('editor.notAllImagesArrived'));
        return;
      }
      while (op.remaining.length) {
        const fresh = readFreshPage(await this.api.entries(op.scope.stream));
        if (
          !fresh?.scoped ||
          fresh.page.entries.some((e) => e.streamId !== op.scope.stream)
        )
          throw new Error(this.i18n.t('editor.streamLoadFailed'));
        this.assertCurrent(op.scope);
        if (fresh.scoped.epoch !== op.scope.tokens.epoch)
          throw new Error(this.i18n.t('editor.streamResetReselect'));
        let input: ImageMutationRequest;
        if (op.command.kind === 'createWithImages')
          input = {
            operationId: op.nextId,
            precondition: { scope: 'epoch', epoch: op.scope.tokens.epoch },
            command: {
              ...structuredClone(op.command),
              imageIds: op.batch.files().map((f) => f.id),
            },
          };
        else {
          const token = fresh.scoped.entryPreconditions[op.command.entryId];
          if (!token) throw new Error(this.i18n.t('editor.entryGone'));
          if (
            op.remaining.length === op.batch.files().length &&
            token !== op.expectedEntryToken
          ) {
            op.reviewToken = token;
            const found = fresh.page.entries.find(
              (e) =>
                op.command.kind !== 'createWithImages' &&
                e.entryId === op.command.entryId,
            )?.content.text;
            op.reviewText.set(
              found === undefined
                ? this.i18n.t('editor.entryUnavailable')
                : stripMarkdown(found),
            );
            throw new Error(this.i18n.t('editor.entryChangedRecheck'));
          }
          input = {
            operationId: op.nextId,
            precondition: {
              scope: 'entries',
              entries: { [op.command.entryId]: token },
            },
            command: {
              ...op.command,
              imageId:
                op.batch.files()[op.batch.files().length - op.remaining.length]!
                  .id,
            },
          };
        }
        op.status.set(this.i18n.t('editor.entrySaving'));
        this.assertCurrent(op.scope);
        // Identity is recorded before dispatch; an unknown result is never retried.
        op.uncertain.set(input);
        const result = await this.api.mutateImages(op.scope.stream, input);
        if (!this.live(op)) return;
        if (!this.accept(op, result)) return;
      }
      this.complete(op);
    } catch (error) {
      if (!this.live(op)) return;
      if (error instanceof ApiFailure && error.status === 401)
        this.context?.expired(op.scope.generation);
      if (rejected(error)) {
        op.uncertain.set(null);
        op.nextId = crypto.randomUUID();
      }
      if (op.uncertain()) {
        op.status.set(this.i18n.t('editor.imagesUncertainSaved'));
        return;
      }
      let full = false;
      if (error instanceof ApiFailure && error.status === 409) {
        full = (await error.code()) === 'QUOTA_EXCEEDED';
        // The code is read asynchronously; the session may have ended since.
        if (!this.live(op)) return;
      }
      op.status.set(this.failureMessage(error, op, full));
    } finally {
      op.busy.set(false);
    }
  }
  private failureMessage(
    error: unknown,
    op: ImageOperation,
    storageFull: boolean,
  ): string {
    if (op.batch.files().some((f) => f.phase === 'unclear'))
      return this.i18n.t('editor.imagesUncertainArrived');
    // #293: everyday words; the format list is not shown up front.
    const messages: Record<number, string> = {
      401: this.i18n.t('shell.sessionExpiredSignInAgain'),
      409: this.i18n.t(
        storageFull
          ? 'editor.imagesSaveFailedStorage'
          : 'editor.imagesSaveConflict',
      ),
      413: this.i18n.t('editor.imageTooLarge'),
      415: this.i18n.t('editor.imageFormatUnsupported'),
      422: this.i18n.t('editor.imageUnusable'),
      429: this.i18n.t('editor.tooManyImagesAtOnce'),
    };
    const fallback = this.i18n.t('editor.imagesSaveFailed');
    if (error instanceof ApiFailure) return messages[error.status] ?? fallback;
    return error instanceof Error ? error.message : fallback;
  }
  private accept(op: ImageOperation, result: unknown): boolean {
    const input = op.uncertain();
    if (
      !input ||
      !isOnlineResult(result) ||
      result.operationId !== input.operationId
    )
      throw new Error(this.i18n.t('editor.imagesUncertainSaved'));
    op.uncertain.set(null);
    op.nextId = crypto.randomUUID();
    if (result.outcome !== 'applied') {
      op.status.set(this.i18n.t('editor.imagesSaveFailedRecheck'));
      return false;
    }
    if (input.command.kind === 'createWithImages') op.remaining.splice(0);
    else op.remaining.shift();
    return true;
  }
  async recover(
    op: ImageOperation,
    action: 'send' | 'check' | 'resend' | 'resolve',
  ): Promise<void> {
    if (op.busy() || !this.live(op) || !navigator.onLine) return;
    if (action === 'send') {
      // Only the exact state actually shown for review may be adopted.
      // Retrying a rejected PUT is not permission to rebase an attachment.
      if (op.reviewToken) op.expectedEntryToken = op.reviewToken;
      await this.run(op);
      return;
    }
    if (op.uncertain() && action !== 'resolve') return;
    op.busy.set(true);
    let resume = false;
    try {
      this.assertCurrent(op.scope);
      if (action === 'resolve') {
        const input = op.uncertain();
        if (!input) return;
        const result = await this.api.resolveMutation(
          op.scope.stream,
          input.operationId,
        );
        if (!this.live(op)) return;
        if (this.accept(op, result)) {
          if (!op.remaining.length) this.complete(op);
          else resume = true;
        }
      } else {
        if (action === 'check') await op.batch.check(this.i18n.language());
        else await op.batch.resend(this.i18n.language());
        if (!this.live(op)) return;
        op.status.set(op.batch.message());
        resume = op.batch.files().every((f) => f.phase === 'uploaded');
      }
    } catch (error) {
      if (this.live(op)) {
        const expired = error instanceof ApiFailure && error.status === 401;
        op.status.set(
          this.i18n.t(
            expired
              ? 'shell.sessionExpiredSignInAgain'
              : 'editor.actionFailedRetryLater',
          ),
        );
        if (expired) this.context?.expired(op.scope.generation);
      }
    } finally {
      op.busy.set(false);
    }
    if (resume) await this.run(op);
  }
  private complete(op: ImageOperation): void {
    const imageIds = op.batch.files().map((file) => file.id);
    op.batch.clear();
    this.operations.update((ops) => ops.filter((each) => each !== op));
    // #286 AC6: no success text; the placeholder stays until displayed.
    this.confirmed.update((confirmed) => [
      ...confirmed,
      {
        id: op.id,
        scope: op.scope,
        entryId:
          op.command.kind === 'createWithImages' ? null : op.command.entryId,
        text:
          op.command.kind === 'createWithImages'
            ? op.command.content.text
            : null,
        imageIds,
        known: op.known,
        at: performance.now(),
      },
    ]);
    this.revision.update((n) => n + 1);
    this.context?.changed(op.scope);
  }
  clear(): void {
    this.uploadTail = Promise.resolve();
    for (const staged of this.staged.values()) staged.batch.clear();
    this.staged.clear();
    for (const op of this.operations()) op.batch.clear();
    this.operations.set([]);
    this.confirmed.set([]);
    this.notice.set('');
    this.revision.update((n) => n + 1);
  }
}
