import { safeStorage } from './safe-storage';
import { ConfirmDialog } from './confirm-dialog';
import { ImageOperations } from './image-operations';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';
import {
  DestroyRef,
  Injectable,
  computed,
  effect,
  untracked,
  inject,
  signal,
} from '@angular/core';
import type {
  AuthResponse,
  Entry,
  RegisterRequest,
  OnlineCommand,
  OnlineResult,
  ImageMutationRequest,
  ImageCommand,
} from '@dream-stream/contracts';
import {
  DEFAULT_PRICE_CURRENCY,
  detectPrice,
  trimEmptyListItems,
  duesEqual,
  extractDue,
  formatDueDateInput,
  formatDueDateLong,
  formatPriceInputAmount,
  isAuthResponse,
  isOnlineResult,
  itemExtrasOf,
  parseDueDateInput,
  parseDueTimeInput,
  parseMoneyInput,
  pricesEqual,
  remindsEqual,
  utcToZonedLocal,
  zonedLocalToUtc,
  type Due,
  type DueInputError,
  type ItemExtras,
  type MoneyParseError,
  type Price,
  type PriceCurrency,
  type Remind,
} from '@dream-stream/contracts';
import {
  EMPTY_REMINDER_FIELD,
  parseReminderField,
  reminderFieldOf,
  reminderFieldWithUnit,
  remindFromField,
  type ReminderChoice,
  type ReminderField,
} from './reminder-field';
import {
  clockAt,
  deviceTimeZone,
  dueLocal,
  dueResolvedText,
} from './due-display';
import { DUE_NOW } from './due-clock';
import { ApiFailure, NetworkFailure, ReadApi, type Stream } from './read-api';
import { OfflineCache, type CacheTicket } from './offline-cache';
import {
  NO_FOREIGN_CREATORS,
  readCachedForeignCreators,
  readCachedOwnName,
  type ForeignCreators,
} from './entry-creators';
import { LinkPreviews } from './link-previews';
import { Outbox } from './outbox';
import {
  buildMutation,
  readFreshPage,
  type FreshPage,
  type MutationRequest,
  type ScopedTokens,
} from './scoped-writes';

/** The same suggested caption used by the existing image picker. */
export function imageCaption(date = new Date()): string {
  return `Bild vom ${new Intl.DateTimeFormat('de-DE').format(date)}`;
}

/** Transport-level failure: no reachable server answer (offline, VPN off, timeout, 5xx). */
export function isUnreachable(error: unknown): boolean {
  if (error instanceof ApiFailure) return error.status >= 500;
  return (
    error instanceof NetworkFailure ||
    (error instanceof DOMException &&
      (error.name === 'AbortError' || error.name === 'TimeoutError'))
  );
}

type DraftCommand = Extract<OnlineCommand, { kind: 'create' | 'edit' }>;
type CreateDraft = Extract<DraftCommand, { kind: 'create' }>;

/** Clear English/German messages for the price field of the inline editor (#202). */
function priceErrors(i18n: I18n): Record<MoneyParseError | 'currency', string> {
  return {
    empty: i18n.t('shell.priceEmptyError'),
    format: i18n.t('shell.priceFormatError'),
    decimals: i18n.t('shell.priceDecimalsError'),
    negative: i18n.t('shell.priceNegativeError'),
    range: i18n.t('shell.priceRangeError'),
    currency: i18n.t('shell.priceCurrencyError'),
  };
}

/**
 * What the price field of the inline editor currently holds. The draft only
 * ever carries a valid `Price`; anything unparseable stays here with its
 * message, and saving is refused until it is fixed or emptied (nothing is
 * dropped silently).
 */
export interface PriceField {
  readonly text: string;
  readonly currency: PriceCurrency;
  readonly error: string | null;
}
const EMPTY_PRICE_FIELD: PriceField = {
  text: '',
  currency: DEFAULT_PRICE_CURRENCY,
  error: null,
};

/** Clear English/German messages for the due fields of the inline editor (#125). */
function dueDateErrors(i18n: I18n): Record<DueInputError, string> {
  return {
    format: i18n.t('shell.dueDateFormatError'),
    invalid: i18n.t('shell.dueDateInvalidError'),
    range: i18n.t('shell.dueDateRangeError'),
  };
}
function dueTimeErrors(i18n: I18n): Record<DueInputError, string> {
  return {
    format: i18n.t('shell.dueTimeFormatError'),
    invalid: i18n.t('shell.dueTimeInvalidError'),
    range: i18n.t('shell.dueTimeRangeError'),
  };
}
function dueTimeWithoutDate(i18n: I18n): string {
  return i18n.t('shell.dueTimeWithoutDateError');
}

/**
 * What the due fields of the inline editor hold (#125, ADR-32 §6). Like the
 * price, the draft only ever carries a valid `due`; anything else stays here
 * with its message and saving is refused. `resolved` is the full value the
 * input stands for (with weekday, year and the resolved local time), shown
 * before saving because a year-less day becomes its next occurrence.
 */
export interface DueField {
  readonly dateText: string;
  readonly timeText: string;
  readonly error: string | null;
  /** The field the error belongs to (its `aria-invalid`). */
  readonly errorField: 'date' | 'time' | null;
  readonly resolved: string | null;
}
const EMPTY_DUE_FIELD: DueField = {
  dateText: '',
  timeText: '',
  error: null,
  errorField: null,
  resolved: null,
};

/** Confirmation after a server-applied write; announced, not shown (Nils, 10.11.2026). */
export const SAVED_MESSAGE = 'Gespeichert – vom Server bestätigt.';

/** At most this many streams are prefetched for offline reading (ADR-24). */
const PREFETCH_LIMIT = 20;
/** #184/AC 11: a view that animates its own reorders (FLIP). */
export interface LocalOrderListener {
  /** Right before the move is sent; the old order is still on screen. */
  readonly before: () => void;
  /** The outcome, before any reload with the server order is rendered. */
  readonly settled: (applied: boolean) => void;
  /**
   * After an applied move: whether the reload with the new order arrived;
   * false (failed, cached copy, superseded) means no render brings it.
   */
  readonly reloaded: (ok: boolean) => void;
}

