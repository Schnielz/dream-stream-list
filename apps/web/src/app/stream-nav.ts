import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/**
 * A mode inside the open stream that the back button closes first (#199):
 * the selection and the stream search each get one history entry. #271: the
 * edit dialog lies above them; the settings dialog is the only layer that
 * also exists outside an open stream (list, share view).
 */
export type NavLayer =
  | 'selection'
  | 'search'
  | 'edit'
  | 'settings'
  | 'picker'
  | 'image'
  /** #273: the „Verschieben“ dialog on top of the selection. */
  | 'transfer'
  /** #389: „Was ist neu?“, may open by itself. */
  | 'release-notes';

/** Layers that may also open on the stream list (no stream entry below). */
const ANY_VIEW_LAYERS: ReadonlySet<NavLayer> = new Set([
  'settings',
  'release-notes',
]);

/** Events that give the page a user activation (HTML spec). */
const ACTIVATION_EVENTS = [
  'keydown',
  'mousedown',
  'pointerdown',
  'pointerup',
  'touchend',
  'click',
] as const;

/**
 * Whether the page has a transient user activation right now. Browsers
 * without `navigator.userActivation` count as activated (nothing to repair).
 */
function hasUserActivation(): boolean {
  const activation = (
    navigator as Navigator & {
      readonly userActivation?: { readonly isActive: boolean };
    }
  ).userActivation;
  return activation ? activation.isActive : true;
}

/** The parts of `CloseWatcher` used here (Chrome 120+, not in all libs). */
interface CloseWatcherLike {
  onclose: ((event: Event) => void) | null;
  destroy(): void;
}
type CloseWatcherConstructor = new () => CloseWatcherLike;

/** `CloseWatcher` where the browser has it, else null (feature detection). */
function closeWatcherClass(): CloseWatcherConstructor | null {
  const candidate = (window as Window & { CloseWatcher?: unknown })
    .CloseWatcher;
  return typeof candidate === 'function'
    ? (candidate as CloseWatcherConstructor)
    : null;
}

