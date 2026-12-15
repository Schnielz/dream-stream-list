import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { StreamIcon } from '@dream-stream/contracts';
import { SAVED_MESSAGE, SessionState } from './session-state';
import {
  type SharedContent,
  interpretShare,
  shareParamsFromSearch,
} from './share-target';
import { creationOrderLabels, sortedByActivity } from './stream-order';
import { StreamIconState } from './stream-icon-state';
import { StreamNav } from './stream-nav';

/**
 * Web Share Target, phase 1 (#216). Android opens `/share?title&text&url`
 * (manifest `share_target`, GET). The parameters are taken over once, the
 * address bar is cleaned with `history.replaceState`, and the shared content
 * waits here until the person picked a stream and confirmed. Nothing is
 * created before that.
 *
 * Phase 2 (images) cannot reuse this: files arrive as `POST multipart/form-data`,
 * and the Angular service worker (ngsw) has no hook for own `fetch` handlers,
 * so it needs an additional/custom service worker script and storage for the
 * received file. Not implemented here.
 */

export const SHARE_PATH = '/share';
/** Only the share payload (public page title/URL), never credentials. */
export const SHARE_STORAGE_KEY = 'dream-stream-share';

export type ShareState =
  | { readonly kind: 'empty' }
  | { readonly kind: 'edit' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly streamId: string; readonly name: string }
  | { readonly kind: 'problem'; readonly streamId: string };

export interface ShareStreamChoice {
  readonly streamId: string;
  readonly label: string;
  /** ADR-38 §4: the stream's icon, if any (shared across members). */
  readonly icon: StreamIcon | undefined;
  /** ADR-38 §7: the icon's own image URL (thumb/blob), if any. */
  readonly imageUrl: string | null;
}

@Injectable({ providedIn: 'root' })
export class ShareHandoff {
  private readonly session = inject(SessionState);
  private readonly nav = inject(StreamNav);
  private readonly streamIconState = inject(StreamIconState);
  /** What was shared; null once handed to a draft or dismissed. */
  readonly content = signal<SharedContent | null>(null);
  /** The editable entry text (starts as the suggestion). */
  readonly text = signal('');
  readonly state = signal<ShareState | null>(null);
  /** Result message for the live region. */
  readonly message = signal('');
  private readonly chosen = signal('');
  /** Account the visible share was shown/adopted under; none while logged out. */
  private owner: string | undefined;

  readonly visible = computed(() => this.state() !== null);
  readonly choices = computed<ShareStreamChoice[]>(() => {
    const streams = this.session.streams();
    // #283 part 1: same overview order; labels still follow creation order.
    const labels = creationOrderLabels(streams);
    const icons = this.streamIconState.icons();
    return sortedByActivity(streams).map((stream) => ({
      streamId: stream.streamId,
      label: labels.get(stream.streamId) ?? stream.name,
      icon: icons.get(stream.streamId),
      imageUrl: this.streamIconState.iconImageUrl(stream.streamId),
    }));
  });
  /** Picked stream; with exactly one stream it is the only sensible target. */
  readonly target = computed(() => {
    const choices = this.choices();
    const chosen = this.chosen();
    if (choices.some((choice) => choice.streamId === chosen)) return chosen;
    return choices.length === 1 ? (choices[0]?.streamId ?? '') : '';
  });
  /** Why confirming is impossible right now; '' when it is possible. */
  readonly blocker = computed(() => {
    const session = this.session;
    if (session.online() && session.outbox.count() > 0)
      return 'Wartende Änderungen werden zuerst gesendet. Danach kann der Eintrag angelegt werden.';
    if (!session.online() || session.queueMode())
      return 'Offline: Der Eintrag wird nicht angelegt. Der geteilte Inhalt bleibt erhalten, bis die Verbindung wieder da ist.';
    if (session.offlineSince() || session.offlineUnconfirmed())
      return 'Anmeldung nicht geprüft: Erst mit dem Server verbinden, dann speichern.';
    if (!session.canSwitch())
      return 'Es gibt noch einen ungespeicherten Entwurf. Erst diesen abschließen.';
    return '';
  });
  readonly canConfirm = computed(
    () =>
      this.state()?.kind === 'edit' &&
      !!this.target() &&
      !!this.text().trim() &&
      !this.blocker(),
  );

