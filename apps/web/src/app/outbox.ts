import {
  DestroyRef,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import type {
  Entry,
  OnlineCommand,
  OnlineResult,
} from '@dream-stream/contracts';
import { isOnlineResult, itemExtrasOf } from '@dream-stream/contracts';
import {
  OUTBOX_FORMAT,
  OfflineCache,
  type OutboxItem,
  type OutboxNotice,
} from './offline-cache';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { buildMutation, readFreshPage } from './scoped-writes';
import { I18n } from './i18n/i18n';

/** Why the sender stopped before the queue was empty. */
export type OutboxStop =
  'offline' | 'unclear' | 'auth' | 'forbidden' | 'contention' | 'format' | null;

/** Identity the sender works for; `isCurrent` fences late answers (ADR-24 §3). */
export interface OutboxContext {
  readonly accountId: string;
  readonly isCurrent: () => boolean;
  /** The server rejected the session (401); the queue stays on the device. */
  readonly onUnauthorized?: () => void;
  /** Last known name of a stream, also after access to it ended (ADR-30). */
  readonly streamName?: (streamId: string) => string | undefined;
}

type Step = 'done' | 'next' | 'stop';
type CreateCommand = Extract<OnlineCommand, { kind: 'create' }>;

const MAX_CONFLICT_RETRIES = 3;
const BACKOFF_START_MS = 30_000;
const BACKOFF_MAX_MS = 300_000;
/** Another tab holds the sender lock: look again soon. */
const LOCK_BUSY_RETRY_MS = 5_000;
/** Upper bound of items handled in one run (guards against loops). */
const MAX_STEPS_PER_RUN = 200;

/** What a queued item asks for; equal keys mean an unchanged request. */
function requestKey(item: OutboxItem | undefined): string {
  if (!item) return '';
  return item.kind === 'create'
    ? JSON.stringify(['create', item.streamId, item.command])
    : JSON.stringify([
        'check',
        item.streamId,
        item.entryId,
        item.text,
        item.to,
      ]);
}
/** The stored item is still exactly the one the sender works on. */
function sameStep(current: OutboxItem | undefined, item: OutboxItem): boolean {
  return (
    !!current &&
    current.phase === item.phase &&
    current.operationId === item.operationId &&
    requestKey(current) === requestKey(item)
  );
}
/** A notice without "add again" (same content would fail again). */
function withoutReadd(notice: OutboxNotice): OutboxNotice {
  const { command: _dropped, ...rest } = notice;
  void _dropped;
  return rest;
}
const isPending = (current: OutboxItem | undefined) =>
  current?.phase === 'pending';

/**
 * Durable queue for exactly two commands, creating an entry and ticking a
 * checkbox (ADR-24 phase 2). Every send is rebased on a fresh read; an
 * operation whose outcome is open is always resolved before a new id is used,
 * and a new id is stored before it is sent, so nothing can apply twice.
 */
@Injectable({ providedIn: 'root' })
export class Outbox {
  private readonly i18n = inject(I18n);
  private readonly api = inject(ReadApi);
  private readonly cache = inject(OfflineCache);
  private readonly channel =
    typeof BroadcastChannel === 'undefined'
      ? null
      : new BroadcastChannel('dream-stream-outbox');

  /** Queued items of the current account, capture order. */
  readonly items = signal<OutboxItem[]>([]);
  readonly notices = signal<OutboxNotice[]>([]);
  readonly sending = signal(false);
  readonly stopReason = signal<OutboxStop>(null);
  /** Items applied by the server whose stream was not re-read yet. */
  readonly sentAwaitingRead = signal<OutboxItem[]>([]);
  readonly count = computed(() => this.items().length);
  /** Streams that received applied queue writes in the last flush. */
  readonly changedStreams = signal<ReadonlySet<string>>(new Set());

  private context: OutboxContext | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private backoff = BACKOFF_START_MS;
  /** Something was queued while a run was active: run again afterwards. */
  private dirty = false;
  private lastRunStopped = false;

  constructor() {
    if (this.channel) {
      this.channel.onmessage = () => void this.refresh();
      inject(DestroyRef).onDestroy(() => this.channel?.close());
    }
    inject(DestroyRef).onDestroy(() => clearTimeout(this.retryTimer));
  }

  /** Binds the queue to a server-confirmed (or last confirmed) account. */
  async attach(context: OutboxContext | null): Promise<void> {
    this.context = context;
    clearTimeout(this.retryTimer);
    this.backoff = BACKOFF_START_MS;
    this.stopReason.set(null);
    this.sentAwaitingRead.set([]);
    if (!context) {
      this.items.set([]);
      this.notices.set([]);
      return;
    }
    await this.refresh();
  }

  /** Re-reads the queue (other tabs may have changed it). */
  async refresh(): Promise<void> {
    const context = this.context;
    if (!context) return;
    const [items, notices] = await Promise.all([
      this.cache.outboxList(context.accountId),
      this.cache.noticeList(context.accountId),
    ]);
    if (this.context !== context || !context.isCurrent()) return;
    this.items.set(items);
    this.notices.set(notices);
  }

  private changed(): void {
    this.channel?.postMessage('changed');
  }

  /** Item ids of entries with a waiting checkbox change, per stream. */
  pendingCheck(entryId: string): Extract<OutboxItem, { kind: 'check' }> | null {
    for (const item of this.items())
      if (item.kind === 'check' && item.entryId === entryId) return item;
    return null;
  }

  async enqueueCreate(
    streamId: string,
    command: CreateCommand,
    operationId?: string,
  ): Promise<boolean> {
    const context = this.context;
    if (!context) return false;
    const stored = await this.cache.outboxPut({
      v: OUTBOX_FORMAT,
      accountId: context.accountId,
      streamId,
      createdAt: new Date().toISOString(),
      phase: operationId ? 'inflight' : 'pending',
      ...(operationId ? { operationId } : {}),
      kind: 'create',
      command,
    });
    await this.afterLocalChange(stored);
    return stored;
  }

  /**
   * Ticks a confirmed entry offline. Ticking it back while the change still
   * waits removes the change instead of queueing a second one.
   */
  async enqueueCheck(
    streamId: string,
    entry: Extract<Entry, { type: 'item' }>,
    operationId?: string,
    to = !entry.content.checked,
  ): Promise<boolean> {
    const context = this.context;
    if (!context) return false;
    const waiting = this.pendingCheck(entry.entryId);
    if (waiting) {
      if (waiting.phase !== 'pending' || waiting.seq === undefined)
        return false;
      const ok =
        to === waiting.from
          ? await this.cache.outboxSwap(
              context.accountId,
              waiting.seq,
              isPending,
              null,
            )
          : true;
      await this.afterLocalChange(ok);
      return ok;
    }
    const stored = await this.cache.outboxPut({
      v: OUTBOX_FORMAT,
      accountId: context.accountId,
      streamId,
      createdAt: new Date().toISOString(),
      phase: operationId ? 'inflight' : 'pending',
      ...(operationId ? { operationId } : {}),
      kind: 'check',
      entryId: entry.entryId,
      text: entry.content.text,
      from: entry.content.checked,
      to,
    });
    await this.afterLocalChange(stored);
    return stored;
  }

  /** Changes the checkbox of a queued creation that was never sent. */
  async setQueuedChecked(item: OutboxItem, checked: boolean): Promise<boolean> {
    if (
      item.kind !== 'create' ||
      item.phase !== 'pending' ||
      item.command.type !== 'item' ||
      !this.context
    )
      return false;
    if (item.seq === undefined) return false;
    const ok = await this.cache.outboxSwap(
      this.context.accountId,
      item.seq,
      isPending,
      {
        ...item,
        command: {
          ...item.command,
          content: { ...item.command.content, checked },
        },
      },
    );
    await this.afterLocalChange(ok);
    return ok;
  }

  /** Drops a queued change; only possible before it was ever sent. */
  async discard(item: OutboxItem): Promise<void> {
    if (item.phase !== 'pending' || item.seq === undefined || !this.context)
      return;
    const ok = await this.cache.outboxSwap(
      this.context.accountId,
      item.seq,
      isPending,
      null,
    );
    await this.afterLocalChange(ok);
  }

  async dismissNotice(notice: OutboxNotice): Promise<void> {
    if (notice.id === undefined || !this.context) return;
    await this.cache.noticeDelete(this.context.accountId, notice.id);
    await this.afterLocalChange(true);
  }

  /** "Erneut hinzufügen": a rejected creation becomes a new queued item. */
  async readdNotice(notice: OutboxNotice): Promise<void> {
    if (!notice.command || notice.id === undefined || !this.context) return;
    if (await this.enqueueCreate(notice.streamId, notice.command))
      await this.dismissNotice(notice);
  }

  private async afterLocalChange(changed: boolean): Promise<void> {
    if (changed) {
      this.changed();
      if (this.sending()) this.dirty = true;
    }
    await this.refresh();
  }

  /** Forgets read-pending sent items once their stream was read again. */
  streamRead(streamId: string): void {
    if (this.sentAwaitingRead().some((item) => item.streamId === streamId))
      this.sentAwaitingRead.update((items) =>
        items.filter((item) => item.streamId !== streamId),
      );
  }

  private scheduleRetry(context: OutboxContext, delay?: number): void {
    if (this.context !== context) return;
    clearTimeout(this.retryTimer);
    if (delay === undefined) {
      delay = this.backoff;
      this.backoff = Math.min(this.backoff * 2, BACKOFF_MAX_MS);
    }
    this.retryTimer = setTimeout(() => void this.flush(), delay);
  }

  /**
   * Sends the queue in capture order. One sender per device (Web Lock). Stops
   * at the first unclear outcome; conflicts become notices and do not stop it.
   * Returns true when at least one change was applied by the server.
   */
  async flush(): Promise<boolean> {
    const context = this.context;
    if (!context || !context.isCurrent()) return false;
    if (this.sending()) {
      this.dirty = true;
      return false;
    }
    if (typeof navigator === 'undefined' || !navigator.locks) return false;
    // The browser knows it is offline: the online event triggers the send.
    if (navigator.onLine === false) return false;
    // Nothing queued: no lock, no network.
    if (!(await this.cache.outboxList(context.accountId)).length) return false;
    if (this.sending() || !context.isCurrent()) return false;
    this.sending.set(true);
    this.dirty = false;
    let applied = false;
    let gotLock = false;
    try {
      await navigator.locks.request(
        'dream-stream-outbox',
        { ifAvailable: true },
        async (lock) => {
          if (!lock) return;
          gotLock = true;
          applied = await this.run(context);
        },
      );
    } finally {
      this.sending.set(false);
      if (this.context === context) await this.refresh();
    }
    // Another tab sends: try again soon, its changes reach us by broadcast.
    if (!gotLock) this.scheduleRetry(context, LOCK_BUSY_RETRY_MS);
    else if (this.dirty && this.context && !this.lastRunStopped)
      applied = (await this.flush()) || applied;
    return applied;
  }

  private async run(context: OutboxContext): Promise<boolean> {
    this.stopReason.set(null);
    const changed = new Set<string>();
    const gone = new Set<string>();
    const skipped = new Set<number>();
    const attempts = new Map<number, number>();
    let stopped = false;
    for (let step = 0; step < MAX_STEPS_PER_RUN; step++) {
      // Re-read every time: items captured meanwhile are sent in this run.
      const items = await this.cache.outboxList(context.accountId);
      if (!context.isCurrent() || this.context !== context) return false;
      const item = items.find(
        (i) =>
          i.seq !== undefined && !skipped.has(i.seq) && !gone.has(i.streamId),
      );
      if (!item) break;
      if (item.v !== OUTBOX_FORMAT) {
        // Never sent; later items still go out (documented in MINIMAL-OFFLINE).
        this.stopReason.set('format');
        skipped.add(item.seq!);
        continue;
      }
      // An item that keeps coming back unchanged is left for the next run.
      const tries = (attempts.get(item.seq!) ?? 0) + 1;
      attempts.set(item.seq!, tries);
      if (tries > 3) {
        skipped.add(item.seq!);
        continue;
      }
      const result = await this.process(context, item, gone);
      if (result === 'done') changed.add(item.streamId);
      if (result === 'stop') {
        stopped = true;
        break;
      }
    }
    if (changed.size) this.changedStreams.set(changed);
    this.lastRunStopped = stopped;
    const reason = this.stopReason();
    if (stopped && reason !== 'auth' && reason !== null)
      this.scheduleRetry(context);
    else if (!stopped) {
      this.backoff = BACKOFF_START_MS;
      clearTimeout(this.retryTimer);
    }
    return changed.size > 0;
  }

  /** Classifies a failed request into the ADR-24 answer table. */
  private async failure(
    context: OutboxContext,
    item: OutboxItem,
    error: unknown,
    gone: Set<string>,
  ): Promise<Step> {
    if (error instanceof ApiFailure && error.status === 401) {
      this.stopReason.set('auth');
      context.onUnauthorized?.();
      return 'stop';
    }
    if (error instanceof ApiFailure && error.status === 403) {
      // CSRF/origin and lost access share 403: only a fresh list decides.
      try {
        const list = await this.api.streams();
        if (!context.isCurrent()) return 'stop';
        const stream = list.streams.find((s) => s.streamId === item.streamId);
        if (!stream) {
          gone.add(item.streamId);
          await this.rejectLostStream(context, item.streamId);
          return 'next';
        }
        if (stream.role === 'viewer') {
          gone.add(item.streamId);
          await this.rejectStream(
            context,
            item.streamId,
            this.i18n.t('shell.noWriteAccessAnymore'),
          );
          return 'next';
        }
      } catch {
        // Undecidable: keep everything and stop.
      }
      this.stopReason.set('forbidden');
      return 'stop';
    }
    this.stopReason.set(
      error instanceof NetworkFailure ||
        (error instanceof DOMException && error.name === 'TimeoutError')
        ? 'offline'
        : 'unclear',
    );
    return 'stop';
  }

  /**
   * ADR-30 §7: access to a stream ended (left, removed, deleted; a fresh
   * list no longer shows it). Never-sent changes can be added again
   * elsewhere; sent ones with an open outcome cannot be checked any more
   * (`resolve` needs membership) and get neither „add again“ nor a retry.
   */
  async streamGone(streamId: string): Promise<void> {
    const context = this.context;
    if (!context || !context.isCurrent()) return;
    await this.rejectLostStream(context, streamId);
    await this.refresh();
  }

  private async rejectLostStream(
    context: OutboxContext,
    streamId: string,
  ): Promise<void> {
    const name = context.streamName?.(streamId);
    const stream = name ? `‚${name}‘` : this.i18n.t('shell.fallbackThisStream');
    const items = await this.cache.outboxList(context.accountId);
    for (const item of items.filter((i) => i.streamId === streamId)) {
      if (item.seq === undefined) continue;
      const notice: OutboxNotice =
        item.phase === 'inflight'
          ? {
              ...withoutReadd(this.noticeFor(this.toPending(item), '')),
              reason: this.i18n.t('shell.noAccessUnclearWhetherArrived', {
                stream,
              }),
              unclear: true,
            }
          : this.noticeFor(
              item,
              this.i18n.t('shell.noAccessAnymoreToStream', { stream }),
            );
      await this.cache.outboxSwap(
        context.accountId,
        item.seq,
        (current) => sameStep(current, item),
        null,
        notice,
      );
    }
    this.changed();
  }

  private async rejectStream(
    context: OutboxContext,
    streamId: string,
    reason: string,
  ): Promise<void> {
    const items = await this.cache.outboxList(context.accountId);
    for (const item of items.filter((i) => i.streamId === streamId))
      await this.swapReject(context, item, reason);
    this.changed();
  }

  /** Replaces exactly this item by a notice, if nobody changed it meanwhile. */
  private swapReject(
    context: OutboxContext,
    item: OutboxItem,
    reason: string,
    definite = false,
  ): Promise<boolean> {
    if (item.seq === undefined) return Promise.resolve(false);
    return this.cache.outboxSwap(
      context.accountId,
      item.seq,
      (current) => sameStep(current, item),
      null,
      // `definite`: the server answered that nothing was written.
      definite
        ? withoutReadd(this.noticeFor(this.toPending(item), reason))
        : this.noticeFor(item, reason),
    );
  }

  private noticeFor(item: OutboxItem, reason: string): OutboxNotice {
    // An item whose outcome is open may already exist on the server: no
    // "add again" for it, that could create a duplicate.
    const open = item.phase === 'inflight';
    return item.kind === 'create'
      ? {
          accountId: item.accountId,
          streamId: item.streamId,
          text: item.command.content.text,
          reason: open
            ? this.i18n.t('shell.reasonOutcomeUnclear', { reason })
            : reason,
          ...(open ? {} : { command: item.command }),
        }
      : {
          accountId: item.accountId,
          streamId: item.streamId,
          text: item.to
            ? this.i18n.t('shell.checkOffColonText', { text: item.text })
            : this.i18n.t('shell.uncheckColonText', { text: item.text }),
          reason,
        };
  }

  private async reject(
    context: OutboxContext,
    item: OutboxItem,
    reason: string,
    definite = false,
  ): Promise<Step> {
    await this.swapReject(context, item, reason, definite);
    this.changed();
    await this.refresh();
    return 'next';
  }

  /** Atomic phase change; false when the item was changed or discarded. */
  private async swap(
    context: OutboxContext,
    item: OutboxItem,
    next: OutboxItem,
  ): Promise<boolean> {
    if (item.seq === undefined) return false;
    const ok = await this.cache.outboxSwap(
      context.accountId,
      item.seq,
      (current) => sameStep(current, item),
      next,
    );
    if (ok) {
      this.changed();
      await this.refresh();
    }
    return ok;
  }

  private validResult(
    result: unknown,
    operationId: string,
  ): OnlineResult | null {
    return isOnlineResult(result) && result.operationId === operationId
      ? result
      : null;
  }

  private async process(
    context: OutboxContext,
    original: OutboxItem,
    gone: Set<string>,
  ): Promise<Step> {
    let item = original;
    // 1. An open outcome is resolved first, with exactly the stored stream.
    if (item.phase === 'inflight' && item.operationId) {
      let result: OnlineResult | null;
      try {
        result = this.validResult(
          await this.api.resolveMutation(item.streamId, item.operationId),
          item.operationId,
        );
      } catch (error) {
        return context.isCurrent()
          ? this.failure(context, item, error, gone)
          : 'stop';
      }
      if (!context.isCurrent()) return 'stop';
      if (!result) {
        this.stopReason.set('unclear');
        return 'stop';
      }
      if (result.outcome === 'applied') return this.applied(context, item);
      const pending = this.toPending(item);
      // Changed meanwhile (another tab): the next run reads it again.
      if (!(await this.swap(context, item, pending))) return 'next';
      item = pending;
    }
    for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
      // 2. Fresh read: token, text and checkbox come from the same answer.
      let answer: unknown;
      try {
        answer = await this.api.entries(item.streamId);
      } catch (error) {
        return context.isCurrent()
          ? this.failure(context, item, error, gone)
          : 'stop';
      }
      if (!context.isCurrent()) return 'stop';
      const fresh = readFreshPage(answer);
      if (!fresh) {
        this.stopReason.set('unclear');
        return 'stop';
      }
      const { page } = fresh;
      let command: OnlineCommand;
      if (item.kind === 'create') command = item.command;
      else {
        const check = item;
        const entry = page.entries.find((e) => e.entryId === check.entryId);
        if (!entry || entry.type !== 'item')
          return this.reject(
            context,
            item,
            this.i18n.t('shell.entryNoLongerExists'),
          );
        if (entry.content.text !== check.text)
          return this.reject(
            context,
            item,
            this.i18n.t('shell.entryChangedMeanwhile'),
          );
        // Already in the wanted state: done without a write.
        if (entry.content.checked === check.to)
          return this.applied(context, item);
        command = {
          kind: 'edit',
          entryId: entry.entryId,
          type: 'item',
          // Price and due travel with text and checkmark (#202, #125): the
          // fresh read's extras go back unchanged, never dropped by a tick.
          content: {
            text: entry.content.text,
            checked: check.to,
            ...itemExtrasOf(entry.content),
          },
        };
      }
      // 3. Store the new id before sending, so a crash stays resolvable.
      const operationId = crypto.randomUUID();
      const inflight: OutboxItem = { ...item, phase: 'inflight', operationId };
      // Only an unchanged, still pending item may be sent (discard/edit win).
      if (!(await this.swap(context, item, inflight))) return 'next';
      item = inflight;
      if (!context.isCurrent()) return 'stop';
      // ADR-30 §4 Phase 2: a create needs only the epoch, a check the
      // token of its entry from this same read (classic against old servers).
      const input = buildMutation(
        operationId,
        command,
        page.precondition,
        fresh.scoped,
      );
      let result: OnlineResult | null;
      try {
        result = this.validResult(
          await this.api.mutate(item.streamId, input),
          operationId,
        );
      } catch (error) {
        if (!context.isCurrent()) return 'stop';
        // 409 rejected atomically; 404: an older server without the scoped
        // route (the next read falls back). Nothing was written: rebase.
        if (
          error instanceof ApiFailure &&
          (error.status === 409 || error.status === 404)
        ) {
          const pending = this.toPending(item);
          if (!(await this.swap(context, item, pending))) return 'next';
          item = pending;
          continue;
        }
        if (error instanceof ApiFailure && [400, 413].includes(error.status))
          return this.reject(
            context,
            item,
            this.i18n.t('shell.notAppliedInvalidOrTooLarge'),
            true,
          );
        return this.failure(context, item, error, gone);
      }
      if (!context.isCurrent()) return 'stop';
      if (!result) {
        this.stopReason.set('unclear');
        return 'stop';
      }
      if (result.outcome === 'applied') return this.applied(context, item);
      const pending = this.toPending(item);
      if (!(await this.swap(context, item, pending))) return 'next';
      item = pending;
    }
    // Only contention for the token: pause the whole queue, no conflict.
    this.stopReason.set('contention');
    return 'stop';
  }

  private toPending(item: OutboxItem): OutboxItem {
    const { operationId: _unused, ...rest } = item;
    void _unused;
    return { ...rest, phase: 'pending' };
  }

  private async applied(
    context: OutboxContext,
    item: OutboxItem,
  ): Promise<Step> {
    if (item.seq !== undefined)
      await this.cache.outboxSwap(
        context.accountId,
        item.seq,
        (current) => sameStep(current, item),
        null,
      );
    this.changed();
    await this.refresh();
    if (context.isCurrent())
      this.sentAwaitingRead.update((items) => [...items, item]);
    return 'done';
  }
}
