import { DestroyRef, Injectable, effect, inject, signal } from '@angular/core';
import { SessionState } from './session-state';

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
  private pushed = false;
  private decided = false;

  constructor() {
    // A reload keeps the old history entry; forget it so the list is the base.
    history.replaceState(null, '');
    const onPop = () => {
      if (this.view() !== 'stream') return;
      if (this.session.canSwitch()) {
        this.pushed = false;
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
    this.notice.set('');
    await this.session.select(streamId);
    if (this.session.selected() !== streamId) return false;
    this.show();
    return true;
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
    this.view.set('list');
    if (this.pushed) {
      this.pushed = false;
      history.back();
    }
    return true;
  }
}