interface OpenLayer {
  readonly kind: NavLayer;
  close: () => void;
}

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
  private readonly i18n = inject(I18n);
  private readonly session = inject(SessionState);
  readonly view = signal<'list' | 'stream'>('list');
  readonly notice = noticeSignal(this.i18n);
  /** Overview search text; kept while a stream is open so Back shows it again. */
  readonly overviewQuery = signal('');
  /**
   * #307: the folder currently entered on the list (`null` at the top
   * level). Opening a stream from inside a folder keeps this set, so
   * leaving the stream (Back, header, deletion) returns into the same
   * folder; its own history entry sits below the stream's.
   */
  readonly currentFolderId = signal<string | null>(null);
  private folderPushed = false;
  /**
   * ADR-40 (#284): the list shows the archive. Like a folder it has its own
   * history entry below any stream opened from it.
   */
  readonly archiveOpen = signal(false);
  private archivePushed = false;
  /**
   * A content hit from the overview (#179) waiting for the open stream: the
   * stream editor takes it over into its own search and hit navigation.
   */
  readonly searchHandoff = signal<SearchHandoff | null>(null);
  /** #262: entry of a tapped reminder, taken over by the stream view. */
  readonly entryHandoff = signal<EntryHandoff | null>(null);
  private pushed = false;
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
  /**
   * #271 AC 4: the stream entry was pushed without a user gesture (reload,
   * start link, notification tap). Chrome skips the entry below such a push
   * on Back and the app closes; the first gesture re-anchors the list.
   */
  private unanchored = false;
  /**
   * #271 AC 4: until that first gesture a close watcher takes the phone's
   * Back (a close request needs no history entry): it shows the list
   * instead of leaving the app. Browsers without `CloseWatcher` keep the
   * re-anchor only (Back before any tap may still leave there).
   */
  private closeWatcher: CloseWatcherLike | null = null;
  private readonly onActivation = () => {
    if (!hasUserActivation()) return;
    // A dialog that opened by itself (#389) owns the newest entry and there
    // is nothing to re-anchor below it: wait for a gesture after it closed.
    if (this.layers.length) return;
    this.stopAnchorWatch();
    this.reanchor();
  };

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
      if (this.view() === 'stream' && this.blurComposer()) {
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
      if (this.view() === 'list') {
        // #307: back out of an entered folder to the top level.
        if (this.currentFolderId()) {
          this.currentFolderId.set(null);
          this.folderPushed = false;
        } else if (this.archiveOpen()) {
          this.archiveOpen.set(false);
          this.archivePushed = false;
        }
        return;
      }
      if (this.view() !== 'stream') return;
      if (this.session.canSwitch()) {
        this.pushed = false;
        this.stopAnchorWatch();
        this.searchHandoff.set(null);
        this.view.set('list');
        this.notice.set('');
      } else {
        // Stay in the stream: restore the history entry the browser just popped.
        this.pushEntry('stream');
        this.notice.set(this.i18n.t('streams.nav.lockedNotice'));
      }
    };
    window.addEventListener('popstate', onPop);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('popstate', onPop);
      this.stopAnchorWatch();
    });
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
        // ADR-44: the open stream is gone (deleted, left, removed): back to
        // the overview. A reconnect clears the selection only for a moment.
        if (
          !current &&
          this.view() === 'stream' &&
          this.session.account() &&
          !this.session.reconnecting()
        )
          this.toList();
      });
    });
    effect(() => {
      // The refusal notice is only valid while the lock lasts.
      if (this.session.canSwitch()) this.notice.set('');
    });
    effect(() => {
      // ADR-44: the app starts on the list; only direct jumps open a stream.
      if (!this.session.account()) {
        // A reconnect re-checks the session; keep the open stream view.
        if (this.session.reconnecting()) return;
        this.pushed = false;
        this.stopAnchorWatch();
        this.resetLayers();
        this.view.set('list');
        this.currentFolderId.set(null);
        this.folderPushed = false;
        this.archiveOpen.set(false);
        this.archivePushed = false;
        // Never carry another account's search text or hit over.
        this.overviewQuery.set('');
        this.searchHandoff.set(null);
        this.entryHandoff.set(null);
      }
    });
  }

  /** Opens a stream from the list; false if switching is currently locked. */
  async open(streamId: string): Promise<boolean> {
    // The selected stream may hold the draft that locks switching.
    if (!this.session.canSwitch() && this.session.selected() !== streamId)
      return false;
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
      this.notice.set(this.i18n.t('streams.nav.lockedNotice'));
      return false;
    }
    if (!this.session.streams().some((s) => s.streamId === streamId)) {
      this.notice.set(this.i18n.t('streams.nav.entryGone'));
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
      if (!hasUserActivation()) this.watchAnchor();
    }
  }

  private watchAnchor(): void {
    if (this.unanchored) return;
    this.unanchored = true;
    for (const type of ACTIVATION_EVENTS)
      window.addEventListener(type, this.onActivation, true);
    this.watchClose();
  }

  private stopAnchorWatch(): void {
    this.unanchored = false;
    for (const type of ACTIVATION_EVENTS)
      window.removeEventListener(type, this.onActivation, true);
    this.stopCloseWatch();
  }

  private watchClose(): void {
    const Watcher = closeWatcherClass();
    if (!Watcher || this.closeWatcher) return;
    const watcher = new Watcher();
    watcher.onclose = () => {
      if (this.closeWatcher !== watcher) return;
      this.closeWatcher = null;
      this.closeBeforeGesture();
    };
    this.closeWatcher = watcher;
  }

  private stopCloseWatch(): void {
    const watcher = this.closeWatcher;
    this.closeWatcher = null;
    watcher?.destroy();
  }

  /**
   * Back (close request) before the first gesture: like the header back –
   * to the list, dropping the stream's entry. Refused while switching is
   * locked; then the next close request is watched again.
   */
  private closeBeforeGesture(): void {
    if (!this.unanchored || this.view() !== 'stream') return;
    if (this.toList()) return;
    this.watchClose();
  }

  /**
   * With the first gesture: the stream's entry becomes a list entry and the
   * stream gets a new one, pushed with activation, so Back stops on the
   * list. Skipped when layers or own traversals are in flight (their entries
   * were already pushed by gestures).
   */
  private reanchor(): void {
    if (
      this.view() !== 'stream' ||
      !this.pushed ||
      this.layers.length ||
      this.ignoredPops ||
      this.deferredPushes
    )
      return;
    history.replaceState(this.historyState('list'), '');
    this.pushEntry('stream');
  }

  /**
   * The stream view opened a layer; `close` ends it when back is used. A
   * layer that is already open only gets the new callback (no new entry).
   */
  openLayer(kind: NavLayer, close: () => void): void {
    if (
      !ANY_VIEW_LAYERS.has(kind) &&
      (this.view() !== 'stream' || !this.pushed)
    )
      return;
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
   * #307: enters a folder on the list (no-op if a stream is open or the
   * same folder is already entered). Pushes one history entry, below any
   * stream opened afterwards, so Back/the header return to the top level.
   */
  enterFolder(folderId: string): void {
    if (this.view() !== 'list' || this.currentFolderId() === folderId) return;
    this.currentFolderId.set(folderId);
    this.folderPushed = true;
    this.pushEntry('layer');
  }

  /** Leaves the entered folder for the top level (header „←“, deletion). */
  exitFolder(): void {
    if (!this.currentFolderId()) return;
    this.currentFolderId.set(null);
    if (this.folderPushed) {
      this.folderPushed = false;
      this.ignoredPops++;
      history.back();
    }
  }

  /** ADR-40: shows the archive (top level of the list only). */
  enterArchive(): void {
    if (this.view() !== 'list' || this.currentFolderId() || this.archiveOpen())
      return;
    this.archiveOpen.set(true);
    this.archivePushed = true;
    this.pushEntry('layer');
  }

  /** Switches the archive filter off again. */
  exitArchive(): void {
    if (!this.archiveOpen()) return;
    this.archiveOpen.set(false);
    if (this.archivePushed) {
      this.archivePushed = false;
      this.ignoredPops++;
      history.back();
    }
  }

  /**
   * Back to the list (after deleting the open stream, or back without open
   * layers). Open layers are dropped together with the stream's entry.
   */
  toList(): boolean {
    if (!this.session.canSwitch()) {
      this.notice.set(this.i18n.t('streams.nav.lockedNotice'));
      return false;
    }
    this.notice.set('');
    this.searchHandoff.set(null);
    this.view.set('list');
    this.stopAnchorWatch();
    const entries =
      (this.pushed ? 1 : 0) + this.layers.length - this.deferredPushes;
    // The traversal below ends in one popstate on the list: it is our own
    // and must not leave the entered folder or the archive.
    const pending = this.ignoredPops + (entries > 0 ? 1 : 0);
    this.resetLayers();
    this.ignoredPops = pending;
    this.pushed = false;
    if (entries === 1) history.back();
    else if (entries > 1) history.go(-entries);
    return true;
  }
}
