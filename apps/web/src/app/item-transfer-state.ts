import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { ItemTransferTarget } from '@dream-stream/contracts';
import { ItemTransferApi, UnreadableAnswer } from './item-transfer-api';
import {
  envelopeTooLarge,
  filterTargets,
  transferEnvelope,
} from './item-transfer-model';
import { ApiFailure } from './read-api';
import type { ScopedTokens } from './scoped-writes';
import { SessionState } from './session-state';
import { sortedByStreamActivity } from './stream-order';
import { OfflineCache } from './offline-cache';

/**
 * #273 (ADR-34 §6): state of one „Verschieben“ dialog. Every continuation
 * (targets, prepare, commit, resolve, cache work) is bound to the account,
 * the session generation, the source and the operation it started with; a
 * late answer after logout, account switch or a newer dialog is dropped.
 * Never an automatic retry: an unclear commit stays visible until the user
 * resolves it; a `409` needs a reload and a new deliberate confirmation.
 */
export type TransferPhase =
  | 'idle'
  | 'loading'
  | 'choosing'
  | 'confirming'
  | 'preparing'
  | 'committing'
  | 'unclear'
  | 'done'
  | 'failed';

export interface TransferStart {
  readonly sourceStreamId: string;
  readonly sourceName: string;
  /** Selected items in source order (frozen for this dialog). */
  readonly entryIds: readonly string[];
  readonly withDue: boolean;
}

type TransferContext = TransferStart & {
  readonly accountId: string;
  readonly generation: number;
} & (
    | { readonly kind: 'new'; readonly tokens: ScopedTokens }
    | { readonly kind: 'recovery'; readonly tokens: null }
  );

@Injectable({ providedIn: 'root' })
export class ItemTransferState {
  private readonly session = inject(SessionState);
  private readonly api = inject(ItemTransferApi);
  private readonly cache = inject(OfflineCache);
  readonly phase = signal<TransferPhase>('idle');
  readonly context = signal<TransferContext | null>(null);
  readonly targets = signal<readonly ItemTransferTarget[]>([]);
  readonly query = signal('');
  readonly chosen = signal<ReadonlySet<string>>(new Set());
  readonly message = signal('');
  /** The last failure was a stale state (`409`): reload, then confirm anew. */
  readonly stale = signal(false);
  readonly withImages = signal(false);
  /** Filtered list; chosen targets stay chosen while hidden. */
  readonly shown = computed(() => filterTargets(this.targets(), this.query()));
  /** Chosen targets in list order. */
  readonly chosenTargets = computed(() =>
    this.targets().filter((target) => this.chosen().has(target.streamId)),
  );
  readonly tooLarge = computed(() => {
    const context = this.context();
    const request = context && this.envelope(context, 'size-check');
    return !!request && envelopeTooLarge(request);
  });
  /** Prepare or commit is on its way: nothing may close or start. */
  readonly running = computed(
    () => this.phase() === 'preparing' || this.phase() === 'committing',
  );
  /** An operation whose outcome is not settled blocks another transfer. */
  readonly unsettled = computed(
    () => this.running() || this.phase() === 'unclear',
  );

  /** Synchronous operation lock against double clicks. */
  private locked = false;
  private operation: {
    readonly operationId: string;
    readonly targetStreamIds: readonly string[];
    outcome?: 'applied' | 'cancelled' | undefined;
  } | null = null;
  private discovery = 0;

