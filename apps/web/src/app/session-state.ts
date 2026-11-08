import {
  DestroyRef,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import type {
  AuthResponse,
  Entry,
  RegisterRequest,
  OnlineCommand,
  OnlineMutationRequest,
  OnlineResult,
} from '@dream-stream/contracts';
import {
  isAuthResponse,
  isOnlineResult,
  isStreamEntriesResponse,
} from '@dream-stream/contracts';
import { ApiFailure, ReadApi, type Stream } from './read-api';

@Injectable({ providedIn: 'root' })
export class SessionState {
  private readonly lockKey = 'dream-stream-session-uncertain';
  private persistLock(value: boolean): void {
    if (value) localStorage.setItem(this.lockKey, '1');
    else localStorage.removeItem(this.lockKey);
    this.locked.set(value);
  }
  private readonly api = inject(ReadApi);
  private epoch = localStorage.getItem('dream-stream-session-change');
  constructor() {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === 'dream-stream-session-change' &&
        event.newValue !== this.epoch
      )
        this.invalidateOtherTab();
    };
    const onVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        localStorage.getItem('dream-stream-session-change') !== this.epoch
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
    const onNetwork = () => this.online.set(navigator.onLine);
    window.addEventListener('online', onNetwork);
    window.addEventListener('offline', onNetwork);
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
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
    this.epoch = localStorage.getItem('dream-stream-session-change');
    this.clear();
    this.busy.set(false);
    this.locked.set(localStorage.getItem(this.lockKey) !== null);
    this.message.set(
      'Sitzung in einem anderen Tab geändert. Bitte erneut anmelden.',
    );
  }
  private announce(): void {
    this.epoch = crypto.randomUUID();
    localStorage.setItem('dream-stream-session-change', this.epoch);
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
    if (localStorage.getItem('dream-stream-session-change') !== this.epoch)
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
    const timer = setTimeout(() => {
      if (this.current(generation) && this.authWarningTimer === timer)
        this.message.set(text);
    }, 10000);
    this.authWarningTimer = timer;
    return () => {
      if (this.authWarningTimer !== timer) return;
      this.stopAuthWarning();
      if (this.message() === text) this.message.set('');
    };
  }
  private selection = 0;
  readonly account = signal<AuthResponse | null>(null);
  readonly streams = signal<Stream[]>([]);
  readonly entries = signal<Entry[]>([]);
  readonly selected = signal('');
  readonly busy = signal(false);
  readonly restoring = signal(false);
  readonly message = signal(
    localStorage.getItem(this.lockKey) !== null
      ? 'Sitzung nicht bestätigt. Lokal gesperrt; bitte Abmeldung erneut versuchen.'
      : '',
  );
  readonly locked = signal(localStorage.getItem(this.lockKey) !== null);

  readonly draft = signal<Extract<
    OnlineCommand,
    { kind: 'create' | 'edit' }
  > | null>(null);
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
      !this.saving() &&
      !this.uncertain() &&
      !this.needsReview()
    );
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
    this.actionDraft.set({ kind: 'reorder', order: [...order] });
    const byId = new Map(this.entries().map((e) => [e.entryId, e]));
    this.actionPreview.set(order.map((id) => byId.get(id)!));
    await this.saveAction();
  }
  async deleteEntries(entryIds: string[]): Promise<void> {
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
  readonly uncertain = signal<OnlineMutationRequest | null>(null);
  readonly needsReview = signal(false);
  readonly writeMessage = signal('');
  private precondition: string | null = null;
  private createChecked = false;
  beginCreate(type: 'item' | 'heading'): void {
    if (this.draft() || this.actionDraft() || this.saving() || this.uncertain())
      return;
    this.createChecked = false;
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
    if (draft.type === 'item') this.createChecked = draft.content.checked;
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
            content: { text: draft.content.text, checked: this.createChecked },
          },
    );
  }
  setDraftText(text: string): void {
    const draft = this.draft();
    if (draft && !this.saving() && !this.uncertain())
      this.draft.set(
        draft.type === 'item'
          ? { ...draft, content: { text, checked: draft.content.checked } }
          : { ...draft, content: { text } },
      );
  }
  readonly undo = signal<OnlineResult['undo']>(null);
  readonly undoSeconds = signal(0);
  readonly undoExpired = signal(false);
  readonly ready = signal(false);
  readonly online = signal(navigator.onLine);
  private undoTimer: ReturnType<typeof setInterval> | undefined;
  private resetUndo(): void {
    clearInterval(this.undoTimer);
    this.undo.set(null);
    this.undoSeconds.set(0);
    this.undoExpired.set(false);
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
      if (!remaining) {
        this.resetUndo();
        this.undoExpired.set(true);
      }
    };
    this.undo.set(undo);
    tick();
    if (this.undo()) this.undoTimer = setInterval(tick, 100);
  }
  beginEdit(entry: Entry): void {
    if (this.draft() || this.actionDraft() || this.saving() || this.uncertain())
      return;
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
  discardDraft(): void {
    if (!this.saving() && !this.uncertain()) {
      this.draft.set(null);
      this.needsReview.set(false);
    }
  }
  reviewDraft(): void {
    if (this.precondition && !this.saving() && !this.uncertain())
      this.needsReview.set(false);
  }
  async saveDraft(): Promise<void> {
    const draft = this.draft();
    if (!draft || !draft.content.text.trim()) return;
    if (draft.kind === 'create' && draft.type === 'heading') {
      const text = draft.content.text.trim().replace(/\s*[\r\n]+\s*/g, ' ');
      if (text.length > 200) return;
      await this.write({ ...draft, content: { text } });
    } else await this.write(draft);
  }
  async toggle(entry: Entry): Promise<void> {
    if (entry.type !== 'item' || this.draft() || this.actionDraft()) return;
    this.beginEdit(entry);
    this.setDraftChecked(!entry.content.checked);
    await this.saveDraft();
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
      this.writeMessage.set(
        'Offline: nicht gesendet. Entwurf bleibt erhalten.',
      );
      return;
    }
    const generation = this.generation;
    const stream = this.selected();
    const input: OnlineMutationRequest = {
      operationId: crypto.randomUUID(),
      precondition: this.precondition,
      command,
    };
    this.saving.set(true);
    this.resetUndo();
    this.writeMessage.set('Speicherung ausstehend …');
    try {
      const result = await this.api.mutate(stream, input);
      if (!this.current(generation)) return;
      await this.acceptResult(result, input, stream, generation);
    } catch (error) {
      if (!this.current(generation)) return;
      if (
        error instanceof ApiFailure &&
        [400, 401, 403, 409, 413].includes(error.status)
      ) {
        if (error.status === 401) {
          this.clear();
          this.message.set('Sitzung abgelaufen. Bitte erneut anmelden.');
          return;
        }
        this.needsReview.set(true);
        await this.loadEntries(stream);
        if (this.current(generation))
          this.writeMessage.set(
            'Änderung abgelehnt. Aktuellen Stand und erhaltenen Entwurf prüfen; kein automatischer Merge.',
          );
      } else {
        this.uncertain.set(input);
        this.writeMessage.set(
          'Ausgang unklar. Nicht erneut senden; Ergebnis aufklären. Entwurf bleibt erhalten.',
        );
      }
    } finally {
      if (this.current(generation)) this.saving.set(false);
    }
  }
  private async acceptResult(
    result: unknown,
    input: OnlineMutationRequest,
    stream: string,
    generation: number,
  ): Promise<void> {
    if (!isOnlineResult(result) || result.operationId !== input.operationId)
      throw new Error('Unidentified result');
    this.uncertain.set(null);
    if (result.outcome === 'applied') {
      this.draft.set(null);
      this.actionDraft.set(null);
      this.actionPreview.set([]);
      this.needsReview.set(false);
      this.showUndo(result.undo);
    } else this.needsReview.set(true);
    // A receipt identifies the operation, not the latest stream state.
    await this.loadEntries(stream);
    if (this.current(generation))
      this.writeMessage.set(
        result.outcome === 'applied'
          ? 'Gespeichert – vom Server bestätigt.'
          : 'Sicher nicht ausgeführt. Entwurf prüfen und bewusst erneut speichern.',
      );
  }
  async resolveMutation(): Promise<void> {
    const input = this.uncertain();
    if (!input || this.saving() || !this.current(this.generation)) return;
    const generation = this.generation;
    const stream = this.selected();
    this.saving.set(true);
    this.writeMessage.set('Ergebnisaufklärung ausstehend …');
    try {
      const result = await this.api.resolveMutation(stream, input.operationId);
      if (!this.current(generation)) return;
      await this.acceptResult(result, input, stream, generation);
    } catch {
      if (this.current(generation))
        this.writeMessage.set(
          'Ausgang unklar. Aufklärung fehlgeschlagen; weiterhin gesperrt.',
        );
    } finally {
      if (this.current(generation)) this.saving.set(false);
    }
  }

  private clear(): void {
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
    this.ready.set(false);
    this.resetUndo();
    this.selection++;
    this.account.set(null);
    this.streams.set([]);
    this.entries.set([]);
    this.selected.set('');
  }
  async restore(): Promise<void> {
    if (this.busy() || this.locked() || this.account() || this.restoring())
      return;
    const generation = this.generation;
    this.restoring.set(true);
    this.message.set('Sitzung wird geprüft …');
    try {
      const account = await this.api.session();
      if (!this.current(generation) || this.locked()) return;
      if (
        !isAuthResponse(account) ||
        !Number.isFinite(Date.parse(account.sessionExpiresAt)) ||
        Date.parse(account.sessionExpiresAt) <= Date.now()
      )
        throw new Error('Invalid session identity');
      this.account.set(account);
      const result = await this.api.streams();
      if (!this.current(generation) || this.locked()) return;
      if (Date.parse(account.sessionExpiresAt) <= Date.now()) {
        this.clear();
        this.message.set('Sitzung abgelaufen. Bitte erneut anmelden.');
        return;
      }
      this.streams.set(result.streams);
      const stream =
        result.streams.find(
          (item) => item.streamId === account.defaultStreamId,
        ) ?? result.streams[0];
      if (stream) await this.select(stream.streamId);
      else this.message.set('');
    } catch (error) {
      if (!this.current(generation)) return;
      if (error instanceof ApiFailure && error.status === 401) {
        this.clear();
        this.message.set('');
      } else if (this.account()) {
        this.message.set('Streams konnten nicht geladen werden.');
      } else {
        this.persistLock(true);
        this.message.set(
          'Sitzung nicht bestätigt. Lokal gesperrt; bitte Abmeldung erneut versuchen.',
        );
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
      'Registrierung dauert länger. Der Ausgang ist unbekannt; das Konto kann bereits bestehen.',
    );
    try {
      await this.api.register(credentials);
      if (!this.current(generation)) return;
      stopWarning();
      this.message.set('Registrierung erfolgreich. Bitte anmelden.');
    } catch (error) {
      if (!this.current(generation)) return;
      stopWarning();
      this.message.set(
        error instanceof ApiFailure && error.status === 409
          ? 'Benutzername bereits vergeben.'
          : 'Registrierung fehlgeschlagen oder Ausgang unklar.',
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
      'Anmeldung dauert länger. Der Ausgang ist noch unbekannt.',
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
      this.busy.set(false);
      const result = await this.api.streams();
      if (!this.current(generation)) return;
      this.streams.set(result.streams);
      const stream =
        result.streams.find((s) => s.streamId === account.defaultStreamId) ??
        result.streams[0];
      if (stream) await this.select(stream.streamId);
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
        this.message.set('Anmeldung fehlgeschlagen oder Sitzung abgelaufen.');
      } else if (!this.account()) {
        this.locked.set(true);
        this.message.set(
          'Anmeldung nicht bestätigt; Sitzung möglicherweise aktiv. Bitte Abmeldung erneut versuchen.',
        );
      } else this.message.set('Streams konnten nicht geladen werden.');
    } finally {
      stopWarning();
      if (generation === this.generation) this.busy.set(false);
    }
  }
  async select(id: string): Promise<void> {
    // Same gate as the picker: never leave a draft, a pending or unclear
    // write or an unreviewed rejection behind by switching streams.
    if (!this.canSwitch()) return;
    this.resetUndo();
    await this.loadEntries(id);
  }
  /** Changes whenever the session is cleared (logout, 401, login, account switch). */
  sessionGeneration(): number {
    return this.generation;
  }
  /** Precondition of the entries the user currently sees, if fully loaded. */
  selectedPrecondition(): string | null {
    return this.ready() ? this.precondition : null;
  }
  /**
   * Stream management and switching only while nothing is unsaved, pending
   * or awaiting review, so no draft or unclear write can change stream.
   */
  readonly streamsEditable = computed(
    () =>
      !!this.account() &&
      !this.busy() &&
      !this.saving() &&
      !this.uncertain() &&
      !this.draft() &&
      !this.actionDraft() &&
      !this.needsReview(),
  );
  /** Switching streams is allowed under the same conditions as managing them. */
  readonly canSwitch = this.streamsEditable;
  async reloadEntries(): Promise<void> {
    if (!this.saving() && !this.uncertain())
      await this.loadEntries(this.selected());
  }
  private async loadEntries(id: string): Promise<void> {
    if (!this.account()) return;
    // Reloading the base must not silently rebase an existing draft's write.
    // Require explicit review before any preserved draft uses the fresh token.
    if (this.draft() || this.actionDraft()) this.needsReview.set(true);
    this.precondition = null;
    this.ready.set(false);
    const generation = this.generation;
    const selection = ++this.selection;
    if (this.selected() !== id) this.entries.set([]);
    this.selected.set(id);
    this.message.set('Einträge werden geladen …');
    try {
      const page = await this.api.entries(id);
      if (!this.current(generation) || selection !== this.selection) return;
      if (!isStreamEntriesResponse(page)) throw new Error('Invalid entry page');
      const byId = new Map(page.entries.map((entry) => [entry.entryId, entry]));
      if (
        page.order.length !== page.entries.length ||
        new Set(page.order).size !== page.order.length ||
        page.order.some((entryId) => !byId.has(entryId)) ||
        page.entries.some((entry) => entry.streamId !== id)
      )
        throw new Error('Invalid entry page');
      this.entries.set(page.order.map((entryId) => byId.get(entryId)!));
      this.precondition = page.precondition;
      this.ready.set(true);
      this.message.set('');
    } catch (error) {
      if (!this.current(generation) || selection !== this.selection) return;
      if (error instanceof ApiFailure && error.status === 401) {
        this.clear();
        this.message.set('Sitzung abgelaufen. Bitte erneut anmelden.');
      } else this.message.set('Einträge konnten nicht geladen werden.');
    }
  }
  async logout(): Promise<void> {
    if (this.busy()) return;
    if (this.saving() || this.uncertain()) {
      this.writeMessage.set(
        'Abmeldung erst nach Abschluss und gegebenenfalls Aufklärung der Speicherung möglich.',
      );
      return;
    }
    this.clear();
    this.persistLock(true);
    this.announce();
    const generation = this.generation;
    this.busy.set(true);
    this.message.set('Abmeldung ausstehend …');
    const stopWarning = this.startAuthWarning(
      generation,
      'Abmeldung dauert länger. Der Ausgang ist noch unbekannt.',
    );
    try {
      const result = await this.cookieRequest(generation, () =>
        this.api.logout(),
      );
      if (!this.current(generation)) return;
      stopWarning();
      if (result.loggedOut !== true) throw new Error('Unconfirmed logout');
      this.persistLock(false);
      this.announce();
      this.message.set(
        'Abmeldung bestätigt für das übermittelte Sitzungs-Cookie. Ohne Cookie entstandene Sitzungen sind nicht erfasst.',
      );
    } catch {
      if (!this.current(generation)) return;
      stopWarning();
      this.message.set(
        'Abmeldung nicht bestätigt. Lokal gesperrt; bitte erneut versuchen.',
      );
    } finally {
      stopWarning();
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