  constructor() {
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
          this.chosen.set('');
          if (this.owner !== undefined && this.owner !== current) {
            this.owner = undefined;
            this.reset();
          } else {
            const kind = this.state()?.kind;
            if (kind === 'saved' || kind === 'problem' || kind === 'saving')
              this.reset();
          }
        }
        if (this.owner === undefined && current !== undefined && this.visible())
          this.owner = current;
      });
    });
  }

  /** Takes over `/share?…` once and removes it from the address bar. */
  private take(): void {
    const path = window.location.pathname;
    if (path === SHARE_PATH || path === `${SHARE_PATH}/`) {
      const content = interpretShare(
        shareParamsFromSearch(window.location.search),
      );
      window.history.replaceState(window.history.state, '', '/');
      this.begin(content);
      this.store(content);
      return;
    }
    this.restore();
  }

  private begin(content: SharedContent | null): void {
    this.content.set(content);
    this.text.set(content?.text ?? '');
    this.chosen.set('');
    this.message.set('');
    this.state.set(content ? { kind: 'edit' } : { kind: 'empty' });
  }

  private store(content: SharedContent | null): void {
    try {
      sessionStorage.setItem(SHARE_STORAGE_KEY, JSON.stringify(content));
    } catch {
      // Memory only: a reload then loses the share, nothing else.
    }
  }

  private restore(): void {
    try {
      const raw = sessionStorage.getItem(SHARE_STORAGE_KEY);
      if (raw === null) return;
      const value: unknown = JSON.parse(raw);
      if (value === null) return this.begin(null);
      if (
        typeof value === 'object' &&
        typeof (value as SharedContent).text === 'string' &&
        (value as SharedContent).text.trim()
      )
        this.begin({
          url:
            typeof (value as SharedContent).url === 'string'
              ? (value as SharedContent).url
              : null,
          text: (value as SharedContent).text,
          truncated: !!(value as SharedContent).truncated,
        });
      else this.forget();
    } catch {
      this.forget();
    }
  }

  private forget(): void {
    try {
      sessionStorage.removeItem(SHARE_STORAGE_KEY);
    } catch {
      // Nothing stored.
    }
  }

  private reset(): void {
    this.forget();
    this.content.set(null);
    this.text.set('');
    this.chosen.set('');
    this.message.set('');
    this.state.set(null);
  }

  choose(streamId: string): void {
    if (this.state()?.kind === 'edit') this.chosen.set(streamId);
  }

  setText(text: string): void {
    if (this.state()?.kind === 'edit') this.text.set(text);
  }

  /** Cancel / close: back to the normal app, nothing is created. */
  dismiss(): void {
    if (this.state()?.kind === 'saving') return;
    this.reset();
  }

  /** Shows the stream the entry went to (or the draft was kept in). */
  openTarget(): void {
    const state = this.state();
    if (state?.kind !== 'saved' && state?.kind !== 'problem') return;
    if (this.session.selected() === state.streamId) this.nav.show();
    this.reset();
  }

  /**
   * Creates the entry through the normal create path (server confirmation
   * before „gespeichert“). Answers that arrive after logout, an account
   * switch or a 401 are discarded (session generation).
   */
  async confirm(): Promise<void> {
    if (!this.canConfirm()) return;
    const streamId = this.target();
    const label =
      this.choices().find((choice) => choice.streamId === streamId)?.label ??
      '';
    const text = this.text();
    const generation = this.session.sessionGeneration();
    const accountId = this.session.account()?.accountId;
    const current = () =>
      generation === this.session.sessionGeneration() &&
      accountId === this.session.account()?.accountId;
    this.state.set({ kind: 'saving' });
    this.message.set('Speichern …');
    try {
      await this.session.select(streamId);
      if (!current()) return;
      if (this.session.selected() !== streamId || !this.session.ready()) {
        this.fail(
          'Der Stream konnte nicht geladen werden. Nichts wurde angelegt.',
        );
        return;
      }
      this.session.beginCreate('item');
      if (!this.session.draft()) {
        this.fail('Es gibt noch einen offenen Vorgang. Nichts wurde angelegt.');
        return;
      }
      this.session.setDraftText(text);
      // From here on the session owns the text (draft, 401 stash, unclear
      // result handling); the share must not be offered a second time.
      this.forget();
      await this.session.saveDraft();
      if (!current()) return;
      this.settle(streamId, label);
    } catch {
      if (current())
        this.fail(
          'Unerwarteter Fehler. Bitte im Stream prüfen, ob der Eintrag angelegt wurde.',
        );
    }
  }

  private settle(streamId: string, label: string): void {
    const session = this.session;
    if (session.writeMessage() === SAVED_MESSAGE && !session.draft()) {
      this.state.set({ kind: 'saved', streamId, name: label });
      this.message.set(`Gespeichert in „${label}“ – vom Server bestätigt.`);
      this.content.set(null);
      return;
    }
    this.content.set(null);
    this.state.set({ kind: 'problem', streamId });
    if (session.uncertain())
      this.message.set(
        'Ausgang unklar. Nicht erneut senden: Im Stream das Ergebnis klären; der Text bleibt dort als Entwurf erhalten.',
      );
    else if (session.draft())
      this.message.set(
        `Nicht gespeichert. ${session.writeMessage()} Der Text bleibt im Stream als Entwurf erhalten.`,
      );
    // Unclear answer already handed to the queue (ADR-24 §3).
    else this.message.set(session.writeMessage());
  }

  /** Nothing was created: back to editing with the reason. */
  private fail(message: string): void {
    this.state.set({ kind: 'edit' });
    this.message.set(message);
  }
}
