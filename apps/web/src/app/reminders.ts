import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import {
  isPersonalReminderResponse,
  isPersonalRemindersResponse,
  type PersonalReminder,
  type RemindBefore,
} from '@dream-stream/contracts';
import { deviceTimeZone } from './due-display';
import { ApiFailure, ReadApi } from './read-api';
import {
  EMPTY_REMINDER_FIELD,
  parseReminderField,
  reminderFieldOf,
  type ReminderChoice,
  type ReminderField,
} from './reminder-field';
import { SessionState } from './session-state';

type Mine = Omit<PersonalReminder, 'entryId'>;
/** `undefined` = unchanged, `null` = remove, else the new reminder. */
type PersonalChange = Mine | null | undefined;

const NOT_SAVED =
  'Persönliche Erinnerung nicht gespeichert – erneut versuchen.';

/**
 * #262 (ADR-33 §3, §7): the account's own reminders of the open stream and
 * the editor's „Nur für mich“ row. Loaded on stream open, on resume and
 * after own writes; never polled. Answers of an older session, account or
 * stream are dropped. Never queued offline (ADR-24).
 */
@Injectable({ providedIn: 'root' })
export class Reminders {
  private readonly api = inject(ReadApi);
  private readonly session = inject(SessionState);
  /** Own reminders of `streamId` by entry. */
  readonly mine = signal<ReadonlyMap<string, Mine>>(new Map());
  private streamId = '';
  /** False after a 404: the server has no personal reminders. */
  readonly supported = signal(true);
  /** The editor's personal row and what it started from. */
  readonly field = signal<ReminderField>(EMPTY_REMINDER_FIELD);
  readonly fieldNotice = signal('');
  private baseline: { entryId: string; mine: Mine | undefined } | null = null;
  /** The row to show when the editor reopens after a failed second step. */
  private reopen: { entryId: string; field: ReminderField } | null = null;
  readonly saving = signal(false);
  private loadSeq = 0;