  constructor() {
    // Logout or account switch: forget everything, late answers included.
    effect(() => {
      const account = this.session.account();
      this.session.offlineUnconfirmed();
      this.cache.changes();
      untracked(() => {
        const context = this.context();
        if (context && account?.accountId !== context.accountId) this.reset();
        void this.restore();
      });
    });
    const resume = () => {
      if (document.visibilityState === 'visible') void this.restore();
    };
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    });
  }

  /** Discover even before the lazy dialog exists. Never resend prepare/commit. */
  async restore(): Promise<void> {
    const account = this.session.account();
    if (!account || this.session.offlineUnconfirmed() || this.running()) return;
    const generation = this.session.sessionGeneration();
    const seq = ++this.discovery;
    try {
      const fence = await this.cache.transferFenceRead(account.accountId);
      if (
        seq !== this.discovery ||
        this.session.account()?.accountId !== account.accountId ||
        this.session.sessionGeneration() !== generation ||
        this.running()
      )
        return;
      if (!fence) {
        // Another current-version tab completed cleanup. Drop obsolete recovery.
        if (this.phase() === 'unclear') this.reset();
        return;
      }
      if (this.operation?.operationId === fence.operationId) return;
      this.reset();
      this.context.set({
        accountId: account.accountId,
        generation,
        sourceStreamId: fence.sourceStreamId,
        sourceName:
          this.session
            .streams()
            .find((s) => s.streamId === fence.sourceStreamId)?.name ??
          fence.sourceStreamId,
        entryIds: [],
        withDue: false,
        tokens: null,
        kind: 'recovery',
      });
      this.operation = {
        operationId: fence.operationId,
        targetStreamIds: fence.targetStreamIds,
        outcome: fence.outcome,
      };
      this.phase.set('unclear');
      this.message.set(
        fence.outcome
          ? 'Serverausgang bestätigt. Lokalen Speicher noch bereinigen: Klären.'
          : 'Ausgang eines früheren Verschiebens unklar. Bitte klären; nichts wird erneut gesendet.',
      );
    } catch {
      if (
        seq !== this.discovery ||
        this.session.account()?.accountId !== account.accountId ||
        this.session.sessionGeneration() !== generation
      )
        return;
      // Normal app use remains possible. run() still requires a durable write.
      if (this.phase() === 'unclear')
        this.message.set(
          'Wiederherstellungsspeicher nicht erreichbar. Später erneut klären.',
        );
    }
  }

  /** Opens for a frozen selection; loads the writable streams. */
  async start(start: TransferStart): Promise<boolean> {
    if (this.unsettled()) return false;
    if (this.imagesBlock(start)) return false;
    const account = this.session.account();
    const tokens = this.session.transferTokens();
    if (!account || !start.entryIds.length) return false;
    this.reset();
    if (!tokens) {
      this.phase.set('failed');
      this.message.set(
        'Verschieben braucht einen frisch geladenen Stream. Bitte neu laden.',
      );
      this.stale.set(true);
      return true;
    }
    const context: TransferContext = {
      ...start,
      accountId: account.accountId,
      generation: this.session.sessionGeneration(),
      tokens,
      kind: 'new',
    };
    this.context.set(context);
    this.phase.set('loading');
    this.message.set('Streams werden geladen …');
    try {
      const [answer, images] = await Promise.all([
        this.api.targets(start.sourceStreamId),
        this.api.imageEntries(start.sourceStreamId).catch(() => null),
      ]);
      if (!this.alive(context)) return true;
      // #283 part 1: same overview order, looked up by the account's streams
      // (targets carry no timestamps of their own).
      const activity = new Map(
        this.session.streams().map(
          (stream) =>
            [
              stream.streamId,
              {
                createdAt: stream.createdAt,
                lastActivityAt: stream.lastActivityAt,
              },
            ] as const,
        ),
      );
      this.targets.set(sortedByStreamActivity(answer.targets, activity));
      this.withImages.set(
        !!images && start.entryIds.some((id) => images.has(id)),
      );
      this.phase.set('choosing');
      this.message.set('');
    } catch (error) {
      if (!this.alive(context)) return true;
      this.fail(context, error, 'Streams konnten nicht geladen werden.');
    }
    return true;
  }

  setQuery(query: string): void {
    this.query.set(query);
  }

  toggle(streamId: string): void {
    if (this.phase() !== 'choosing') return;
    const next = new Set(this.chosen());
    if (next.has(streamId)) next.delete(streamId);
    else next.add(streamId);
    this.chosen.set(next);
  }

  resetChosen(): void {
    if (this.phase() === 'choosing') this.chosen.set(new Set());
  }

  review(): void {
    if (
      this.phase() === 'choosing' &&
      this.chosen().size > 0 &&
      !this.tooLarge()
    )
      this.phase.set('confirming');
  }

  back(): void {
    if (this.phase() === 'confirming') this.phase.set('choosing');
  }

  /** The one deliberate „Verschieben“: prepare, then commit. */
  async run(): Promise<void> {
    const context = this.context();
    if (!context || this.phase() !== 'confirming' || this.locked) return;
    if (this.imagesBlock(context, [...this.chosen()])) return;
    this.locked = true;
    const operationId = crypto.randomUUID();
    const request = this.envelope(context, operationId);
    if (!request || envelopeTooLarge(request)) {
      this.locked = false;
      return;
    }
    this.operation = { operationId, targetStreamIds: [...this.chosen()] };
    this.phase.set('preparing');
    this.message.set('Vorbereiten …');
    const stored = await this.cache.transferFenceCreate({
      accountId: context.accountId,
      operationId,
      sourceStreamId: context.sourceStreamId,
      targetStreamIds: [...this.chosen()],
    });
    if (!this.alive(context, operationId)) return;
    if (!stored) {
      this.locked = false;
      this.operation = null;
      this.phase.set('failed');
      await this.restore();
      if (this.phase() === 'unclear' || !this.alive(context)) return;
      this.phase.set('failed');
      this.message.set(
        'Verschieben braucht sicheren lokalen Speicher. Bitte Speicherzugriff prüfen und erneut versuchen.',
      );
      return;
    }
    let prepared;
    try {
      prepared = await this.api.prepare(context.sourceStreamId, request);
    } catch (error) {
      if (!this.alive(context, operationId)) return;
      this.locked = false;
      await this.sealFailure(
        context,
        error,
        'Vorbereitung unterbrochen. Nichts verschoben.',
      );
      return;
    }
    if (!this.alive(context, operationId)) return;
    if (prepared.outcome !== 'prepared') {
      this.locked = false;
      if (prepared.outcome === 'applied') await this.applied(context);
      else await this.terminal(context, 'cancelled');
      return;
    }
    this.phase.set('committing');
    this.message.set('Verschieben läuft …');
    try {
      const result = await this.api.commit(
        context.sourceStreamId,
        operationId,
        prepared.prepareToken,
      );
      if (!this.alive(context, operationId)) return;
      this.locked = false;
      if (result.outcome === 'applied') await this.applied(context);
      else await this.terminal(context, 'cancelled');
    } catch (error) {
      if (!this.alive(context, operationId)) return;
      this.locked = false;
      if (this.definitive(error)) {
        await this.sealFailure(context, error, 'Nicht verschoben.');
        return;
      }
      this.phase.set('unclear');
      this.message.set(
        'Ausgang unklar: Die Antwort kam nicht an. Nichts wird automatisch wiederholt.',
      );
    }
  }

  /** Settles an unclear commit; never sends the transfer again. */
  async resolve(): Promise<void> {
    const context = this.context();
    const operation = this.operation;
    if (!context || !operation || this.phase() !== 'unclear' || this.locked)
      return;
    this.locked = true;
    this.message.set('Ausgang wird geklärt …');
    try {
      if (operation.outcome) {
        await this.terminal(context, operation.outcome);
        if (this.alive(context, operation.operationId)) this.locked = false;
        return;
      }
      const result = await this.api.resolve(
        context.sourceStreamId,
        operation.operationId,
      );
      if (!this.alive(context, operation.operationId)) return;
      this.locked = false;
      if (result.outcome === 'applied') await this.applied(context);
      else await this.terminal(context, 'cancelled');
    } catch (error) {
      if (!this.alive(context, operation.operationId)) return;
      this.locked = false;
      if (error instanceof ApiFailure && error.status === 401) {
        this.session.rejectSession(context.generation);
        return;
      }
      this.message.set(
        error instanceof ApiFailure && error.status === 403
          ? 'Ausgang unklar: Kein Zugriff mehr auf den Quell-Stream.'
          : 'Ausgang weiter unklar. Später erneut klären.',
      );
    }
  }

  /** After a stale refusal: fresh source data; the user starts anew. */
  async reload(): Promise<void> {
    if (this.unsettled()) return;
    this.reset();
    await this.session.reloadEntries();
  }

  /** Close without effect; impossible while running or unclear. */
  dismiss(): boolean {
    if (this.unsettled()) return false;
    this.reset();
    return true;
  }

  private imagesBlock(
    start: TransferStart,
    targets: readonly string[] = [],
  ): boolean {
    if (
      !this.session.imageOperations.blocksTransfer(
        start.sourceStreamId,
        start.entryIds,
        targets,
      )
    )
      return false;
    this.message.set(
      'Offene Bildauswahl oder Bildvorgänge in Quelle oder Ziel zuerst abschließen oder klären.',
    );
    return true;
  }

  private reset(): void {
    this.context.set(null);
    this.operation = null;
    this.locked = false;
    this.phase.set('idle');
    this.targets.set([]);
    this.query.set('');
    this.chosen.set(new Set());
    this.message.set('');
    this.stale.set(false);
    this.withImages.set(false);
  }

  /**
   * Whether an answer still belongs to the shown dialog. A session change
   * (logout, re-login, account switch) also ends the dialog itself, so an
   * outdated operation never keeps the lock.
   */
  private alive(context: TransferContext, operationId?: string): boolean {
    if (this.context() !== context) return false;
    if (
      this.session.sessionGeneration() !== context.generation ||
      this.session.account()?.accountId !== context.accountId
    ) {
      this.reset();
      return false;
    }
    return (
      operationId === undefined || this.operation?.operationId === operationId
    );
  }

  private envelope(context: TransferContext, operationId: string) {
    if (!context.tokens || context.kind !== 'new') return null;
    return transferEnvelope({
      operationId,
      sourceStreamId: context.sourceStreamId,
      entryIds: context.entryIds,
      orderPrecondition: context.tokens.orderPrecondition,
      entryPreconditions: context.tokens.entryPreconditions,
      targets: this.chosenTargets(),
    });
  }

  /** A definitive HTTP answer (nothing changed), not a lost one. */
  private definitive(error: unknown): boolean {
    return (
      error instanceof ApiFailure &&
      [400, 401, 403, 409, 413].includes(error.status)
    );
  }

  private fail(
    context: TransferContext,
    error: unknown,
    fallback: string,
  ): void {
    this.phase.set('failed');
    if (error instanceof ApiFailure) {
      if (error.status === 401) {
        this.message.set('Sitzung abgelaufen. Nichts verschoben.');
        this.session.rejectSession(context.generation);
        return;
      }
      if (error.status === 409) {
        void error.code().then((code) => {
          if (!this.alive(context) || code !== 'QUOTA_EXCEEDED') return;
          this.stale.set(false);
          this.message.set(
            'Dein Bildkontingent reicht für die Bildkopien nicht. Nichts verschoben.',
          );
        });
        this.stale.set(true);
        this.message.set(
          'Inzwischen geändert. Nichts verschoben. Bitte neu laden und erneut bestätigen.',
        );
        return;
      }
      if (error.status === 403) {
        this.message.set(
          'Kein Schreibzugriff mehr auf Quelle oder Ziel. Nichts verschoben.',
        );
        return;
      }
      if (error.status === 413) {
        this.message.set(
          'Zu viele Einträge oder Ziele für ein Verschieben. Nichts verschoben.',
        );
        return;
      }
      if (error.status === 503) {
        this.message.set('Bildspeicher nicht erreichbar. Nichts verschoben.');
        return;
      }
    }
    if (error instanceof UnreadableAnswer)
      this.message.set(`${fallback} (Antwort unlesbar)`);
    else this.message.set(fallback);
  }

  private async sealFailure(
    context: TransferContext,
    error: unknown,
    fallback: string,
  ): Promise<void> {
    this.phase.set('unclear');
    this.locked = true;
    const operation = this.operation;
    if (!operation) return;
    try {
      const result = await this.api.resolve(
        context.sourceStreamId,
        operation.operationId,
      );
      if (!this.alive(context, operation.operationId)) return;
      await this.terminal(context, result.outcome);
      if (
        this.alive(context, operation.operationId) &&
        this.phase() === 'failed'
      )
        this.fail(context, error, fallback);
    } catch {
      if (!this.alive(context, operation.operationId)) return;
      this.message.set(
        'Ausgang weiter unklar: Abbruch nicht bestätigt. Später erneut klären.',
      );
      if (error instanceof ApiFailure && error.status === 401)
        this.session.rejectSession(context.generation);
    } finally {
      if (this.alive(context, operation.operationId)) this.locked = false;
    }
  }

  private async terminal(
    context: TransferContext,
    outcome: 'applied' | 'cancelled',
  ): Promise<void> {
    const operation = this.operation;
    if (!operation) return;
    operation.outcome = outcome;
    this.phase.set('committing');
    await this.session.invalidateTransferStreams(
      [context.sourceStreamId, ...operation.targetStreamIds],
      false,
    );
    await this.cache.transferFenceMark(
      context.accountId,
      operation.operationId,
      outcome,
    );
    const cleaned = await this.cache.transferFenceSettle(
      context.accountId,
      operation.operationId,
      outcome,
    );
    if (!this.alive(context, operation.operationId)) return;
    if (!cleaned) {
      this.phase.set('unclear');
      this.message.set(
        'Serverausgang bestätigt. Lokaler Speicher konnte nicht bereinigt werden. Bitte erneut klären.',
      );
      return;
    }
    if (outcome === 'cancelled') {
      this.cancelled();
      return;
    }
    await this.session.reloadEntries().catch(() => undefined);
    if (!this.alive(context, operation.operationId)) return;
    await this.session.pollStreams().catch(() => undefined);
    if (!this.alive(context, operation.operationId)) return;
    this.phase.set('done');
    this.message.set('Verschoben – vom Server bestätigt.');
  }

  private cancelled(): void {
    this.phase.set('failed');
    this.message.set('Abgebrochen. Nichts verschoben.');
  }

  /**
   * Confirmed by the server. Stale account-bound source and target copies go
   * first, then the open affected stream is read fresh. A failed reload never
   * turns the confirmed commit into a failure. Keep completion non-dismissible
   * until invalidation/reload finish, so closing cannot interrupt that work.
   */
  private async applied(context: TransferContext): Promise<void> {
    await this.terminal(context, 'applied');
  }
}
