import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { SessionState } from './session-state';

/**
 * A mode inside the open stream that the back button closes first (#199):
 * the selection and the stream search each get one history entry.
 */
export type NavLayer = 'selection' | 'search';

interface OpenLayer {
  readonly kind: NavLayer;
  close: () => void;
}

const LOCKED_NOTICE =
  'Zurück erst möglich, wenn Entwurf und Speicherung abgeschlossen sind.';

/** #262: an entry to show after its stream opened (notification tap). */
export interface EntryHandoff {
  readonly streamId: string;
  readonly entryId: string;
}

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
 *
 * Selection and search are layers on top of the stream (#199): opening one
 * pushes one history entry, back (browser/phone or header) closes only the
 * newest layer, and closing it in the UI (button, Escape) removes its entry
 * again with a guarded `history.back()` whose popstate is ignored.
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
  /** #262: entry of a tapped reminder, taken over by the stream view. */
  readonly entryHandoff = signal<EntryHandoff | null>(null);
  private pushed = false;
  private decided = false;
  /** Open layers, oldest first; each owns one history entry. */
  private layers: OpenLayer[] = [];
  /** Popstates caused by our own `history.back()` of a closed layer. */
  private ignoredPops = 0;
  /** Layer entries to push once those own popstates have arrived. */
  private deferredPushes = 0;

  // Positions belong only to this document lifetime; old/reloaded entries
  // must never be mistaken for a known restoration target. No entry ledger.
  private readonly historyScope = crypto.randomUUID();
  private position: number | null = 0;

  private composer: (() => HTMLTextAreaElement | null) | null = null;

  /** The view owns its field; navigation never queries global editor DOM. */
  registerComposer(active: () => HTMLTextAreaElement | null): () => void {
    this.composer = active;
    return () => {
      if (this.composer === active) this.composer = null;
    };
  }

  /** Pointer focus must not leave the field before the header click runs. */
  preserveComposerFocus(event: PointerEvent): void {
    if (this.composer?.()) event.preventDefault();
  }

  private blurComposer(): boolean {
    const field = this.composer?.();
    if (!field) return false;
    field.blur();
    return true;
  }

  constructor() {
    // A reload keeps the old history entry; forget it so the list is the base.
    history.replaceState(this.historyState('list'), '');
    const onPop = (event: PopStateEvent) => {
      const previous = this.position;
      const state: unknown = event.state;
      this.position =
        typeof state === 'object' &&
        state !== null &&
        'dreamStreamScope' in state &&
        state.dreamStreamScope === this.historyScope &&
        'dreamStreamPosition' in state &&
        typeof state.dreamStreamPosition === 'number' &&
        Number.isSafeInteger(state.dreamStreamPosition)
          ? state.dreamStreamPosition
          : null;
      if (this.ignoredPops > 0) {
        this.ignoredPops--;
        if (!this.ignoredPops) this.flushDeferredPushes();
        return;
      }
      if (this.view() !== 'stream') return;
      if (this.blurComposer()) {
        // Only undo a known backwards traversal: the entry we just left is
        // a real forward target. Forward (including the newest retained layer)
        // just blurs; go(1) there may do nothing and poison the next real Back.
        if (
          previous !== null &&
          this.position !== null &&
          this.position < previous
        ) {
          this.ignoredPops++;
          history.go(previous - this.position);
        }
        return;
      }
      const top = this.layers.pop();
      if (top) {
        // The browser already removed the layer's entry.
        top.close();
        return;
      }
      if (this.session.canSwitch()) {
        this.pushed = false;
        this.searchHandoff.set(null);
        this.view.set('list');
        this.notice.set('');
      } else {
        // Stay in the stream: restore the history entry the browser just popped.
        this.pushEntry('stream');
        this.notice.set(LOCKED_NOTICE);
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
        const entry = this.entryHandoff();
        if (entry && current && entry.streamId !== current)
          this.entryHandoff.set(null);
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
        this.resetLayers();
        this.view.set('list');
        // Never carry another account's search text or hit over.
        this.overviewQuery.set('');
        this.searchHandoff.set(null);
        this.entryHandoff.set(null);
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

  /**
   * #262 (ADR-33 §7): opens the stream of a tapped reminder and shows the
   * entry, with the same guards as a search jump (a draft or pending write
   * blocks it). A stream the account cannot see says so.
   */
  async openEntry(streamId: string, entryId: string): Promise<boolean> {
    if (!this.session.canSwitch() && this.session.selected() !== streamId) {
      this.notice.set(LOCKED_NOTICE);
      return false;
    }
    if (!this.session.streams().some((s) => s.streamId === streamId)) {
      this.notice.set('Eintrag nicht mehr verfügbar.');
      return false;
    }
    this.searchHandoff.set(null);
    this.entryHandoff.set({ streamId, entryId });
    if (this.session.selected() === streamId && this.view() === 'stream')
      return true;
    const opened = await this.openStream(streamId);
    if (!opened) this.entryHandoff.set(null);
    return opened;
  }

  /** Shows the already selected stream (after create). */
  show(): void {
    if (this.view() === 'stream') return;
    this.view.set('stream');
    if (!this.pushed) {
      this.pushEntry('stream');
      this.pushed = true;
    }
  }

  /**
   * The stream view opened a layer; `close` ends it when back is used. A
   * layer that is already open only gets the new callback (no new entry).
   */
  openLayer(kind: NavLayer, close: () => void): void {
    if (this.view() !== 'stream' || !this.pushed) return;
    const open = this.layers.find((layer) => layer.kind === kind);
    if (open) {
      open.close = close;
      return;
    }
    this.layers.push({ kind, close });
    // A pending own back would otherwise remove this new entry.
    if (this.ignoredPops > 0) this.deferredPushes++;
    else this.pushEntry('layer');
  }

  /** The stream view closed a layer itself (button, Escape, reset). */
  closeLayer(kind: NavLayer): void {
    const index = this.layers.findIndex((layer) => layer.kind === kind);
    if (index < 0) return;
    this.layers.splice(index, 1);
    this.dropLayerEntry();
  }

  /**
   * Header back button: closes the newest layer, else goes to the list
   * like the browser back button.
   */
  back(): boolean {
    if (this.view() === 'stream' && this.blurComposer()) return true;
    const top = this.view() === 'stream' ? this.layers.pop() : undefined;
    if (!top) return this.toList();
    this.dropLayerEntry();
    top.close();
    return true;
  }

  private historyState(kind: 'list' | 'stream' | 'layer') {
    return {
      dreamStream: kind,
      dreamStreamScope: this.historyScope,
      dreamStreamPosition: this.position,
    };
  }

  private pushEntry(kind: 'stream' | 'layer'): void {
    this.position = (this.position ?? 0) + 1;
    history.pushState(this.historyState(kind), '');
  }

  private dropLayerEntry(): void {
    if (this.deferredPushes > 0) {
      this.deferredPushes--;
      return;
    }
    this.ignoredPops++;
    history.back();
  }

  private flushDeferredPushes(): void {
    for (; this.deferredPushes > 0; this.deferredPushes--)
      this.pushEntry('layer');
  }

  private resetLayers(): void {
    this.layers = [];
    this.ignoredPops = 0;
    this.deferredPushes = 0;
  }

  /**
   * Back to the list (after deleting the open stream, or back without open
   * layers). Open layers are dropped together with the stream's entry.
   */
  toList(): boolean {
    if (!this.session.canSwitch()) {
      this.notice.set(LOCKED_NOTICE);
      return false;
    }
    this.notice.set('');
    this.searchHandoff.set(null);
    this.view.set('list');
    const entries =
      (this.pushed ? 1 : 0) + this.layers.length - this.deferredPushes;
    this.resetLayers();
    this.pushed = false;
    // Any popstate from here on arrives on the list and is ignored there.
    if (entries === 1) history.back();
    else if (entries > 1) history.go(-entries);
    return true;
  }
}
