import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { SessionState } from './session-state';

export interface SearchHandoff {
  readonly streamId: string;
  readonly entryId: string;
  readonly query: string;
}

/**
 * Which screen is shown: the searchable list of streams or one open stream.
 * The browser/phone back button leaves an open stream and returns to the
 * list, like a chat list. Leaving is refused while a draft, a pending or
 * unclear write or an unreviewed rejection exists (same gate as switching).
 */
@Injectable({ providedIn: 'root' })
export class StreamNav {
  private readonly session = inject(SessionState);
  readonly view = signal<'list' | 'stream'>('list');
  readonly notice = signal('');
  /** Overview search text; kept while a stream is open so Back shows it again. */
  readonly overviewQuery = signal('');
  /**
   * A content hit from the overview (#179) waiting for the open stream: the
   * stream editor takes it over into its own search and hit navigation.
   */
  readonly searchHandoff = signal<SearchHandoff | null>(null);
  private pushed = false;
  private decided = false;

  constructor() {
    // A reload keeps the old history entry; forget it so the list is the base.
    history.replaceState(null, '');
    const onPop = () => {
      if (this.view() !== 'stream') return;
      if (this.session.canSwitch()) {
        this.pushed = false;
        this.searchHandoff.set(null);
        this.view.set('list');
        this.notice.set('');
      } else {
        // Stay in the stream: restore the history entry the browser just popped.
        history.pushState({ dreamStream: 'stream' }, '');
        this.notice.set(
          'Zurück erst möglich, wenn Entwurf und Speicherung abgeschlossen sind.',
        );
      }
    };
    window.addEventListener('popstate', onPop);
    inject(DestroyRef).onDestroy(() =>
      window.removeEventListener('popstate', onPop),
    );
    // A handoff only belongs to its target stream: selecting another stream
    // (picker, deletion) forgets it so it can never apply later.
    let selected = this.session.selected();
    effect(() => {
      const current = this.session.selected();
      untracked(() => {
        if (current === selected) return;
        selected = current;
        const handoff = this.searchHandoff();
        if (handoff && current && handoff.streamId !== current)
          this.searchHandoff.set(null);
      });
    });
    effect(() => {
      // The refusal notice is only valid while the lock lasts.
      if (this.session.canSwitch()) this.notice.set('');
    });
    effect(() => {
      const account = this.session.account();
      const streams = this.session.streams();
      if (!account) {
        // A reconnect re-checks the session; keep the open stream view.
        if (this.session.reconnecting()) return;
        this.decided = false;
        this.pushed = false;
        this.view.set('list');
        // Never carry another account's search text or hit over.
        this.overviewQuery.set('');
        this.searchHandoff.set(null);
        return;
      }
      if (!this.decided && streams.length) {
        this.decided = true;
        // Nothing to choose from with a single stream: open it directly.
        if (streams.length === 1) this.show();
      }
    });
  }

  /** Opens a stream from the list; false if switching is currently locked. */
  async open(streamId: string): Promise<boolean> {
    if (!this.session.canSwitch()) return false;
    // A normal open never takes over an old, unused search hit.
    this.searchHandoff.set(null);
    return this.openStream(streamId);
  }

  private async openStream(streamId: string): Promise<boolean> {
    this.notice.set('');
    await this.session.select(streamId);
    if (this.session.selected() !== streamId) return false;
    this.show();
    return true;
  }

  /**
   * Opens the stream of a content hit and hands the query and entry to the
   * stream's own search; false (and no handoff) if switching is locked.
   */
  async openSearchHit(
    streamId: string,
    entryId: string,
    query: string,
  ): Promise<boolean> {
    if (!this.session.canSwitch()) return false;
    this.searchHandoff.set({ streamId, entryId, query });
    const opened = await this.openStream(streamId);
    if (!opened) this.searchHandoff.set(null);
    return opened;
  }

  /** Shows the already selected stream (after create). */
  show(): void {
    if (this.view() === 'stream') return;
    this.view.set('stream');
    if (!this.pushed) {
      history.pushState({ dreamStream: 'stream' }, '');
      this.pushed = true;
    }
  }

  /** Back to the list (button or after deleting the open stream). */
  toList(): boolean {
    if (!this.session.canSwitch()) {
      this.notice.set(
        'Zurück erst möglich, wenn Entwurf und Speicherung abgeschlossen sind.',
      );
      return false;
    }
    this.notice.set('');
    this.searchHandoff.set(null);
    this.view.set('list');
    if (this.pushed) {
      this.pushed = false;
      history.back();
    }
    return true;
  }
}
