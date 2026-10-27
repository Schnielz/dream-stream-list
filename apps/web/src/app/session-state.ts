import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import type {
  AuthResponse,
  Entry,
  RegisterRequest,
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
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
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
  private selection = 0;
  readonly account = signal<AuthResponse | null>(null);
  readonly streams = signal<Stream[]>([]);
  readonly entries = signal<Entry[]>([]);
  readonly selected = signal('');
  readonly busy = signal(false);
  readonly message = signal(
    localStorage.getItem(this.lockKey) !== null
      ? 'Sitzung nicht bestätigt. Lokal gesperrt; bitte Abmeldung erneut versuchen.'
      : '',
  );
  readonly locked = signal(localStorage.getItem(this.lockKey) !== null);

  private clear(): void {
    this.generation++;
    this.selection++;
    this.account.set(null);
    this.streams.set([]);
    this.entries.set([]);
    this.selected.set('');
  }
  async register(credentials: RegisterRequest): Promise<void> {
    if (this.busy() || this.locked() || this.account()) return;
    this.busy.set(true);
    this.message.set('');
    try {
      await this.api.register(credentials);
      this.message.set('Registrierung erfolgreich. Bitte anmelden.');
    } catch (error) {
      this.message.set(
        error instanceof ApiFailure && error.status === 409
          ? 'Benutzername bereits vergeben.'
          : 'Registrierung fehlgeschlagen oder Ausgang unklar.',
      );
    } finally {
      this.busy.set(false);
    }
  }
  async login(credentials: RegisterRequest): Promise<void> {
    if (this.busy() || this.locked() || this.account()) return;
    this.clear();
    this.persistLock(true);
    this.announce();
    const generation = this.generation;
    this.busy.set(true);
    this.message.set('');
    try {
      const account = await this.cookieRequest(generation, () =>
        this.api.login(credentials),
      );
      if (!this.current(generation)) return;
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
      if (generation === this.generation) this.busy.set(false);
    }
  }
  async select(id: string): Promise<void> {
    if (!this.account()) return;
    const generation = this.generation;
    const selection = ++this.selection;
    this.selected.set(id);
    this.entries.set([]);
    this.message.set('Einträge werden geladen …');
    try {
      const page = await this.api.entries(id);
      if (!this.current(generation) || selection !== this.selection) return;
      const byId = new Map(page.entries.map((entry) => [entry.entryId, entry]));
      if (
        page.order.length !== page.entries.length ||
        new Set(page.order).size !== page.order.length ||
        page.order.some((entryId) => !byId.has(entryId)) ||
        page.entries.some((entry) => entry.streamId !== id)
      )
        throw new Error('Invalid entry page');
      this.entries.set(page.order.map((entryId) => byId.get(entryId)!));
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
    this.clear();
    this.persistLock(true);
    this.announce();
    const generation = this.generation;
    this.busy.set(true);
    this.message.set('Abmeldung ausstehend …');
    try {
      const result = await this.cookieRequest(generation, () =>
        this.api.logout(),
      );
      if (!this.current(generation)) return;
      if (result.loggedOut !== true) throw new Error('Unconfirmed logout');
      this.persistLock(false);
      this.announce();
      this.message.set(
        'Abmeldung bestätigt für das übermittelte Sitzungs-Cookie. Ohne Cookie entstandene Sitzungen sind nicht erfasst.',
      );
    } catch {
      if (!this.current(generation)) return;
      this.message.set(
        'Abmeldung nicht bestätigt. Lokal gesperrt; bitte erneut versuchen.',
      );
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