@Injectable({ providedIn: 'root' })
export class SessionState {
  private readonly lockKey = 'dream-stream-session-uncertain';
  /** The lock is set but storage refused it: only this tab knows. */
  private memoryOnlyLock = false;
  private persistLock(value: boolean): void {
    // Without usable storage the lock still holds in memory for this tab;
    // it just does not survive a reload (never a silent unlock) (#197).
    // A lock that could not be stored must survive a foreign marker change.
    this.memoryOnlyLock = value
      ? !safeStorage.setItem(this.lockKey, '1')
      : false;
    if (!value) safeStorage.removeItem(this.lockKey);
    this.locked.set(value);
  }
  private readonly api = inject(ReadApi);
  private readonly i18n = inject(I18n);
  readonly imageOperations = inject(ImageOperations);
  private readonly confirmDialog = inject(ConfirmDialog);
  private readonly cache = inject(OfflineCache);
  readonly outbox = inject(Outbox);
  private readonly linkPreviews = inject(LinkPreviews);
  private displayedTicket: CacheTicket | null | false = null;
  private async revalidateTransferView(): Promise<void> {
    const ticket = this.displayedTicket;
    if (ticket === null) return;
    if (
      !(await this.cache.ticketValid(ticket, true)) &&
      ticket === this.displayedTicket
    ) {
      this.displayedTicket = null;
      await this.invalidateTransferStreams([this.selected()], false);
      this.message.set(this.i18n.t('shell.streamStateChangedReload'));
    }
  }
  private epoch = safeStorage.getItem('dream-stream-session-change');
  constructor() {
    if (safeStorage.getItem(this.lockKey) !== null)
      this.message.set(this.i18n.t('shell.sessionUnconfirmedLocked'));
    this.imageOperations.bind({
      capture: (stream) => {
        const account = this.account();
        return account &&
          stream === this.selected() &&
          this.ready() &&
          this.scopedTokens &&
          !this.offlineSince() &&
          !this.offlineUnconfirmed()
          ? {
              accountId: account.accountId,
              generation: this.generation,
              stream,
              tokens: structuredClone(this.scopedTokens),
            }
          : null;
      },
      current: (scope) =>
        this.current(scope.generation) &&
        this.account()?.accountId === scope.accountId &&
        !this.locked() &&
        !this.offlineUnconfirmed() &&
        this.streams().some((s) => s.streamId === scope.stream),
      changed: (scope) => {
        this.writeSeq++;
        if (this.selected() === scope.stream) void this.refreshInBackground();
      },
      expired: (generation) => {
        this.rejectSession(generation);
      },
      entryIds: (stream) =>
        stream === this.selected() && this.ready()
          ? this.entries().map((entry) => entry.entryId)
          : null,
    });
    effect(() => {
      this.cache.changes();
      untracked(() => {
        this.storedList = null;
        void this.revalidateTransferView();
      });
    });
    const onFocus = () => {
      void this.revalidateTransferView();
    };
    window.addEventListener('focus', onFocus);
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === 'dream-stream-session-change' &&
        event.newValue !== this.epoch
      )
        this.invalidateOtherTab();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible')
        void this.revalidateTransferView();
      if (
        document.visibilityState === 'visible' &&
        safeStorage.getItem('dream-stream-session-change') !== this.epoch
      )
        this.invalidateOtherTab();
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (
        this.draft() ||
        this.actionDraft() ||
        this.uncertain() ||
        this.saving()
      )
        event.preventDefault();
    };
    const onNetwork = () => {
      this.online.set(navigator.onLine);
      if (navigator.onLine && this.offlineSince()) void this.reconnect();
      else if (navigator.onLine) void this.flushOutbox();
    };
    window.addEventListener('online', onNetwork);
    window.addEventListener('offline', onNetwork);
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('focus', onFocus);
      this.stopAuthWarning();
      window.removeEventListener('online', onNetwork);
      window.removeEventListener('offline', onNetwork);
      window.removeEventListener('beforeunload', beforeUnload);
      this.resetUndo();
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }
  private invalidateOtherTab(): void {
    this.epoch = safeStorage.getItem('dream-stream-session-change');
    this.clear();
    // Logout or another login elsewhere: a kept entry must not come back.
    this.stashedDraft = null;
    this.busy.set(false);
    this.locked.set(
      this.memoryOnlyLock || safeStorage.getItem(this.lockKey) !== null,
    );
    this.message.set(this.i18n.t('shell.sessionChangedOtherTab'));
  }
  private announce(): void {
    const epoch = crypto.randomUUID();
    // Without storage no other tab can be told, and this tab must not read
    // its own unwritable marker as a foreign change: follow what is stored.
    this.epoch = safeStorage.setItem('dream-stream-session-change', epoch)
      ? epoch
      : safeStorage.getItem('dream-stream-session-change');
  }
  private async cookieRequest<T>(
    generation: number,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (!navigator.locks) throw new Error('Cross-tab session lock unavailable');
    return navigator.locks.request('dream-stream-auth-cookie', () => {
      if (!this.current(generation))
        throw new Error('Obsolete session operation');
      return operation();
    });
  }
  private current(generation: number): boolean {
    if (safeStorage.getItem('dream-stream-session-change') !== this.epoch)
      this.invalidateOtherTab();
    return generation === this.generation;
  }
  private generation = 0;
  private authWarningTimer: ReturnType<typeof setTimeout> | undefined;
  private stopAuthWarning(): void {
    clearTimeout(this.authWarningTimer);
    this.authWarningTimer = undefined;
  }
  private startAuthWarning(generation: number, text: string): () => void {
    // Follows a language switch like `message`, so the two stay comparable.
    const warning = noticeSignal(this.i18n, text);
    const timer = setTimeout(() => {
      if (this.current(generation) && this.authWarningTimer === timer)
        this.message.set(warning());
    }, 10000);
    this.authWarningTimer = timer;
    return () => {
      if (this.authWarningTimer !== timer) return;
      this.stopAuthWarning();
      if (this.message() === warning()) this.message.set('');
    };
  }
  private selection = 0;
  readonly account = signal<AuthResponse | null>(null);
  /**
   * #325 Nachtrag: the account whose cache (`OfflineCache`) is actually
   * claimed, i.e. whose offline writes `owned()` will accept. `null`
   * whenever `account` is `null`, and also briefly `null` while `account`
   * already holds a freshly logged-in/restored account but `claimCache`
   * has not resolved yet — `BackgroundSync` must not write to the cache
   * during that gap (the write would be silently dropped by `owned()` and
   * lost until the next 60-s poll).
   */
  readonly cacheAccountId = signal<string | null>(null);
  readonly streams = signal<Stream[]>([]);
  readonly entries = signal<Entry[]>([]);
  /**
   * #232: entries of the open stream that another account added, with that
   * account's username; always set together with `entries`. Missing means
   * own (also optimistic and queued creates).
   */
  readonly foreignCreators = signal<ForeignCreators>(NO_FOREIGN_CREATORS);
  /**
   * #237: own username for own bubbles in shared streams; set together with
   * `foreignCreators`. Null when the read carried no creators (older server
   * or cache copy): then nobody is named.
   */
  readonly ownCreatorName = signal<string | null>(null);
  readonly selected = signal('');
  /**
   * #420: counts own writes the server confirmed. Except for a create, the
   * stream list only shows them with the next poll.
   */
  readonly ownWrites = signal(0);
  /**
   * Set while the visible entries come from the offline read cache: ISO time
   * of that copy. Writes stay impossible (no precondition) until a fresh read.
   */
  readonly offlineSince = signal<string | null>(null);
  /** The shown account comes from the cache; the session is not yet confirmed. */
  readonly offlineUnconfirmed = signal(false);
  /** The stream list on screen is the cached copy, not a fresh read. */
  private streamsFromCache = false;
  readonly busy = signal(false);
  readonly restoring = signal(false);
  /** Reconnecting after an offline start: the open view is kept. */
  readonly reconnecting = signal(false);
  readonly message = noticeSignal(this.i18n);
  readonly locked = signal(safeStorage.getItem(this.lockKey) !== null);

  readonly draft = signal<DraftCommand | null>(null);
  readonly actionDraft = signal<Extract<
    OnlineCommand,
    { kind: 'reorder' | 'deleteMany' }
  > | null>(null);
  readonly actionPreview = signal<Entry[]>([]);
  private canBeginAction(): boolean {
    return (
      !!this.account() &&
      this.ready() &&
      !this.draft() &&
      !this.actionDraft() &&
      !this.imagesOpen() &&
      !this.saving() &&
      !this.uncertain() &&
      !this.needsReview()
    );
  }
  private readonly orderListeners = new Set<LocalOrderListener>();
  /** A local reorder whose outcome the listeners have not heard yet. */
  private localOrderPending = false;
  /**
   * #184/AC 11: `before` runs synchronously right before a local reorder
   * is sent, while the old order is still on screen (the "First" of a FLIP
   * animation); `settled` once its outcome is known, before the reload is
   * rendered; `reloaded` after that reload for an applied move. Reloads,
   * polling and a delete Undo never call them.
   */
  onLocalOrderChange(listener: LocalOrderListener): () => void {
    this.orderListeners.add(listener);
    return () => this.orderListeners.delete(listener);
  }
  private localOrderChange(): void {
    this.localOrderPending = true;
    for (const listener of this.orderListeners) listener.before();
  }
  /**
   * Applied, or not: rejected, unclear, offline or no longer current.
   * True if a local reorder was waiting for this outcome.
   */
  private settleLocalOrder(applied: boolean): boolean {
    if (!this.localOrderPending) return false;
    this.localOrderPending = false;
    for (const listener of this.orderListeners) listener.settled(applied);
    return true;
  }
  async reorder(order: string[]): Promise<void> {
    if (!this.canBeginAction()) return;
    const live = new Set(this.entries().map((e) => e.entryId));
    if (
      order.length !== live.size ||
      new Set(order).size !== live.size ||
      order.some((id) => !live.has(id))
    )
      return;
    this.localOrderChange();
    this.actionDraft.set({ kind: 'reorder', order: [...order] });
    const byId = new Map(this.entries().map((e) => [e.entryId, e]));
    this.actionPreview.set(order.map((id) => byId.get(id)!));
    try {
      await this.saveAction();
    } finally {
      // Not sent, unclear or interrupted: the move did not happen (yet).
      this.settleLocalOrder(false);
    }
  }
  async deleteEntries(entryIds: string[]): Promise<void> {
    if (
      this.imageOperations.conflicts(this.selected(), {
        kind: 'deleteMany',
        entryIds,
      })
    ) {
      this.writeMessage.set(this.i18n.t('shell.imagesStillSavingWait'));
      return;
    }
    if (!this.canBeginAction() || !entryIds.length) return;
    this.actionDraft.set({ kind: 'deleteMany', entryIds: [...entryIds] });
    this.actionPreview.set(
      this.entries().filter((e) => entryIds.includes(e.entryId)),
    );
    await this.saveAction();
  }
  async saveAction(): Promise<void> {
    const command = this.actionDraft();
    if (command) await this.write(command);
  }
  discardAction(): void {
    if (this.saving() || this.uncertain()) return;
    this.actionDraft.set(null);
    this.actionPreview.set([]);
    this.needsReview.set(false);
  }
  readonly saving = signal(false);
  readonly uncertain = signal<MutationRequest | ImageMutationRequest | null>(
    null,
  );
  /** Selected images stay in the tab, never in the text outbox. */
  readonly composerImageIds = signal<readonly string[]>([]);
  readonly composerImagesPending = signal(false);
  /** The picker's next explicit step for unconfirmed composer images. */
  readonly composerImagesNext = signal<'send' | 'check' | 'resend'>('send');
  readonly imagesOpen = signal(false);
  readonly needsReview = signal(false);
  readonly writeMessage = noticeSignal(this.i18n);
  private precondition: string | null = null;
  /**
   * ADR-30 §4 Phase 2: tokens of the same read as `precondition`; null
   * against an older server (classic routes only).
   */
  private scopedTokens: ScopedTokens | null = null;
  /** The shown Undo belongs to a delete sent over the classic route. */
  private undoClassic = false;
  private createChecked = false;
  /** Extras of an item create draft kept across a switch to heading. */
  private createExtras: ItemExtras = {};
  private generatedImageCaption: string | null = null;
  beginImageCaption(): void {
    if (this.draft()) return;
    this.beginCreate('item', true);
    this.setDraftText(imageCaption(), 'image-caption');
  }
  beginCreate(type: 'item' | 'heading', fromImagePicker = false): void {
    if (
      (this.imagesOpen() && !fromImagePicker) ||
      this.draft() ||
      this.actionDraft() ||
      this.saving() ||
      this.uncertain()
    )
      return;
    this.createChecked = false;
    this.createExtras = {};
    this.generatedImageCaption = null;
    this.resetPriceField();
    this.resetDueField();
    this.resetRemindField();
    this.draft.set(
      type === 'item'
        ? { kind: 'create', type, content: { text: '', checked: false } }
        : { kind: 'create', type, content: { text: '' } },
    );
  }
  switchCreateType(): void {
    const draft = this.draft();
    if (
      draft?.kind !== 'create' ||
      this.saving() ||
      this.uncertain() ||
      this.needsReview()
    )
      return;
    if (draft.type === 'item') {
      this.createChecked = draft.content.checked;
      this.createExtras = itemExtrasOf(draft.content);
    }
    this.draft.set(
      draft.type === 'item'
        ? {
            kind: 'create',
            type: 'heading',
            content: { text: draft.content.text },
          }
        : {
            kind: 'create',
            type: 'item',
            content: {
              text: draft.content.text,
              checked: this.createChecked,
              ...this.createExtras,
            },
          },
    );
  }
  setDraftText(text: string, source?: 'image-caption'): void {
    const draft = this.draft();
    if (!draft || this.saving() || this.uncertain()) return;
    this.generatedImageCaption = source === 'image-caption' ? text : null;
    this.draft.set(
      draft.type === 'item'
        ? { ...draft, content: { ...draft.content, text } }
        : { ...draft, content: { text } },
    );
  }
  /** #202: state of the editor's price field (create drafts have none). */
  readonly priceField = signal<PriceField>(EMPTY_PRICE_FIELD);
  setPriceText(text: string): void {
    this.applyPriceField(text, this.priceField().currency);
  }
  setPriceCurrency(currency: PriceCurrency): void {
    const field = this.priceField();
    const parsed = parseMoneyInput(field.text);
    // A currency typed with the amount would contradict the new choice:
    // keep the amount, drop the typed symbol.
    const text =
      parsed.ok && parsed.currency
        ? formatPriceInputAmount({ amountMinor: parsed.amountMinor, currency })
        : field.text;
    this.applyPriceField(text, currency);
  }
  private applyPriceField(text: string, selected: PriceCurrency): void {
    const draft = this.draft();
    if (
      draft?.kind !== 'edit' ||
      draft.type !== 'item' ||
      this.saving() ||
      this.uncertain()
    )
      return;
    const set = (
      currency: PriceCurrency,
      error: string | null,
      price: Price | null | undefined,
    ) => {
      this.priceField.set({ text, currency, error });
      if (price !== undefined) this.setDraftPrice(price);
    };
    if (text.trim() === '') return set(selected, null, null);
    const parsed = parseMoneyInput(text);
    if (!parsed.ok)
      return set(selected, priceErrors(this.i18n)[parsed.error], undefined);
    // A currency typed with the amount (`12,99 $`) is taken over visibly.
    const currency = parsed.currency ?? selected;
    set(currency, null, { amountMinor: parsed.amountMinor, currency });
  }
  private setDraftPrice(price: Price | null): void {
    const draft = this.draft();
    if (draft?.type !== 'item') return;
    const { text, checked } = draft.content;
    // #125: every other extra (the due date) stays as it is.
    const extras = itemExtrasOf({
      ...draft.content,
      price: price ?? undefined,
    });
    this.draft.set({ ...draft, content: { text, checked, ...extras } });
  }
  /** #125: state of the editor's due fields (create drafts have none). */
  readonly dueField = signal<DueField>(EMPTY_DUE_FIELD);
  private readonly dueNow = inject(DUE_NOW);
  setDueDateText(text: string): void {
    this.applyDueField(text, this.dueField().timeText);
  }
  setDueTimeText(text: string): void {
    this.applyDueField(this.dueField().dateText, text);
  }
  /** „Datum entfernen“ and „Löschen“ in the date picker: both fields empty. */
  clearDue(): void {
    this.applyDueField('', '');
  }
  private applyDueField(dateText: string, timeText: string): void {
    const draft = this.draft();
    if (
      draft?.kind !== 'edit' ||
      draft.type !== 'item' ||
      this.saving() ||
      this.uncertain()
    )
      return;
    const set = (
      error: { readonly field: 'date' | 'time'; readonly text: string } | null,
      resolved: string | null,
      due: Due | null | undefined,
    ) => {
      this.dueField.set({
        dateText,
        timeText,
        error: error?.text ?? null,
        errorField: error?.field ?? null,
        resolved,
      });
      if (due !== undefined) this.setDraftDue(due);
    };
    const dateEmpty = dateText.trim() === '';
    const timeEmpty = timeText.trim() === '';
    if (dateEmpty)
      return timeEmpty
        ? set(null, null, null)
        : set(
            { field: 'date', text: dueTimeWithoutDate(this.i18n) },
            null,
            undefined,
          );
    const date = parseDueDateInput(
      dateText,
      clockAt(this.dueNow()).today,
      this.i18n.language(),
    );
    if (!date.ok)
      return set(
        {
          field: 'date',
          text: dueDateErrors(this.i18n)[
            date.error === 'empty' ? 'format' : date.error
          ],
        },
        null,
        undefined,
      );
    if (timeEmpty)
      return set(null, formatDueDateLong(date.date, this.i18n.language()), {
        date: date.date,
      });
    const time = parseDueTimeInput(timeText, this.i18n.language());
    if (!time.ok)
      return set(
        {
          field: 'time',
          text: dueTimeErrors(this.i18n)[
            time.error === 'empty' ? 'format' : time.error
          ],
        },
        null,
        undefined,
      );
    // ADR-32 §6: the prefilled day and time unchanged (also retyped as
    // themselves) keep the stored due as it is – same instant, same zone.
    const kept = this.dueBaseline;
    if (kept && kept.date === date.date && kept.time === time.time)
      return set(
        null,
        dueResolvedText(kept.due, deviceTimeZone(), this.i18n.language()),
        kept.due,
      );
    // A typed time means the wall time of this device's zone (E1 = B).
    const zone = deviceTimeZone();
    const at = zonedLocalToUtc(date.date, time.time, zone);
    const local = at ? utcToZonedLocal(at, zone) : null;
    if (!at || !local)
      return set(
        { field: 'date', text: dueDateErrors(this.i18n).range },
        null,
        undefined,
      );
    const shift =
      local.time !== time.time ? this.i18n.t('editor.dueTimeShift') : '';
    set(
      null,
      `${formatDueDateLong(local.date, this.i18n.language())}${
        this.i18n.language() === 'en'
          ? `, ${local.time}`
          : `, ${local.time} Uhr`
      }${shift}`,
      { at, zone },
    );
  }
  private setDraftDue(due: Due | null): void {
    const draft = this.draft();
    if (draft?.type !== 'item') return;
    const { text, checked } = draft.content;
    // #262: without a due the shared reminder goes with it, visibly.
    if (!due && this.remindField().unit !== 'none') {
      this.remindField.set(EMPTY_REMINDER_FIELD);
      this.remindNotice.set(this.i18n.t('shell.sharedReminderRemoved'));
    }
    const extras = itemExtrasOf({
      ...draft.content,
      due: due ?? undefined,
      remind: due ? this.fieldRemind() : undefined,
    });
    this.draft.set({ ...draft, content: { text, checked, ...extras } });
  }
  /**
   * #262 (ADR-33 §7): the editor's shared reminder row („Für alle“ /
   * existing shared reminder in a private stream). Only a valid span
   * reaches the draft; an unchanged span keeps the stored zone.
   */
  readonly remindField = signal<ReminderField>(EMPTY_REMINDER_FIELD);
  /** Polite notice when removing the due removed the shared reminder. */
  readonly remindNotice = noticeSignal(this.i18n);
  private remindBaseline: Remind | undefined;
  setRemindValueText(valueText: string): void {
    this.applyRemindField({ ...this.remindField(), valueText });
  }
  setRemindUnit(unit: ReminderChoice): void {
    this.applyRemindField(reminderFieldWithUnit(this.remindField(), unit));
  }
  private applyRemindField(next: Omit<ReminderField, 'error'>): void {
    const draft = this.draft();
    if (
      draft?.kind !== 'edit' ||
      draft.type !== 'item' ||
      !draft.content.due ||
      this.saving() ||
      this.uncertain()
    )
      return;
    const parsed = parseReminderField(next);
    this.remindField.set({ ...next, error: parsed.ok ? null : parsed.error });
    this.remindNotice.set('');
    if (!parsed.ok) return;
    const { text, checked } = draft.content;
    const extras = itemExtrasOf({
      ...draft.content,
      remind: remindFromField(
        parsed.before,
        this.remindBaseline,
        deviceTimeZone(),
      ),
    });
    this.draft.set({ ...draft, content: { text, checked, ...extras } });
  }
  /** The shared reminder the row currently stands for (valid rows only). */
  private fieldRemind(): Remind | undefined {
    const parsed = parseReminderField(this.remindField());
    return parsed.ok
      ? remindFromField(parsed.before, this.remindBaseline, deviceTimeZone())
      : undefined;
  }
  private resetRemindField(entry?: Entry): void {
    const remind = entry?.type === 'item' ? entry.content.remind : undefined;
    this.remindBaseline = remind;
    this.remindField.set(reminderFieldOf(remind?.before));
    this.remindNotice.set('');
  }
  /**
   * The edit draft's content differs from the entry it started from (text,
   * checkbox, price, due, shared reminder).
   */
  draftContentChanged(): boolean {
    const draft = this.draft();
    if (draft?.kind !== 'edit') return true;
    const entry = this.entries().find((e) => e.entryId === draft.entryId);
    if (!entry || entry.type !== draft.type) return true;
    if (entry.content.text !== draft.content.text) return true;
    if (entry.type !== 'item' || draft.type !== 'item') return false;
    return (
      entry.content.checked !== draft.content.checked ||
      !pricesEqual(entry.content.price, draft.content.price) ||
      !duesEqual(entry.content.due, draft.content.due) ||
      !remindsEqual(entry.content.remind, draft.content.remind)
    );
  }
  /** A write could be sent right now (same gates as `write`). */
  canSendNow(): boolean {
    if (
      !this.account() ||
      !this.precondition ||
      this.saving() ||
      this.uncertain() ||
      this.needsReview()
    )
      return false;
    if (!navigator.onLine) {
      this.writeMessage.set(this.i18n.t('shell.offlineNotSentDraftKept'));
      return false;
    }
    return true;
  }
  /**
   * The stored due of the edited entry with the day and time its fields were
   * prefilled with; as long as the fields parse to exactly these, the stored
   * due is sent unchanged (ADR-32 §6).
   */
  private dueBaseline: {
    readonly date: string;
    readonly time: string | null;
    readonly due: Due;
  } | null = null;
  /** Prefill with year (and the local time on this device), ADR-32 §6. */
  private resetDueField(entry?: Entry): void {
    const due = entry?.type === 'item' ? entry.content.due : undefined;
    this.dueBaseline = null;
    if (!due) {
      this.dueField.set(EMPTY_DUE_FIELD);
      return;
    }
    const zone = deviceTimeZone();
    const { date, time } = dueLocal(due, zone);
    this.dueBaseline = { date, time, due };
    this.dueField.set({
      dateText: formatDueDateInput(date, this.i18n.language()),
      timeText: time ?? '',
      error: null,
      errorField: null,
      resolved: dueResolvedText(due, zone, this.i18n.language()),
    });
  }
  private resetPriceField(entry?: Entry): void {
    const price = entry?.type === 'item' ? entry.content.price : undefined;
    this.priceField.set(
      price
        ? {
            text: formatPriceInputAmount(price),
            currency: price.currency,
            error: null,
          }
        : EMPTY_PRICE_FIELD,
    );
  }
  readonly undo = signal<OnlineResult['undo']>(null);
  readonly undoSeconds = signal(0);
  readonly ready = signal(false);
  readonly online = signal(navigator.onLine);
  private undoTimer: ReturnType<typeof setInterval> | undefined;
  private resetUndo(): void {
    clearInterval(this.undoTimer);
    this.undo.set(null);
    this.undoSeconds.set(0);
  }
  private showUndo(undo: OnlineResult['undo']): void {
    this.resetUndo();
    if (!undo) return;
    const tick = () => {
      const remaining = Math.max(
        0,
        Math.ceil((Date.parse(undo.expiresAt) - Date.now()) / 1000),
      );
      this.undoSeconds.set(remaining);
      // Expired: the undo message simply disappears (#199, no hint).
      if (!remaining) this.resetUndo();
    };
    this.undo.set(undo);
    tick();
    if (this.undo()) this.undoTimer = setInterval(tick, 100);
  }
  beginEdit(entry: Entry): void {
    if (this.imageEntryPending(entry.entryId)) return;
    if (
      this.imagesOpen() ||
      this.draft() ||
      this.actionDraft() ||
      this.saving() ||
      this.uncertain()
    )
      return;
    this.editBase = JSON.stringify(entry.content);
    this.resetPriceField(entry);
    this.resetDueField(entry);
    this.resetRemindField(entry);
    this.draft.set(
      entry.type === 'item'
        ? {
            kind: 'edit',
            entryId: entry.entryId,
            type: 'item',
            content: { ...entry.content },
          }
        : {
            kind: 'edit',
            entryId: entry.entryId,
            type: 'heading',
            content: { ...entry.content },
          },
    );
  }
  setDraftChecked(checked: boolean): void {
    const draft = this.draft();
    if (draft?.type === 'item' && !this.saving() && !this.uncertain())
      this.draft.set({ ...draft, content: { ...draft.content, checked } });
  }
  /** Clear only an unsent composer draft; never touch entries or the outbox. */
  clearCreateDraft(): boolean {
    if (this.draft()?.kind !== 'create' || this.saving() || this.uncertain())
      return false;
    this.discardDraft();
    this.createChecked = false;
    this.createExtras = {};
    this.generatedImageCaption = null;
    this.resetPriceField();
    this.resetDueField();
    this.resetRemindField();
    this.writeMessage.set('');
    return true;
  }
  discardDraft(): void {
    if (!this.saving() && !this.uncertain()) {
      if (this.draft()?.kind === 'create') {
        this.imageOperations.discardSelection(this.selected());
        this.composerImagesPending.set(false);
        this.composerImageIds.set([]);
      }
      this.draft.set(null);
      this.needsReview.set(false);
      this.retryAvailable.set(false);
    }
  }
  reviewDraft(): void {
    if (this.precondition && !this.saving() && !this.uncertain()) {
      this.needsReview.set(false);
      this.retryAvailable.set(false);
    }
  }
  /**
   * ADR-30 §4 Phase 1: after a 409 whose target is unchanged in the freshly
   * loaded state, the user may confirm the same change once more. It is
   * sent against the fresh precondition; nothing is retried automatically.
   */
  readonly retryAvailable = signal(false);
  /** Content of the entry when its edit began, to detect foreign changes. */
  private editBase: string | null = null;
  async retrySave(): Promise<void> {
    if (
      !this.retryAvailable() ||
      !this.needsReview() ||
      !this.precondition ||
      this.saving() ||
      this.uncertain()
    )
      return;
    this.retryAvailable.set(false);
    this.needsReview.set(false);
    if (this.draft()) await this.saveDraft();
    else if (this.actionDraft()) await this.saveAction();
  }
  /** The rejected command's target is still as the user saw it. */
  private targetUnchanged(command: OnlineCommand): boolean {
    const entries = this.entries();
    const byId = new Map(entries.map((entry) => [entry.entryId, entry]));
    switch (command.kind) {
      case 'create':
        return !!this.draft();
      case 'edit': {
        const entry = byId.get(command.entryId);
        return (
          !!this.draft() &&
          !!entry &&
          entry.type === command.type &&
          this.editBase === JSON.stringify(entry.content)
        );
      }
      case 'reorder':
        return (
          !!this.actionDraft() &&
          command.order.length === entries.length &&
          command.order.every((id) => byId.has(id))
        );
      case 'deleteMany':
        return (
          !!this.actionDraft() && command.entryIds.every((id) => byId.has(id))
        );
      default:
        return false;
    }
  }
  /** #386: an empty list item at the end is not saved; a toggle keeps all. */
  private savedDraft() {
    const draft = this.draft();
    if (!draft || draft.type !== 'item' || this.toggling) return draft;
    const text = trimEmptyListItems(draft.content.text);
    return { ...draft, content: { ...draft.content, text } };
  }
  async saveDraft(): Promise<void> {
    const draft = this.savedDraft();
    if (!draft || !draft.content.text.trim()) return;
    if (
      draft.kind === 'create' &&
      this.imageOperations.hasSelection(this.selected())
    ) {
      if (
        !this.canSendNow() ||
        !this.ready() ||
        this.queueMode() ||
        this.imagesOpen()
      )
        return;
      const detected = this.withDetectedDue(this.withDetectedPrice(draft));
      if (detected.type !== 'item') return;
      if (
        this.imageOperations.start(this.selected(), {
          kind: 'createWithImages',
          type: 'item',
          content: detected.content,
          imageIds: [],
        })
      ) {
        // #286 AC6: the list's placeholder shows progress, no status text.
        this.draft.set(null);
        this.generatedImageCaption = null;
        this.composerImageIds.set([]);
        this.composerImagesPending.set(false);
      } else if (this.imageOperations.notice())
        this.writeMessage.set(this.imageOperations.notice());
      return;
    }
    if (this.composerImagesPending()) {
      const next = {
        send: this.i18n.t('shell.uploadsSendQuoted'),
        check: this.i18n.t('shell.uploadsCheckQuoted'),
        resend: this.i18n.t('shell.resendQuoted'),
      }[this.composerImagesNext()];
      this.writeMessage.set(
        this.i18n.t('shell.imagesNotConfirmedYet', { next }),
      );
      return;
    }
    if (draft.kind === 'create' && this.composerImageIds().length) {
      const detected = this.withDetectedDue(this.withDetectedPrice(draft));
      if (detected.type === 'item')
        await this.writeImages({
          kind: 'createWithImages',
          type: 'item',
          content: detected.content,
          imageIds: [...this.composerImageIds()],
        });
      return;
    }
    const fieldError =
      draft.kind === 'edit' &&
      (this.priceField().error ??
        this.dueField().error ??
        this.remindField().error);
    if (fieldError) {
      // Nothing is dropped silently: the editor stays open with its message.
      this.writeMessage.set(
        `${this.i18n.t('shell.notSavedFieldError', { error: fieldError })}`,
      );
      return;
    }
    if (draft.kind === 'create' && draft.type === 'heading') {
      const text = draft.content.text.trim().replace(/\s*[\r\n]+\s*/g, ' ');
      if (text.length > 200) return;
      await this.write({ ...draft, content: { text } });
    } else if (draft.kind === 'create')
      await this.write(this.withDetectedDue(this.withDetectedPrice(draft)));
    // #250: the editor never detects; text, price and due are sent exactly
    // as typed in the text and the dedicated fields.
    else await this.write(draft);
  }
  /**
   * #202 AC 9: at save time, never while typing; #250: only for creates
   * from the composer (online and queued), never in the editor. The
   * detected text/price only go into the request: a rejected draft stays as
   * the person typed it.
   */
  private withDetectedPrice(draft: CreateDraft): CreateDraft {
    if (draft.type !== 'item' || draft.content.price) return draft;
    const found = detectPrice(draft.content.text);
    if (!found) return draft;
    return {
      ...draft,
      content: { ...draft.content, text: found.text, price: found.price },
    };
  }
  /**
   * #247 (ADR-32 Nachtrag): like the price, at save time only and only for
   * items created from the composer (#250: never in the editor); the
   * detected text/due go into the request only.
   */
  private withDetectedDue(draft: CreateDraft): CreateDraft {
    // The suggested photo date is a caption, not a user's due-date intent.
    if (
      draft.type !== 'item' ||
      draft.content.text === this.generatedImageCaption
    )
      return draft;
    const found = extractDue(
      draft.content.text,
      this.dueNow(),
      deviceTimeZone(),
    );
    if (!found) return draft;
    return {
      ...draft,
      content: { ...draft.content, text: found.text, due: found.due },
    };
  }
  async toggle(entry: Entry): Promise<void> {
    if (this.imageEntryPending(entry.entryId)) return;
    if (entry.type !== 'item' || this.draft() || this.actionDraft()) return;
    if (this.queueMode()) {
      if (!this.canQueue()) return;
      const generation = this.generation;
      const waiting = this.outbox.pendingCheck(entry.entryId);
      const ok = await this.outbox.enqueueCheck(
        this.selected(),
        entry,
        undefined,
        waiting ? !waiting.to : !entry.content.checked,
      );
      if (!this.current(generation)) return;
      if (ok) void this.flushOutbox();
      else
        this.writeMessage.set(this.i18n.t('shell.checkmarkNotSavedOnDevice'));
      return;
    }
    this.toggling = { entryId: entry.entryId, to: !entry.content.checked };
    this.checkSaving.set(entry.entryId);
    try {
      this.beginEdit(entry);
      this.setDraftChecked(!entry.content.checked);
      await this.saveDraft();
    } finally {
      this.toggling = null;
      this.checkSaving.set(null);
    }
  }
  async deleteEntry(entry: Entry): Promise<void> {
    if (!this.draft() && !this.actionDraft())
      await this.write({ kind: 'delete', entryId: entry.entryId });
  }
  async undoDelete(): Promise<void> {
    const undo = this.undo();
    if (undo && !this.draft() && !this.actionDraft())
      await this.write({
        kind: 'undo',
        deleteOperationId: undo.deleteOperationId,
      });
  }
  private async write(command: OnlineCommand): Promise<void> {
    if (this.imageOperations.conflicts(this.selected(), command)) {
      this.writeMessage.set(this.i18n.t('shell.imagesStillSavingWait'));
      return;
    }
    if (this.imagesOpen()) return;
    if (command.kind === 'create' && this.queueMode()) {
      await this.queueCreate(command);
      return;
    }
    if (
      !this.current(this.generation) ||
      !this.account() ||
      !this.precondition ||
      this.saving() ||
      this.uncertain() ||
      this.needsReview()
    )
      return;
    if (!navigator.onLine) {
      this.writeMessage.set(this.i18n.t('shell.offlineNotSentDraftKept'));
      return;
    }
    const generation = this.generation;
    const stream = this.selected();
    // ADR-30 §4 Phase 2: precondition per entry/order where possible; an
    // undo always takes the route of its delete.
    const input = buildMutation(
      crypto.randomUUID(),
      command,
      this.precondition,
      this.scopedTokens,
      command.kind === 'undo' && this.undoClassic,
    );
    // A background refresh started before this write must not land after it.
    this.writeSeq++;
    this.retryAvailable.set(false);
    this.saving.set(true);
    this.resetUndo();
    this.writeMessage.set(this.i18n.t('shell.savePending'));
    try {
      const result = await this.api.mutate(stream, input);
      if (!this.current(generation)) return;
      await this.acceptResult(result, input, stream, generation);
    } catch (error) {
      if (!this.current(generation)) return;
      if (
        error instanceof ApiFailure &&
        // 404: the scoped route is unknown to an older server; nothing was
        // written and the reload below falls back to the classic routes.
        [400, 401, 403, 404, 409, 413].includes(error.status)
      ) {
        this.settleLocalOrder(false);
        if (error.status === 401) {
          this.expireSession();
          return;
        }
        if (command.kind === 'undo' && error.status === 409) {
          // ADR-30 §4 Phase 1: someone changed the stream since the delete.
          this.resetUndo();
          await this.loadEntries(stream);
          if (this.current(generation))
            this.writeMessage.set(
              this.i18n.t('shell.undoNotPossibleStreamChanged'),
            );
          return;
        }
        this.needsReview.set(true);
        await this.loadEntries(stream);
        if (!this.current(generation)) return;
        // ADR-30 §4 Phase 1: offer a deliberate „Erneut speichern“ when the
        // target is unchanged in the fresh state; never sent automatically.
        this.retryAvailable.set(
          error.status === 409 && this.ready() && this.targetUnchanged(command),
        );
        this.writeMessage.set(
          this.retryAvailable()
            ? this.i18n.t('shell.changeRejectedRetryPossible')
            : this.i18n.t('shell.changeRejectedCheckDraft'),
        );
      } else if (await this.queueUnclear(command, input, stream, generation)) {
        // Resolved later by the queue (ADR-24 §3); the stream stays usable.
      } else {
        this.uncertain.set(input);
        this.writeMessage.set(this.i18n.t('shell.outcomeUnclearDraftKept'));
      }
    } finally {
      if (this.current(generation)) this.saving.set(false);
    }
  }
  private async acceptResult(
    result: unknown,
    input: MutationRequest | ImageMutationRequest,
    stream: string,
    generation: number,
    keepDraft = false,
  ): Promise<void> {
    if (!isOnlineResult(result) || result.operationId !== input.operationId)
      throw new Error('Unidentified result');
    this.uncertain.set(null);
    if (result.outcome === 'applied') {
      this.ownWrites.update((count) => count + 1);
      if (!keepDraft) this.draft.set(null);
      this.actionDraft.set(null);
      this.actionPreview.set([]);
      this.needsReview.set(false);
      this.showUndo(result.undo);
      this.undoClassic = typeof input.precondition === 'string';
      if (input.command.kind === 'createWithImages') {
        this.composerImageIds.set([]);
        this.composerImagesPending.set(false);
        this.composerImagesNext.set('send');
      }
      // #283 part 1: a new entry moves this stream's overview position;
      // refresh the list from the server so it reorders without a full
      // reload, without blocking this write's own confirmation.
      if (
        input.command.kind === 'create' ||
        input.command.kind === 'createWithImages'
      )
        void this.pollStreams().catch(() => undefined);
    } else this.needsReview.set(true);
    const applied = result.outcome === 'applied';
    const localOrder = this.settleLocalOrder(applied);
    // A receipt identifies the operation, not the latest stream state.
    await this.loadEntries(stream);
    if (localOrder && applied) {
      const ok =
        this.current(generation) && this.ready() && this.selected() === stream;
      for (const listener of this.orderListeners) listener.reloaded(ok);
    }
    if (this.current(generation))
      this.writeMessage.set(
        result.outcome === 'applied'
          ? this.i18n.t('shell.savedMessage')
          : this.i18n.t('shell.definitelyNotExecuted'),
      );
  }
  /**
   * An unclear create or checkbox change moves into the queue with its
   * operation id; the queue resolves it before anything is sent again.
   */
  private async queueUnclear(
    command: OnlineCommand,
    input: MutationRequest,
    stream: string,
    generation: number,
  ): Promise<boolean> {
    let stored = false;
    if (command.kind === 'create')
      stored = await this.outbox.enqueueCreate(
        stream,
        command,
        input.operationId,
      );
    else if (
      command.kind === 'edit' &&
      command.type === 'item' &&
      this.toggling?.entryId === command.entryId
    ) {
      const entry = this.entries().find((e) => e.entryId === command.entryId);
      if (entry?.type === 'item')
        stored = await this.outbox.enqueueCheck(
          stream,
          entry,
          input.operationId,
          this.toggling.to,
        );
    }
    if (!stored || !this.current(generation)) return false;
    this.draft.set(null);
    this.writeMessage.set(this.i18n.t('shell.connectionInterruptedQueued'));
    void this.flushOutbox();
    return true;
  }
  async resolveMutation(): Promise<void> {
    const input = this.uncertain();
    if (!input || this.saving() || !this.current(this.generation)) return;
    const generation = this.generation;
    const stream = this.selected();
    this.writeSeq++;
    this.saving.set(true);
    this.writeMessage.set(this.i18n.t('shell.outcomeClarificationPending'));
    try {
      const result = await this.api.resolveMutation(stream, input.operationId);
      if (!this.current(generation)) return;
      await this.acceptResult(result, input, stream, generation);
    } catch {
      if (this.current(generation))
        this.writeMessage.set(
          this.i18n.t('shell.outcomeUnclearClarificationFailed'),
        );
    } finally {
      if (this.current(generation)) this.saving.set(false);
    }
  }

  /** ADR-31: identified commands, existing receipts, no automatic retry. */
  imageEntryPending(entryId: string): boolean {
    return this.imageOperations.conflicts(this.selected(), {
      kind: 'attach',
      entryId,
      imageId: '',
    });
  }
  async writeImages(command: ImageCommand): Promise<boolean> {
    return this.writeImagesInternal(command, {
      keepDraft: false,
      progressMessage: this.i18n.t('shell.imagesSaving'),
    });
  }
  /**
   * #321 part B 5b: detaches a saved image while its entry's edit dialog
   * is open with an unchanged draft (attach/detach bump the entry revision,
   * ADR-31, so this is only safe without a pending text change). Unlike
   * `writeImages`, the edit draft stays open on `applied` – the dialog is
   * not closed by a thumbnail removal; it only ends on any non-applied
   * outcome, handing the row's usual problem handling the dropped draft.
   */
  async detachImageInEdit(entryId: string, imageId: string): Promise<boolean> {
    const draft = this.draft();
    if (
      draft?.kind !== 'edit' ||
      draft.entryId !== entryId ||
      this.draftContentChanged() ||
      this.saving() ||
      this.uncertain() ||
      this.actionDraft()
    )
      return false;
    return this.writeImagesInternal(
      { kind: 'detach', entryId, imageId },
      { keepDraft: true, progressMessage: null },
    );
  }
  private async writeImagesInternal(
    command: ImageCommand,
    options: { keepDraft: boolean; progressMessage: string | null },
  ): Promise<boolean> {
    if (this.imageOperations.conflicts(this.selected(), command)) return false;
    if (
      !options.keepDraft &&
      command.kind !== 'createWithImages' &&
      (this.draft() || this.actionDraft())
    )
      return false;
    if (
      !this.canSendNow() ||
      !this.ready() ||
      !this.scopedTokens ||
      this.queueMode()
    )
      return false;
    const tokens = this.scopedTokens;
    let input: ImageMutationRequest;
    if (command.kind === 'createWithImages')
      input = {
        operationId: crypto.randomUUID(),
        command,
        precondition: { scope: 'epoch', epoch: tokens.epoch },
      };
    else {
      const token = tokens.entryPreconditions[command.entryId];
      if (!token) return false;
      input = {
        operationId: crypto.randomUUID(),
        command,
        precondition: {
          scope: 'entries',
          entries: { [command.entryId]: token },
        },
      };
    }
    const generation = this.generation;
    const stream = this.selected();
    this.writeSeq++;
    this.saving.set(true);
    if (options.progressMessage !== null)
      this.writeMessage.set(options.progressMessage);
    try {
      const result = await this.api.mutateImages(stream, input);
      if (!this.current(generation)) return false;
      await this.acceptResult(
        result,
        input,
        stream,
        generation,
        options.keepDraft,
      );
      // #321 part B 5b: `loadEntries` defensively sets `needsReview` for any
      // reload while a draft is open (a possibly stale background refresh);
      // here the reload is this detach's own confirmation, so a kept edit
      // draft stays usable instead of blocked for review.
      if (options.keepDraft && result.outcome === 'applied')
        this.needsReview.set(false);
      // Any other outcome ends the kept edit draft too, so the row's usual
      // problem handling takes over (same as the error paths below).
      else if (options.keepDraft && this.current(generation))
        this.draft.set(null);
      return result.outcome === 'applied';
    } catch (error) {
      if (!this.current(generation)) return false;
      if (
        error instanceof ApiFailure &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408
      ) {
        if (error.status === 401) {
          this.expireSession();
          return false;
        }
        if (options.keepDraft) this.draft.set(null);
        this.needsReview.set(true);
        await this.loadEntries(stream);
        if (this.current(generation))
          this.writeMessage.set(this.i18n.t('shell.imagesNotSavedCheckState'));
      } else {
        if (options.keepDraft) this.draft.set(null);
        this.uncertain.set(input);
        this.writeMessage.set(this.i18n.t('shell.outcomeUnclearFilesKept'));
      }
      return false;
    } finally {
      if (this.current(generation)) this.saving.set(false);
    }
  }

  /**
   * A new entry typed before the session expired; offered again after the
   * next login with the same account in the same stream (not across logout).
   */
  private stashedDraft: {
    accountId: string;
    streamId: string;
    draft: Extract<OnlineCommand, { kind: 'create' }>;
  } | null = null;
  /** 401: back to the login form without losing the typed new entry. */
  private expireSession(): void {
    const account = this.account();
    const draft = this.draft();
    const stream = this.selected();
    const waiting = this.outbox.count() > 0;
    this.clear();
    if (
      account &&
      stream &&
      draft?.kind === 'create' &&
      draft.content.text.trim()
    )
      this.stashedDraft = {
        accountId: account.accountId,
        streamId: stream,
        draft,
      };
    this.message.set(
      waiting || this.stashedDraft
        ? this.i18n.t('shell.sessionExpiredDraftKept')
        : this.i18n.t('shell.sessionExpiredSignInAgain'),
    );
  }
  /** Puts a stashed new entry back once its stream is shown again. */
  private restoreStashedDraft(streamId: string): void {
    const stash = this.stashedDraft;
    if (!stash) return;
    if (this.account()?.accountId !== stash.accountId) {
      this.stashedDraft = null;
      return;
    }
    if (stash.streamId !== streamId || this.draft() || this.actionDraft())
      return;
    this.stashedDraft = null;
    this.draft.set(stash.draft);
  }
  /**
   * #298 review P1: the single choke point for ending a session (login,
   * logout, another tab's change, 401 expiry). It already discards every
   * local in-progress thing – retained image selections/operations
   * included – with no confirmation; that was true before this review and
   * stays true (the invariant below only concerns a confirm that is
   * *open*, never widens what a plain expiry silently drops). Two things
   * follow from that baseline:
   * - Any confirm waiting on this session's own question is now moot: it
   *   is dismissed as a cancel (`cancelAll`, resolves `false`) rather than
   *   left open to answer a state that no longer exists. Cancelling can
   *   never itself discard anything, so this is always safe, including
   *   for confirms unrelated to the session (e.g. an image-viewer delete)
   *   that happen to be open at the same moment.
   * - `busy` is released here unconditionally, like `invalidateOtherTab`
   *   already did: without this, a session ending while e.g. `logout()`
   *   held `busy` through its own confirm would leave the UI locked
   *   forever (nothing else resets it). Every caller that sets `busy` sets
   *   it again synchronously right after calling `clear()`, so this never
   *   races a caller's own busy handling.
   */
  private clear(): void {
    this.confirmDialog.cancelAll();
    this.busy.set(false);
    this.imageOperations.clear();
    this.displayedTicket = null;
    this.generatedImageCaption = null;
    this.imagesOpen.set(false);
    this.composerImageIds.set([]);
    this.composerImagesPending.set(false);
    this.composerImagesNext.set('send');
    // Previews belong to the signed-in account's entries (ADR-25).
    this.linkPreviews.clear();
    this.stopAuthWarning();
    this.generation++;
    this.restoring.set(false);
    this.draft.set(null);
    this.actionDraft.set(null);
    this.actionPreview.set([]);
    this.uncertain.set(null);
    this.saving.set(false);
    this.needsReview.set(false);
    this.writeMessage.set('');
    this.precondition = null;
    this.scopedTokens = null;
    this.ready.set(false);
    this.resetUndo();
    this.selection++;
    this.account.set(null);
    this.cacheAccountId.set(null);
    this.streams.set([]);
    this.showNoEntries();
    this.selected.set('');
    this.offlineSince.set(null);
    this.offlineUnconfirmed.set(false);
    this.streamsFromCache = false;
    this.toggling = null;
    this.checkSaving.set(null);
    this.retryAvailable.set(false);
    this.editBase = null;
    this.loadedRevision = null;
    this.refreshDeferred = false;
    this.knownNames.clear();
    this.listSeq++;
    this.storedList = null;
    this.lostAccess.set(null);
    void this.outbox.attach(null);
  }
  /**
   * Offline start: show the last confirmed account's cached streams, marked as
   * unconfirmed and stale. Returns false when there is nothing to show.
   */
  private async showCachedAccount(generation: number): Promise<boolean> {
    const owner = await this.cache.owner();
    const ticket = owner
      ? await this.cache.captureTicket(owner.accountId, '')
      : false;
    const cached = owner ? await this.cache.readStreams(owner.accountId) : null;
    if (
      !owner ||
      !cached ||
      !(await this.cache.ticketValid(ticket)) ||
      !this.current(generation) ||
      this.account()
    )
      return false;
    this.offlineUnconfirmed.set(true);
    this.account.set(owner);
    this.cacheAccountId.set(owner.accountId);
    await this.attachOutbox(owner.accountId, generation);
    this.streams.set([...cached.streams]);
    this.streamsFromCache = true;
    this.offlineSince.set(cached.savedAt);
    this.message.set('');
    await this.preloadCached(cached.streams);
    return true;
  }
  /** Confirmed account, but the stream list is unreachable: use its cache. */
  private async showCachedStreams(
    generation: number,
    account: AuthResponse,
  ): Promise<boolean> {
    const ticket = await this.cache.captureTicket(account.accountId, '');
    const cached = await this.cache.readStreams(account.accountId);
    if (
      !cached ||
      !(await this.cache.ticketValid(ticket)) ||
      !this.current(generation)
    )
      return false;
    this.streams.set([...cached.streams]);
    this.streamsFromCache = true;
    this.offlineSince.set(cached.savedAt);
    this.message.set('');
    await this.preloadCached(cached.streams);
    return true;
  }
  /**
   * ADR-44 (#391): the app starts on the overview. One stream is read in the
   * background so it is at hand (the one a kept draft belongs to, else the
   * oldest); until the user opens it, it counts as not opened.
   */
  private unopenedId: string | null = null;
  private startStream(streams: readonly Stream[]): Stream | undefined {
    return (
      streams.find((s) => s.streamId === this.stashedDraft?.streamId) ??
      streams[0]
    );
  }
  private async preloadCached(streams: readonly Stream[]): Promise<void> {
    const stream = this.startStream(streams);
    if (!stream) return;
    this.unopenedId = stream.streamId;
    await this.loadEntries(stream.streamId);
  }
  private async preload(streams: readonly Stream[]): Promise<void> {
    const stream = this.startStream(streams);
    if (!stream) return;
    const loaded = this.select(stream.streamId);
    this.unopenedId = stream.streamId;
    await loaded;
  }
  /**
   * Makes a server-confirmed account the cache owner before anything else is
   * read, so another account's copy can never be shown to it (ADR-24 §2).
   */
  private async claimCache(
    account: AuthResponse,
    generation: number,
  ): Promise<boolean> {
    const foreign = await this.cache.foreignQueued(account.accountId);
    if (!this.current(generation)) return false;
    if (foreign > 0) {
      const discard = await this.confirmDiscardForeign(foreign);
      // #298 review P1: the confirm's own await may have outlasted this
      // session (another 401 ended it meanwhile and dismissed the confirm
      // as a cancel via `cancelAll`) – never act on a stale answer, true
      // or false, against whatever session happens to be current now.
      if (!this.current(generation)) return false;
      if (!discard) {
        // Keep the other account's unsent changes; end this session instead.
        // `busy` was held through the confirm by the caller (login/restore);
        // release it first so this nested logout is not refused by its own
        // guard – there is no `await` between the two calls, so nothing else
        // can run in between and see the account half-claimed.
        this.busy.set(false);
        await this.logout(true);
        return false;
      }
    }
    await this.cache.claim(account);
    if (!this.current(generation)) return false;
    void navigator.storage?.persist?.().catch(() => false);
    await this.attachOutbox(account.accountId, generation);
    const claimed = this.current(generation);
    if (claimed) this.cacheAccountId.set(account.accountId);
    return claimed;
  }
  /** Asks before another account's unsent changes are dropped (ADR-24 §4). */
  private confirmDiscardForeign(count: number): Promise<boolean> {
    return this.confirmDialog.confirm({
      message: this.i18n.t('shell.discardForeignChanges', { count }),
      confirmLabel: this.i18n.t('shell.discard'),
      danger: true,
    });
  }
  /** Asks before open image selection/operations are dropped on logout. */
  private confirmDiscardRetainedImages(): Promise<boolean> {
    return this.confirmDialog.confirm({
      message: this.i18n.t('shell.discardOpenImagesOnSignOut'),
      confirmLabel: this.i18n.t('shell.signOut'),
      danger: true,
    });
  }
  private async attachOutbox(
    accountId: string,
    generation: number,
  ): Promise<void> {
    await this.outbox.attach({
      accountId,
      isCurrent: () =>
        this.current(generation) && this.account()?.accountId === accountId,
      // Expired session: back to the login form, the queue stays stored and
      // is sent after the next login with the same account.
      onUnauthorized: () => {
        if (!this.current(generation)) return;
        this.expireSession();
      },
      streamName: (streamId) => this.knownNames.get(streamId),
    });
  }
  /**
   * Sends queued changes once the session is confirmed online, then shows the
   * server state of the open stream if nothing is being edited.
   */
  async flushOutbox(): Promise<void> {
    if (!this.account() || this.offlineUnconfirmed()) return;
    const generation = this.generation;
    const applied = await this.outbox.flush();
    if (!applied || !this.current(generation)) return;
    this.ownWrites.update((count) => count + 1);
    if (
      this.outbox.changedStreams().has(this.selected()) &&
      !this.draft() &&
      !this.actionDraft() &&
      !this.saving() &&
      !this.uncertain()
    )
      await this.loadEntries(this.selected());
  }
  /**
   * Queue mode (ADR-24): offline, showing a cached copy, or while changes
   * wait, new entries and checkbox changes go through the queue.
   */
  readonly queueMode = computed(
    () =>
      !!this.account() &&
      (this.offlineSince() !== null ||
        !this.online() ||
        this.outbox.count() > 0),
  );
  /** A change can be queued for the selected stream right now. */
  readonly canQueue = computed(
    () =>
      !!this.account() &&
      !!this.selected() &&
      !this.busy() &&
      !this.saving() &&
      !this.uncertain() &&
      !this.needsReview() &&
      (this.ready() || this.offlineSince() !== null),
  );
  private toggling: { entryId: string; to: boolean } | null = null;
  /**
   * Entry whose checkbox change is being saved online (#187). Its draft is
   * internal while the request runs; the view shows no editor for it. A
   * failed save leaves the draft, which the view then shows for review.
   */
  readonly checkSaving = signal<string | null>(null);
  private async queueCreate(
    command: Extract<OnlineCommand, { kind: 'create' }>,
  ): Promise<void> {
    if (!this.canQueue()) return;
    const generation = this.generation;
    const stored = await this.outbox.enqueueCreate(this.selected(), command);
    if (!this.current(generation)) return;
    if (!stored) {
      this.writeMessage.set(this.i18n.t('shell.notSavedOnDeviceDraftKept'));
      return;
    }
    this.draft.set(null);
    this.writeMessage.set('');
    void this.flushOutbox();
  }
  /**
   * Bumped whenever the stream list or the selection changes here; a poll
   * that read the list before is dropped (review #212: a late answer must
   * not end access to a stream created or joined meanwhile).
   */
  private listSeq = 0;
  /** Account and list last written to the cache; unchanged lists skip it. */
  private storedList: string | null = null;
  /** Adopts a fresh stream list from the server and stores it for offline use. */
  setConfirmedStreams(
    streams: Stream[],
    ticket?: CacheTicket | null | false,
  ): void {
    this.listSeq++;
    const json = JSON.stringify(streams);
    if (this.streamsFromCache || JSON.stringify(this.streams()) !== json)
      this.streams.set(streams);
    this.streamsFromCache = false;
    for (const stream of streams)
      this.knownNames.set(stream.streamId, stream.name);
    const account = this.account();
    if (account && !this.offlineUnconfirmed()) {
      // Polls every 5 s: an unchanged list is neither stored nor scanned.
      const stored = `${account.accountId}\n${json}`;
      if (stored === this.storedList) return;
      this.storedList = stored;
      // #286: image work of a stream no longer listed is invisible there.
      if (
        this.imageOperations.retainStreams(
          streams.map((stream) => stream.streamId),
        )
      )
        this.writeMessage.set(
          this.i18n.t('shell.streamNoLongerAccessibleImagesDiscarded'),
        );
      void this.cache.saveStreams(account.accountId, streams, ticket);
      // ADR-30 §7: forget cached entries of streams no longer listed.
      void this.cache.retainStreams(
        account.accountId,
        streams.map((stream) => stream.streamId),
      );
    }
  }
  /**
   * Local change of the list after a confirmed create, rename or delete
   * (`StreamAdmin`); not stored, the next fresh list replaces it.
   */
  updateStreams(change: (streams: Stream[]) => Stream[]): void {
    this.listSeq++;
    const streams = change(this.streams());
    for (const stream of streams)
      this.knownNames.set(stream.streamId, stream.name);
    this.streams.set(streams);
  }
  /** Replaces a cached stream list with a fresh one after reconnecting. */
  private async refreshStreams(generation: number): Promise<void> {
    const seq = this.listSeq;
    const owner = this.account();
    if (!owner) return;
    const ticket = await this.cache.captureTicket(owner.accountId, '');
    try {
      const result = await this.api.streams();
      if (
        !(await this.cache.ticketValid(ticket, true)) ||
        !this.current(generation) ||
        seq !== this.listSeq
      )
        return;
      this.setConfirmedStreams(result.streams, ticket);
      if (this.ready() || !this.selected()) this.offlineSince.set(null);
      const selected = this.selected();
      if (selected && !result.streams.some((s) => s.streamId === selected))
        this.deselect();
    } catch {
      // Stays marked as offline copy; the next reconnect tries again.
    }
  }
  private async prefetch(generation: number): Promise<void> {
    const account = this.account();
    if (!account) return;
    const others = this.streams()
      .map((stream) => stream.streamId)
      .filter((id) => id !== this.selected())
      .slice(0, PREFETCH_LIMIT - 1);
    for (const id of others) {
      if (!this.current(generation) || navigator.onLine === false) return;
      try {
        const ticket = await this.cache.captureTicket(account.accountId, id);
        const page = await this.api.entries(id);
        const fresh = this.validPage(page, id);
        if (
          !this.current(generation) ||
          !(await this.cache.ticketValid(ticket, true))
        )
          return;
        await this.cache.saveEntries(
          account.accountId,
          id,
          fresh.entries,
          fresh.foreign,
          this.ownNameOf(fresh),
          ticket,
        );
      } catch {
        // Prefetch is best effort; a missing stream simply is not cached.
      }
    }
  }
  /** Leaves the offline view and tries the server again. */
  async reconnect(): Promise<void> {
    if (this.offlineUnconfirmed()) {
      const previous = this.selected();
      const unopened = this.unopenedId;
      this.reconnecting.set(true);
      try {
        this.clear();
        await this.restore();
        // Stay in the stream that was open offline, if it is still ours.
        // Gone meanwhile: back to the overview, never into another stream.
        if (this.account() && previous && previous !== this.selected()) {
          if (this.streams().some((stream) => stream.streamId === previous)) {
            await this.select(previous);
            this.unopenedId = unopened;
          } else this.deselect();
        }
      } finally {
        this.reconnecting.set(false);
      }
    } else if (this.offlineSince()) {
      // A successful entries read also refreshes a cached stream list.
      await this.reloadEntries();
    }
    await this.flushOutbox();
  }
  async restore(): Promise<void> {
    if (this.busy() || this.locked() || this.account() || this.restoring())
      return;
    const generation = this.generation;
    this.restoring.set(true);
    this.message.set(this.i18n.t('shell.sessionChecking'));
    try {
      if (
        navigator.onLine === false &&
        (await this.showCachedAccount(generation))
      )
        return;
      const account = await this.api.session();
      if (!this.current(generation) || this.locked()) return;
      if (
        !isAuthResponse(account) ||
        !Number.isFinite(Date.parse(account.sessionExpiresAt)) ||
        Date.parse(account.sessionExpiresAt) <= Date.now()
      )
        throw new Error('Invalid session identity');
      this.account.set(account);
      if (!(await this.claimCache(account, generation)) || this.locked())
        return;
      const listTicket = await this.cache.captureTicket(account.accountId, '');
      const result = await this.api.streams();
      if (
        !(await this.cache.ticketValid(listTicket, true)) ||
        !this.current(generation) ||
        this.locked()
      )
        return;
      if (Date.parse(account.sessionExpiresAt) <= Date.now()) {
        this.expireSession();
        return;
      }
      this.setConfirmedStreams(result.streams, listTicket);
      this.message.set('');
      await this.preload(result.streams);
      void this.prefetch(generation);
      void this.flushOutbox();
    } catch (error) {
      if (!this.current(generation)) return;
      const account = this.account();
      if (error instanceof ApiFailure && error.status === 401) {
        this.clear();
        this.message.set('');
      } else if (
        account &&
        isUnreachable(error) &&
        (await this.showCachedStreams(generation, account))
      ) {
        return;
      } else if (account) {
        this.message.set(this.i18n.t('shell.streamsLoadFailed'));
      } else if (
        isUnreachable(error) &&
        (await this.showCachedAccount(generation))
      ) {
        return;
      } else {
        this.persistLock(true);
        this.message.set(this.i18n.t('shell.sessionUnconfirmedLocked'));
      }
    } finally {
      if (generation === this.generation) this.restoring.set(false);
    }
  }

  async register(credentials: RegisterRequest): Promise<void> {
    if (this.busy() || this.restoring() || this.locked() || this.account())
      return;
    const generation = this.generation;
    this.busy.set(true);
    this.message.set('');
    const stopWarning = this.startAuthWarning(
      generation,
      this.i18n.t('shell.registrationTakingLonger'),
    );
    try {
      await this.api.register(credentials);
      if (!this.current(generation)) return;
      stopWarning();
      this.message.set(this.i18n.t('shell.registrationSuccess'));
    } catch (error) {
      if (!this.current(generation)) return;
      stopWarning();
      this.message.set(
        error instanceof ApiFailure && error.status === 409
          ? this.i18n.t('shell.usernameTaken')
          : this.i18n.t('shell.registrationFailedOrUnclear'),
      );
    } finally {
      stopWarning();
      if (generation === this.generation) this.busy.set(false);
    }
  }
  async login(credentials: RegisterRequest): Promise<void> {
    if (this.busy() || this.restoring() || this.locked() || this.account())
      return;
    this.clear();
    this.persistLock(true);
    this.announce();
    const generation = this.generation;
    this.busy.set(true);
    this.message.set('');
    const stopWarning = this.startAuthWarning(
      generation,
      this.i18n.t('shell.signInTakingLonger'),
    );
    try {
      const account = await this.cookieRequest(generation, () =>
        this.api.login(credentials),
      );
      if (!this.current(generation)) return;
      stopWarning();
      this.persistLock(false);
      this.announce();
      this.account.set(account);
      // #298: `busy` stays true (not cleared here as before) through
      // `claimCache`'s own-account confirm dialog, so a concurrent
      // login/register/restore/logout cannot run while the user decides –
      // the async dialog no longer freezes the tab the way the removed
      // `window.confirm` did. `claimCache` clears it itself before its own
      // nested logout if the user declines.
      if (!(await this.claimCache(account, generation))) return;
      this.busy.set(false);
      const listTicket = await this.cache.captureTicket(account.accountId, '');
      const result = await this.api.streams();
      if (
        !(await this.cache.ticketValid(listTicket, true)) ||
        !this.current(generation)
      )
        return;
      this.setConfirmedStreams(result.streams, listTicket);
      await this.preload(result.streams);
      void this.prefetch(generation);
      void this.flushOutbox();
    } catch (error) {
      if (!this.current(generation)) return;
      stopWarning();
      if (
        error instanceof ApiFailure &&
        (error.status === 401 ||
          (!this.account() && (error.status === 400 || error.status === 429)))
      ) {
        this.clear();
        this.persistLock(false);
        this.announce();
        this.busy.set(false);
        this.message.set(this.i18n.t('shell.signInFailedOrSessionExpired'));
      } else if (!this.account()) {
        this.locked.set(true);
        this.message.set(this.i18n.t('shell.signInUnconfirmedPossiblyActive'));
      } else this.message.set(this.i18n.t('shell.streamsLoadFailed'));
    } finally {
      stopWarning();
      if (generation === this.generation) this.busy.set(false);
    }
  }
  async select(id: string): Promise<void> {
    // Same gate as the picker: never leave a draft, a pending or unclear
    // write or an unreviewed rejection behind by switching streams.
    if (!this.canSwitch()) return;
    this.unopenedId = null;
    this.resetUndo();
    await this.loadEntries(id);
  }
  /** ADR-44: no stream is open any more; the overview takes over. */
  deselect(): void {
    if (this.canSwitch()) this.dropSelection();
  }
  private dropSelection(): void {
    this.resetUndo();
    this.selection++;
    this.listSeq++;
    this.unopenedId = null;
    this.precondition = null;
    this.scopedTokens = null;
    this.loadedRevision = null;
    this.refreshDeferred = false;
    this.ready.set(false);
    this.showNoEntries();
    this.composerImageIds.set([]);
    this.composerImagesPending.set(false);
    this.composerImagesNext.set('send');
    this.generatedImageCaption = null;
    this.message.set('');
    this.selected.set('');
  }
  /** Changes whenever the session is cleared (logout, 401, login, account switch). */
  sessionGeneration(): number {
    return this.generation;
  }
  /**
   * A read outside this service (overview search, #179) got 401: end the
   * session like every other read (ADR-24 §4). A late 401 of an older
   * session never ends the current one. True when the session was ended.
   */
  rejectSession(generation: number): boolean {
    if (!this.current(generation)) return false;
    this.expireSession();
    return true;
  }
  /** Precondition of the entries the user currently sees, if fully loaded. */
  selectedPrecondition(): string | null {
    return this.ready() ? this.precondition : null;
  }
  /** #273: scoped tokens of the entries shown, if fully loaded (else null). */
  transferTokens(): ScopedTokens | null {
    return this.ready() ? this.scopedTokens : null;
  }
  /**
   * Stream management and switching only while nothing is unsaved, pending
   * or awaiting review, so no draft or unclear write can change stream.
   */
  private readonly idle = computed(
    () =>
      !!this.account() &&
      !this.busy() &&
      !this.imagesOpen() &&
      !this.saving() &&
      !this.uncertain() &&
      !this.draft() &&
      !this.actionDraft() &&
      !this.needsReview(),
  );
  /** Managing streams additionally needs live server data (not offline). */
  readonly streamsEditable = computed(
    () => this.idle() && !this.offlineSince() && !this.offlineUnconfirmed(),
  );
  /** Switching streams uses the same gate; offline it shows cached streams. */
  readonly canSwitch = this.idle;
  async reloadEntries(): Promise<void> {
    if (this.offlineUnconfirmed()) await this.reconnect();
    else if (!this.saving() && !this.uncertain()) {
      // Without an open stream only the list can be read again.
      if (this.selected()) await this.loadEntries(this.selected());
      else await this.refreshStreams(this.generation);
    }
  }
  /**
   * #273: a confirmed multi-stream write invalidates source and targets before
   * reloading. Fence older foreground/cache and background reads synchronously;
   * a failed fresh read must not reinstall a known-obsolete pre-transfer page.
   */
  async invalidateTransferStreams(
    streamIds: readonly string[],
    purge = true,
  ): Promise<void> {
    const account = this.account();
    if (!account) return;
    const ids = new Set(streamIds);
    this.writeSeq++;
    this.refreshSeq++;
    this.listSeq++;
    if (ids.has(this.selected())) {
      this.displayedTicket = null;
      this.selection++;
      this.precondition = null;
      this.scopedTokens = null;
      this.loadedRevision = null;
      this.refreshDeferred = false;
      this.ready.set(false);
      this.showNoEntries();
    }
    if (purge)
      await Promise.all(
        [...ids].map((id) => this.cache.removeStream(account.accountId, id)),
      );
  }
  /** Classic or scoped page (ADR-30 Phase 2), checked strictly either way. */
  private validPage(
    value: unknown,
    id: string,
  ): FreshPage & { readonly entries: Entry[] } {
    const fresh = readFreshPage(value);
    if (!fresh) throw new Error('Invalid entry page');
    const { page } = fresh;
    const byId = new Map(page.entries.map((entry) => [entry.entryId, entry]));
    if (
      page.order.length !== page.entries.length ||
      new Set(page.order).size !== page.order.length ||
      page.order.some((entryId) => !byId.has(entryId)) ||
      page.entries.some((entry) => entry.streamId !== id)
    )
      throw new Error('Invalid entry page');
    return {
      ...fresh,
      entries: page.order.map((entryId) => byId.get(entryId)!),
    };
  }
  /** No entries on screen, and so no creators either. */
  private showNoEntries(): void {
    this.entries.set([]);
    this.foreignCreators.set(NO_FOREIGN_CREATORS);
    this.ownCreatorName.set(null);
  }
  /** #237: own name of a fresh read; the account's name if no own entry. */
  private ownNameOf(fresh: FreshPage): string | null {
    if (!fresh.attributed) return null;
    return fresh.ownName ?? this.account()?.username ?? null;
  }
  /** Shows the cached copy of a stream after a failed read; false if none. */
  private async showCachedEntries(
    generation: number,
    selection: number,
    id: string,
    ticket: CacheTicket | null | false,
  ): Promise<boolean> {
    const account = this.account();
    const cached = account
      ? await this.cache.readEntries(account.accountId, id)
      : null;
    if (
      !cached ||
      !(await this.cache.ticketValid(ticket)) ||
      !this.current(generation) ||
      selection !== this.selection
    )
      return false;
    this.displayedTicket = ticket;
    this.entries.set([...cached.entries]);
    this.foreignCreators.set(
      readCachedForeignCreators(
        cached.creators,
        cached.entries.map((entry) => entry.entryId),
      ),
    );
    this.ownCreatorName.set(readCachedOwnName(cached.ownName));
    this.offlineSince.set(cached.savedAt);
    this.message.set('');
    return true;
  }
  private async loadEntries(id: string): Promise<void> {
    if (!this.account()) return;
    // Reloading the base must not silently rebase an existing draft's write.
    // Require explicit review before any preserved draft uses the fresh token.
    if (this.draft() || this.actionDraft()) this.needsReview.set(true);
    this.precondition = null;
    this.scopedTokens = null;
    this.loadedRevision = null;
    this.refreshDeferred = false;
    this.ready.set(false);
    const generation = this.generation;
    const selection = ++this.selection;
    this.listSeq++;
    if (this.selected() !== id) {
      this.showNoEntries();
      this.composerImageIds.set([]);
      this.composerImagesPending.set(this.imageOperations.hasSelection(id));
      this.composerImagesNext.set('send');
      this.generatedImageCaption = null;
    }
    this.selected.set(id);
    this.message.set(this.i18n.t('shell.entriesLoading'));
    const account = this.account();
    const ticket = await this.cache.captureTicket(account!.accountId, id);
    try {
      // Unconfirmed offline view or no network at all: read the cache only.
      if (this.offlineUnconfirmed() || navigator.onLine === false)
        throw new NetworkFailure('offline');
      const answer = await this.api.entries(id);
      if (
        !(await this.cache.ticketValid(ticket, true)) ||
        !this.current(generation) ||
        selection !== this.selection
      )
        return;
      const fresh = this.validPage(answer, id);
      const { page, scoped, entries, foreign } = fresh;
      const ownName = this.ownNameOf(fresh);
      this.displayedTicket = ticket;
      this.entries.set(entries);
      this.foreignCreators.set(foreign);
      this.ownCreatorName.set(ownName);
      this.precondition = page.precondition;
      this.scopedTokens = scoped;
      this.loadedRevision = {
        streamId: id,
        revision: page.revision,
        orderRevision: page.orderRevision,
      };
      // Fresh entries alone are not enough while the list is the cached copy.
      if (!this.streamsFromCache) this.offlineSince.set(null);
      else void this.refreshStreams(generation);
      this.ready.set(true);
      this.message.set('');
      if (account)
        void this.cache.saveEntries(
          account.accountId,
          id,
          entries,
          foreign,
          ownName,
          ticket,
        );
      this.outbox.streamRead(id);
      this.restoreStashedDraft(id);
    } catch (error) {
      if (!this.current(generation) || selection !== this.selection) return;
      if (error instanceof ApiFailure && error.status === 401) {
        this.expireSession();
        return;
      }
      if (error instanceof ApiFailure && error.status === 403) {
        // No access any more: never keep showing its (cached) entries.
        if (account) void this.cache.removeStream(account.accountId, id);
        this.showNoEntries();
        // A cached list stays marked until a fresh list replaces it.
        if (this.streamsFromCache) void this.refreshStreams(generation);
        else this.offlineSince.set(null);
      }
      if (
        isUnreachable(error) &&
        (await this.showCachedEntries(generation, selection, id, ticket))
      )
        return;
      if (!this.current(generation) || selection !== this.selection) return;
      this.message.set(this.i18n.t('shell.entriesLoadFailed'));
    }
  }
  // ADR-30 §5: others' changes appear without reload. Polling lives in
  // `BackgroundSync`; the refresh here never touches `ready`, the
  // precondition before it applies, `needsReview` or any status message.

  /** Revision of the entries on screen, as read with them. */
  private loadedRevision: {
    streamId: string;
    revision: string;
    orderRevision: string;
  } | null = null;
  /** Own writes started; a refresh that saw an older value is dropped. */
  private writeSeq = 0;
  /** Background refreshes started; only the newest may apply. */
  private refreshSeq = 0;
  /** A refresh was due while something was open; run it when it closes. */
  private refreshDeferred = false;
  /** Names of streams seen this session, also after access ended. */
  private readonly knownNames = new Map<string, string>();
  /** Holds registered by the view (drag, dialogs); see `holdBackgroundRefresh`. */
  private readonly refreshHolds = signal(0);
  /** Counts foreign changes applied in the background (polite announcement). */
  readonly externalChanges = signal(0);
  /**
   * ADR-30 §6: the open stream disappeared from a fresh list. The name and a
   * kept draft text stay visible (copyable) until dismissed.
   */
  readonly lostAccess = signal<{
    readonly streamName: string;
    readonly draftText: string | null;
  } | null>(null);
  dismissLostAccess(): void {
    this.lostAccess.set(null);
  }
  /**
   * While a draft, drag, dialog or write is open, a fresh state would
   * silently move it onto a new token: refreshes wait until it closes.
   */
  readonly refreshBlocked = computed(
    () =>
      !this.account() ||
      !this.ready() ||
      this.busy() ||
      this.imagesOpen() ||
      this.offlineSince() !== null ||
      this.offlineUnconfirmed() ||
      !!this.draft() ||
      !!this.actionDraft() ||
      this.saving() ||
      !!this.uncertain() ||
      this.needsReview() ||
      this.refreshHolds() > 0,
  );
  /** A refresh is waiting for `refreshBlocked` to end. */
  refreshPending(): boolean {
    return this.refreshDeferred;
  }
  /** Keeps background refreshes back until the returned release is called. */
  holdBackgroundRefresh(): () => void {
    this.refreshHolds.update((count) => count + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.refreshHolds.update((count) => Math.max(0, count - 1));
    };
  }

  private ownRefreshBlocked(): boolean {
    return (
      !this.account() ||
      !this.ready() ||
      this.busy() ||
      this.imagesOpen() ||
      this.offlineSince() !== null ||
      this.offlineUnconfirmed() ||
      this.draft()?.kind === 'edit' ||
      !!this.actionDraft() ||
      this.saving() ||
      !!this.uncertain() ||
      this.needsReview()
    );
  }

  /**
   * ADR-42 (#189): shows a restored entry without touching a composer draft.
   * A failed read stays pending for the background refresh.
   */
  async refreshAfterRestore(): Promise<void> {
    this.ownWrites.update((count) => count + 1);
    try {
      await this.refreshInBackground(true);
    } catch {
      this.refreshDeferred = true;
    }
  }

  /**
   * Reads the open stream again and swaps entries, precondition and cache in
   * one step. Dropped when the session, the user's stream selection, a newer
   * refresh or an own write changed meanwhile.
   */
  async refreshInBackground(ownChange = false): Promise<void> {
    // #189: the user's own restore also applies under an open dialog and
    // next to a new-entry draft, whose write does not depend on the order.
    const blocked = () =>
      ownChange ? this.ownRefreshBlocked() : this.refreshBlocked();
    const account = this.account();
    const id = this.selected();
    if (!account || !id) return;
    if (blocked()) {
      this.refreshDeferred = true;
      return;
    }
    this.refreshDeferred = false;
    const generation = this.generation;
    const selection = this.selection;
    const writes = this.writeSeq;
    const refresh = ++this.refreshSeq;
    const ticket = await this.cache.captureTicket(account.accountId, id);
    const answer = await this.api.entries(id);
    const stillCurrent = () =>
      this.current(generation) &&
      selection === this.selection &&
      writes === this.writeSeq &&
      refresh === this.refreshSeq &&
      this.selected() === id;
    if (!(await this.cache.ticketValid(ticket, true)) || !stillCurrent())
      return;
    const fresh = this.validPage(answer, id);
    const { page, scoped, entries, foreign } = fresh;
    if (blocked()) {
      // Opened meanwhile: keep the newest state for later, never apply now.
      this.refreshDeferred = true;
      return;
    }
    const before = this.loadedRevision;
    const changed =
      before?.streamId !== id ||
      before.revision !== page.revision ||
      before.orderRevision !== page.orderRevision;
    // Entries, stream token and scoped tokens change in one step.
    const ownName = this.ownNameOf(fresh);
    this.displayedTicket = ticket;
    this.entries.set(entries);
    this.foreignCreators.set(foreign);
    this.ownCreatorName.set(ownName);
    this.precondition = page.precondition;
    this.scopedTokens = scoped;
    this.loadedRevision = {
      streamId: id,
      revision: page.revision,
      orderRevision: page.orderRevision,
    };
    void this.cache.saveEntries(
      account.accountId,
      id,
      entries,
      foreign,
      ownName,
      ticket,
    );
    if (changed && !ownChange)
      this.externalChanges.update((count) => count + 1);
  }

  /**
   * One poll of `GET /v1/streams`: adopts the fresh list, ends a lost
   * stream's view and refreshes the open stream if its revisions moved.
   * An answer read before the list or selection changed here (create,
   * join, leave, switch) is dropped; a stream only counts as gone once a
   * second fresh list confirms it. Throws on transport or server errors
   * (the poller backs off).
   */
  async pollStreams(): Promise<void> {
    const account = this.account();
    if (!account || this.offlineUnconfirmed() || this.busy()) return;
    const generation = this.generation;
    const stillCurrent = (seq: number) =>
      this.current(generation) &&
      this.account() === account &&
      seq === this.listSeq &&
      !this.busy() &&
      !this.offlineUnconfirmed();
    let seq = this.listSeq;
    const ticket = await this.cache.captureTicket(account.accountId, '');
    let result = await this.api.streams();
    if (!(await this.cache.ticketValid(ticket, true)) || !stillCurrent(seq))
      return;
    if (this.missingStreams(result.streams).length) {
      // One list may predate a create or join seen by another request.
      seq = this.listSeq;
      result = await this.api.streams();
      if (!(await this.cache.ticketValid(ticket, true)) || !stillCurrent(seq))
        return;
    }
    const gone = this.missingStreams(result.streams);
    this.setConfirmedStreams(result.streams, ticket);
    if (this.offlineSince() !== null && (this.ready() || !this.selected()))
      this.offlineSince.set(null);
    // ADR-30 §7: queued changes of a stream that is gone are sorted into
    // „Nicht übernommen“ (never sent) and „Ausgang unklar“ (sent).
    for (const streamId of gone)
      if (this.outbox.items().some((item) => item.streamId === streamId))
        void this.outbox.streamGone(streamId);
    const id = this.selected();
    if (!id) return;
    const open = result.streams.find((stream) => stream.streamId === id);
    if (!open) {
      this.loseAccess(id, account, generation);
      return;
    }
    const seen = this.loadedRevision;
    if (
      this.refreshDeferred ||
      (seen?.streamId === id &&
        (seen.revision !== open.revision ||
          seen.orderRevision !== open.orderRevision))
    )
      await this.refreshInBackground();
  }

  /** Open or queued streams that a list does not contain. */
  private missingStreams(streams: readonly Stream[]): string[] {
    const listed = new Set(streams.map((stream) => stream.streamId));
    const watched = new Set([
      this.selected(),
      ...this.outbox.items().map((item) => item.streamId),
    ]);
    return [...watched].filter((id) => !!id && !listed.has(id));
  }

  /** ADR-30 §6: the open stream is gone (left, removed, deleted). */
  private loseAccess(
    id: string,
    account: AuthResponse,
    generation: number,
  ): void {
    if (this.saving() || this.uncertain()) return;
    const name =
      this.knownNames.get(id) ?? this.i18n.t('shell.fallbackThisStream');
    const draft = this.draft();
    const text = draft?.content.text.trim() ? draft.content.text : null;
    // A stream only read in the background was never open for the user.
    const opened = this.unopenedId !== id;
    if (opened) this.lostAccess.set({ streamName: name, draftText: text });
    // Nothing can be saved there any more; the text stays visible above.
    this.draft.set(null);
    this.actionDraft.set(null);
    this.actionPreview.set([]);
    this.needsReview.set(false);
    this.retryAvailable.set(false);
    this.resetUndo();
    this.settleLocalOrder(false);
    void this.cache.removeStream(account.accountId, id);
    this.dropSelection();
    if (opened && this.current(generation))
      this.message.set(`Kein Zugriff mehr auf ‚${name}‘`);
  }

  /**
   * `beforeServer` runs only once the guards below have passed and the
   * session is locked locally, right before the server logout – so device
   * cleanup (#262 push) never happens for a refused logout.
   */
  async logout(
    keepLocal = false,
    beforeServer?: () => Promise<void>,
  ): Promise<void> {
    if (this.busy()) return;
    // #298: held through the confirm below (a native `window.confirm` used
    // to freeze the tab for that decision; the in-app dialog does not) so
    // a double-click or a concurrent login/register cannot run while the
    // user decides. Reset on every early return; `clear()` further down
    // bumps the generation, so the final `finally` only resets it for a
    // logout that actually reached the server call.
    this.busy.set(true);
    if (this.imageOperations.hasRetained()) {
      // #298 review P1: captured before the confirm so a session end while
      // the user decides (401 expiry, another tab – both go through
      // `clear()`, which bumps the generation and dismisses the dialog)
      // is told apart from an answer that still belongs to this logout.
      // A plain comparison, not `current()`: only a change *during* the
      // dialog matters here, and `current()`'s other-tab side effect would
      // also abort a logout that never asked anything.
      const guardGeneration = this.generation;
      const discard = await this.confirmDiscardRetainedImages();
      if (this.generation !== guardGeneration) return;
      if (!discard) {
        this.busy.set(false);
        return;
      }
    }
    if (this.saving() || this.uncertain()) {
      this.busy.set(false);
      this.writeMessage.set(this.i18n.t('shell.signOutOnlyAfterSaveSettled'));
      return;
    }
    this.clear();
    this.stashedDraft = null;
    // ADR-24: local data goes immediately, whatever the server answers.
    if (!keepLocal) void this.cache.wipe();
    this.persistLock(true);
    this.announce();
    const generation = this.generation;
    this.busy.set(true);
    this.message.set(this.i18n.t('shell.signOutPending'));
    const stopWarning = this.startAuthWarning(
      generation,
      this.i18n.t('shell.signOutTakingLonger'),
    );
    try {
      if (beforeServer) await beforeServer().catch(() => undefined);
      const result = await this.cookieRequest(generation, () =>
        this.api.logout(),
      );
      if (!this.current(generation)) return;
      stopWarning();
      if (result.loggedOut !== true) throw new Error('Unconfirmed logout');
      this.persistLock(false);
      this.announce();
      this.message.set('');
    } catch {
      if (!this.current(generation)) return;
      stopWarning();
      this.message.set(this.i18n.t('shell.signOutUnconfirmedLocked'));
    } finally {
      stopWarning();
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