  constructor() {
    // Stream opened (or reloaded): read its personal reminders once.
    effect(() => {
      const stream = this.session.selected();
      const ready = this.session.ready();
      const account = this.session.account();
      untracked(() => {
        if (!account) {
          this.reset();
          return;
        }
        if (stream !== this.streamId) {
          this.streamId = stream;
          this.mine.set(new Map());
        }
        if (stream && ready && this.loadedFor !== this.key(stream))
          void this.load();
      });
    });
    // A new edit draft starts its personal row from the stored reminder.
    effect(() => {
      const draft = this.session.draft();
      untracked(() => {
        if (draft?.kind !== 'edit' || draft.type !== 'item') {
          if (!this.saving()) this.baseline = null;
          return;
        }
        if (this.baseline?.entryId === draft.entryId) return;
        const mine = this.mine().get(draft.entryId);
        this.baseline = { entryId: draft.entryId, mine };
        const reopen = this.reopen;
        this.reopen = null;
        this.field.set(
          reopen?.entryId === draft.entryId
            ? reopen.field
            : reminderFieldOf(mine?.before),
        );
        this.fieldNotice.set('');
      });
    });
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && this.streamId)
        void this.load();
    };
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() =>
      document.removeEventListener('visibilitychange', onVisibility),
    );
  }

  private loadedFor = '';
  private key(stream: string): string {
    return `${this.session.sessionGeneration()}:${stream}`;
  }

  private reset(): void {
    this.loadSeq++;
    this.streamId = '';
    this.loadedFor = '';
    this.mine.set(new Map());
    this.supported.set(true);
    this.baseline = null;
    this.reopen = null;
    this.field.set(EMPTY_REMINDER_FIELD);
    this.fieldNotice.set('');
    this.saving.set(false);
  }

  /** Reads the own reminders of the open stream; failures keep the old view. */
  async load(): Promise<void> {
    const stream = this.streamId;
    if (!stream || !this.supported() || !this.session.account()) return;
    if (navigator.onLine === false) return;
    const generation = this.session.sessionGeneration();
    const seq = ++this.loadSeq;
    this.loadedFor = this.key(stream);
    try {
      const answer = await this.api.personalReminders(stream);
      if (seq !== this.loadSeq || stream !== this.streamId) return;
      if (!isPersonalRemindersResponse(answer)) return;
      this.mine.set(
        new Map(
          answer.reminders.map(({ entryId, before, zone }) => [
            entryId,
            { before, zone },
          ]),
        ),
      );
    } catch (error) {
      if (seq !== this.loadSeq) return;
      if (error instanceof ApiFailure && error.status === 404) {
        // Older server: no personal reminders and no error (ADR-33 §7).
        this.supported.set(false);
        this.mine.set(new Map());
        return;
      }
      if (error instanceof ApiFailure && error.status === 401)
        this.session.rejectSession(generation);
      // Anything else: the view keeps what it had; the next open retries.
      this.loadedFor = '';
    }
  }

  setValueText(valueText: string): void {
    this.applyField({ ...this.field(), valueText });
  }
  setUnit(unit: ReminderChoice): void {
    const field = this.field();
    // Choosing a unit with an empty number means „1“ of it (0 for minutes
    // would be „zur Fälligkeit“, an explicit choice).
    const valueText =
      unit !== 'none' && field.valueText.trim() === '' ? '1' : field.valueText;
    this.applyField({ ...field, valueText, unit });
  }
  private applyField(next: Omit<ReminderField, 'error'>): void {
    const parsed = parseReminderField(next);
    this.field.set({ ...next, error: parsed.ok ? null : parsed.error });
  }

  /** What saving would change for the entry being edited. */
  pendingChange(entryId: string): PersonalChange | { error: string } {
    const field = this.field();
    if (!this.baseline || this.baseline.entryId !== entryId) return undefined;
    const parsed = parseReminderField(field);
    if (!parsed.ok) return { error: parsed.error };
    const stored = this.baseline.mine;
    if (!parsed.before) return stored ? null : undefined;
    if (
      stored &&
      stored.before.value === parsed.before.value &&
      stored.before.unit === parsed.before.unit
    )
      return undefined;
    // A new span takes this device's zone (ADR-33, Entscheidung 5 b).
    return { before: parsed.before, zone: deviceTimeZone() };
  }

  /** The stored own reminder of an entry (also while its due is gone). */
  of(entryId: string): RemindBefore | undefined {
    return this.mine().get(entryId)?.before;
  }

  /**
   * ADR-33 §7: the edit first (content incl. `remind`, precondition), then –
   * only if changed – the personal reminder. When that second step fails
   * the editor opens again on the saved entry with the intended value and
   * „erneut versuchen“; `PUT`/`DELETE` are idempotent, nothing retries on
   * its own (ADR-18).
   */
  async saveEdit(): Promise<void> {
    // #271: one save at a time; a second submit, Back or Escape during a
    // personal-only save must not send the PUT/DELETE twice.
    if (this.saving()) return;
    const draft = this.session.draft();
    if (draft?.kind !== 'edit' || draft.type !== 'item') {
      await this.session.saveDraft();
      return;
    }
    const entryId = draft.entryId;
    const change = this.pendingChange(entryId);
    if (change && 'error' in change) {
      this.fieldNotice.set('');
      this.session.writeMessage.set(`Nicht gespeichert. ${change.error}`);
      return;
    }
    if (change !== undefined && change !== null && !draft.content.due) {
      this.session.writeMessage.set(
        'Nicht gespeichert. Eine Erinnerung braucht eine Fälligkeit.',
      );
      return;
    }
    const generation = this.session.sessionGeneration();
    const stream = this.session.selected();
    const field = this.field();
    if (change !== undefined && !this.session.draftContentChanged()) {
      // Only the personal reminder changed: no content write at all.
      if (!this.session.canSendNow()) return;
      if (await this.sendPersonal(stream, entryId, change, generation)) {
        this.session.discardDraft();
        this.session.writeMessage.set('Gespeichert.');
      }
      return;
    }
    this.saving.set(true);
    try {
      await this.session.saveDraft();
    } finally {
      this.saving.set(false);
    }
    if (change === undefined) return;
    if (
      generation !== this.session.sessionGeneration() ||
      stream !== this.session.selected() ||
      this.session.draft() ||
      this.session.uncertain() ||
      this.session.needsReview()
    )
      return;
    if (await this.sendPersonal(stream, entryId, change, generation)) return;
    if (generation !== this.session.sessionGeneration()) return;
    // Reopen on the saved entry with the intended personal value.
    const saved = this.session.entries().find((e) => e.entryId === entryId);
    if (!saved) return;
    this.reopen = { entryId, field };
    this.session.beginEdit(saved);
    this.session.writeMessage.set(NOT_SAVED);
  }

  private async sendPersonal(
    stream: string,
    entryId: string,
    change: Mine | null,
    generation: number,
  ): Promise<boolean> {
    this.saving.set(true);
    try {
      if (change === null)
        await this.api.deletePersonalReminder(stream, entryId);
      else {
        const answer = await this.api.putPersonalReminder(
          stream,
          entryId,
          change,
        );
        if (!isPersonalReminderResponse(answer)) throw new Error('Unexpected');
      }
      if (generation !== this.session.sessionGeneration()) return false;
      const next = new Map(this.mine());
      if (change === null) next.delete(entryId);
      else next.set(entryId, change);
      if (stream === this.streamId) this.mine.set(next);
      if (this.baseline?.entryId === entryId)
        this.baseline = { entryId, mine: change ?? undefined };
      void this.load();
      return true;
    } catch (error) {
      if (generation !== this.session.sessionGeneration()) return false;
      if (error instanceof ApiFailure && error.status === 401) {
        this.session.rejectSession(generation);
        return false;
      }
      this.session.writeMessage.set(NOT_SAVED);
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
