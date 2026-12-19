import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import {
  isSharingOverviewResponse,
  type JoinedStream,
  type SharedStream,
} from '@dream-stream/contracts';
import { ApiFailure, ReadApi, type Stream } from './read-api';
import { I18n } from './i18n/i18n';
import { SessionState } from './session-state';

/**
 * ADR-30 §6: who shares which stream, from the cookie-only
 * `GET /v1/sharing` (the stream list stays unchanged on the wire). Read
 * with the session generation; a late answer of an older session is
 * dropped, and logout or an account switch empties it.
 */
@Injectable({ providedIn: 'root' })
export class SharingState {
  private readonly api = inject(ReadApi);
  private readonly session = inject(SessionState);
  private readonly i18n = inject(I18n);
  readonly streams = signal<readonly SharedStream[]>([]);
  /** Membership start of joined streams (agent token list, ADR-30 §7). */
  readonly joined = signal<readonly JoinedStream[]>([]);
  private readonly byId = computed(
    () => new Map(this.streams().map((shared) => [shared.streamId, shared])),
  );
  private sequence = 0;

  constructor() {
    let accountId = this.session.account()?.accountId;
    effect(() => {
      const current = this.session.account()?.accountId;
      untracked(() => {
        if (current === accountId) return;
        accountId = current;
        this.sequence++;
        this.streams.set([]);
        this.joined.set([]);
      });
    });
  }

  /** Start of the current membership in a joined stream, if known. */
  joinedAt(streamId: string): string | undefined {
    return this.joined().find((stream) => stream.streamId === streamId)
      ?.joinedAt;
  }

  sharing(streamId: string): SharedStream | undefined {
    return this.byId().get(streamId);
  }

  /**
   * #237: shared with at least one other person: an own stream with
   * members, or a stream of someone else the account joined.
   */
  isShared(stream: Pick<Stream, 'streamId' | 'role'>): boolean {
    if (stream.role !== 'owner') return true;
    return (this.sharing(stream.streamId)?.members.length ?? 0) > 0;
  }

  /**
   * Visible text of the shared marker: „geteilt von Anna“ for a joined
   * stream, „mit 2 Personen geteilt“ for an own one with members, else
   * empty (not shared). The icon next to it is decorative.
   */
  label(stream: Pick<Stream, 'streamId' | 'role'>): string {
    const shared = this.sharing(stream.streamId);
    if (!shared) return '';
    if (stream.role !== 'owner')
      return this.i18n.t('streams.sharedByOwner', { name: shared.ownerName });
    const count = shared.members.length;
    if (!count) return '';
    return count === 1
      ? this.i18n.t('streams.sharedWithOne')
      : this.i18n.t('streams.sharedWithOther', { count });
  }

  /** Reads the overview; failures keep the last known state. */
  async refresh(): Promise<void> {
    if (!this.session.account() || this.session.offlineUnconfirmed()) return;
    const generation = this.session.sessionGeneration();
    const sequence = ++this.sequence;
    try {
      const body = await this.api.sharing();
      if (
        generation !== this.session.sessionGeneration() ||
        sequence !== this.sequence
      )
        return;
      if (isSharingOverviewResponse(body)) {
        this.streams.set(body.streams);
        this.joined.set(body.joined ?? []);
      }
    } catch (error) {
      if (
        error instanceof ApiFailure &&
        error.status === 401 &&
        sequence === this.sequence
      )
        this.session.rejectSession(generation);
    }
  }
}
