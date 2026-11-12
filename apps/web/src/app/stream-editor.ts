import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { Entry } from '@dream-stream/contracts';
import type { OutboxItem } from './offline-cache';
import { SAVED_MESSAGE, SessionState } from './session-state';
import { StreamNav } from './stream-nav';
import { moveEntries, searchStream } from './stream-interaction';
import { LinkPreviewCard } from './link-preview-card';
import { entryLinks, type EntryLink } from './links';

@Component({
  selector: 'app-stream-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, NgTemplateOutlet, LinkPreviewCard],
  templateUrl: './stream-editor.html',
  styleUrls: ['./stream-editor.css', './stream-editor-form.css'],
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(document:pointerdown)': 'outsideMenu($event)',
    '(window:resize)': 'closeMenu(false)',
    '(window:scroll)': 'onWindowScroll()',
  },
})
export class StreamEditor {
  protected readonly state = inject(SessionState);
  private readonly nav = inject(StreamNav);
  protected readonly savedMessage = SAVED_MESSAGE;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** ADR-25: without a confirmed connection only the link chips show. */
  protected readonly previewsOffline = computed(
    () =>
      !this.state.online() ||
      this.state.offlineUnconfirmed() ||
      !!this.state.offlineSince(),
  );
  /**
   * Link whose preview the composer shows: at once after paste or drop,
   * after 2 s of no typing otherwise (Nils, 11.11.2026).
   */
  private readonly composerPreviewHref = signal<string | null>(null);
  private composerPreviewTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly composerPreview = computed<EntryLink | null>(() => {
    const draft = this.state.draft();
    const href = this.composerPreviewHref();
    if (!href || draft?.kind !== 'create' || draft.type !== 'item') return null;
    return (
      entryLinks(draft.content.text).find((link) => link.href === href) ?? null
    );
  });
  private readonly scroll = viewChild<ElementRef<HTMLElement>>('scroll');
  private readonly editor =
    viewChild<ElementRef<HTMLTextAreaElement>>('editor');
  private readonly dialog =
    viewChild<ElementRef<HTMLDialogElement>>('detailsDialog');
  protected readonly searchInput =
    viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly searchToggle =
    viewChild<ElementRef<HTMLButtonElement>>('searchToggle');
  private readonly nextHitButton =
    viewChild<ElementRef<HTMLButtonElement>>('nextHit');
  protected readonly emptyComposerType = signal<'item' | 'heading'>('item');
  protected readonly composerType = computed(
    () => this.state.draft()?.type ?? this.emptyComposerType(),
  );
  protected readonly searchOpen = signal(false);
  protected readonly query = signal('');
  protected readonly hit = signal(0);
  protected readonly results = computed(() =>
    searchStream(this.state.entries(), this.query()),
  );
  protected readonly activeHit = computed(() =>
    Math.min(this.hit(), Math.max(0, this.results().hits.length - 1)),
  );
  protected readonly menuId = signal<string | null>(null);
  protected readonly menuPosition = signal({ left: 0, top: 0 });
  private menuTrigger: HTMLElement | null = null;
  private menuScrollTop = 0;
  private menuWindowScroll = { x: 0, y: 0 };
  private menuMain: HTMLElement | null = null;
  private menuMainScroll = { x: 0, y: 0 };
  protected toggleMenu(id: string, event: Event): void {
    if (this.menuId() === id) {
      this.closeMenu(true);
      return;
    }
    if (!(event.currentTarget instanceof HTMLElement)) return;
    this.menuTrigger = event.currentTarget;
    this.menuScrollTop = this.scroll()?.nativeElement.scrollTop ?? 0;
    this.menuWindowScroll = { x: window.scrollX, y: window.scrollY };
    this.menuMain = this.menuTrigger.closest('main');
    this.menuMainScroll = {
      x: this.menuMain?.scrollLeft ?? 0,
      y: this.menuMain?.scrollTop ?? 0,
    };
    const rect = this.menuTrigger.getBoundingClientRect();
    this.menuPosition.set({
      left: Math.max(8, Math.min(rect.right - 175, window.innerWidth - 183)),
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 192)),
    });
    this.menuId.set(id);
    setTimeout(() => {
      if (this.menuId() === id)
        this.row(id)
          ?.querySelector<HTMLButtonElement>(
            '.entry-actions button:not(:disabled)',
          )
          ?.focus({ preventScroll: true });
    });
  }
  protected closeMenu(restore: boolean): void {
    if (!this.menuId()) return;
    this.menuId.set(null);
    if (restore) this.menuTrigger?.focus({ preventScroll: true });
  }
  private outsideEditSave = false;
  protected outsideMenu(event: PointerEvent): void {
    if (
      event.target instanceof Element &&
      !event.target.closest('.entry-actions, .menu-trigger')
    )
      this.closeMenu(false);
    const editForm = this.host.nativeElement.querySelector('.inline-edit');
    if (
      this.state.draft()?.kind === 'edit' &&
      editForm &&
      event.target instanceof Node &&
      !editForm.contains(event.target)
    ) {
      this.outsideEditSave = true;
      void this.state.saveDraft();
    }
  }
  protected editFocusIn(): void {
    this.outsideEditSave = false;
  }
  protected editFocusOut(event: FocusEvent): void {
    if (
      this.state.draft()?.kind === 'edit' &&
      !(this.state.saving() && !event.relatedTarget) &&
      event.currentTarget instanceof HTMLElement &&
      !(
        event.relatedTarget instanceof Node &&
        event.currentTarget.contains(event.relatedTarget)
      )
    ) {
      this.outsideEditSave = true;
      void this.state.saveDraft();
    }
  }
  protected readonly selecting = signal(false);
  protected readonly selection = signal<Set<string>>(new Set());
  protected readonly detailsId = signal<string | null>(null);
  protected readonly details = computed(() =>
    this.state.entries().find((e) => e.entryId === this.detailsId()),
  );
  protected readonly orphanedDraft = computed(() => {
    const draft = this.state.draft();
    return draft?.kind === 'edit' &&
      !this.state.entries().some((entry) => entry.entryId === draft.entryId)
      ? draft
      : null;
  });
  protected readonly blocked = computed(
    () =>
      !this.state.ready() ||
      this.state.saving() ||
      !!this.state.uncertain() ||
      !!this.state.draft() ||
      !!this.state.actionDraft() ||
      this.state.needsReview(),
  );
  /**
   * Composer states that really forbid typing. Saving and reloading are
   * transient: the field stays enabled (typing is refused in
   * composerBeforeInput) so it keeps focus and the phone keyboard stays open.
   */
  protected readonly composerDisabled = computed(() =>
    this.state.draft()
      ? !!this.state.uncertain()
      : !!this.state.uncertain() ||
        !!this.state.actionDraft() ||
        this.state.needsReview(),
  );
  /** The composer can take a new entry: live data or the offline queue. */
  protected readonly composerReady = computed(
    () =>
      this.state.ready() || (this.state.queueMode() && this.state.canQueue()),
  );
  protected readonly composerBusy = computed(
    () => this.state.saving() || !this.composerReady(),
  );
  /** Like `blocked()`, but a queueable offline view still accepts input. */
  protected readonly composerBlocked = computed(
    () =>
      !this.composerReady() ||
      this.state.saving() ||
      !!this.state.uncertain() ||
      !!this.state.draft() ||
      !!this.state.actionDraft() ||
      this.state.needsReview(),
  );
  /** Queued creations of the open stream, plus sent ones not yet re-read. */
  protected readonly waitingCreates = computed(() => {
    const stream = this.state.selected();
    return [
      ...this.state.outbox
        .items()
        .filter((item) => item.streamId === stream && item.kind === 'create')
        .map((item) => ({ item, sent: false })),
      ...this.state.outbox
        .sentAwaitingRead()
        .filter((item) => item.streamId === stream && item.kind === 'create')
        .map((item) => ({ item, sent: true })),
    ];
  });
  protected readonly streamNotices = computed(() =>
    this.state.outbox
      .notices()
      .filter((notice) => notice.streamId === this.state.selected()),
  );
  protected setQueuedChecked(event: Event, item: OutboxItem): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    void this.state.outbox.setQueuedChecked(item, input.checked).then((ok) => {
      // Already being sent: the stored state wins, show it again.
      if (!ok) input.checked = !input.checked;
    });
  }
  protected isPending(entryId: string): boolean {
    return !!this.state.outbox.pendingCheck(entryId);
  }
  protected checkedOf(entry: Entry): boolean {
    if (entry.type !== 'item') return false;
    return (
      this.state.outbox.pendingCheck(entry.entryId)?.to ?? entry.content.checked
    );
  }
  protected checkDisabled(entry: Entry): boolean {
    if (!this.state.queueMode()) return this.blocked();
    const waiting = this.state.outbox.pendingCheck(entry.entryId);
    return (
      !this.state.canQueue() ||
      waiting?.phase === 'inflight' ||
      !!this.state.draft() ||
      !!this.state.actionDraft()
    );
  }
  protected readonly dragging = signal<Set<string>>(new Set());
  protected readonly drop = signal<{ id: string; after: boolean } | null>(null);
  protected readonly overTrash = signal(false);
  protected readonly awayFromBottom = signal(false);
  protected readonly announcement = signal('');
  private readonly draftKey = computed(() => {
    const draft = this.state.draft();
    return draft ? (draft.kind === 'create' ? 'create' : draft.entryId) : '';
  });
  private pressTimer: ReturnType<typeof setTimeout> | undefined;
  private pressStart = { x: 0, y: 0 };
  private suppressClick = false;
  private cancelDrag: (() => void) | undefined;
  private returnFocus: HTMLElement | null = null;
  private anchor: { id: string; offset: number } | null = null;
  private follow = true;

  constructor() {
    const onMainScroll = (event: Event): void => {
      if (
        this.menuId() &&
        event.target === this.menuMain &&
        this.menuMain &&
        (this.menuMain.scrollLeft !== this.menuMainScroll.x ||
          this.menuMain.scrollTop !== this.menuMainScroll.y)
      )
        this.closeMenu(false);
    };
    document.addEventListener('scroll', onMainScroll, true);
    // The phone keyboard opening or closing resizes the visible area; keep the
    // newest entry in view when the user was following the end of the stream.
    const onViewportResize = (): void => {
      const viewport = this.scroll()?.nativeElement;
      if (viewport && this.follow) viewport.scrollTop = viewport.scrollHeight;
    };
    window.visualViewport?.addEventListener('resize', onViewportResize);
    inject(DestroyRef).onDestroy(() =>
      window.visualViewport?.removeEventListener('resize', onViewportResize),
    );
    inject(DestroyRef).onDestroy(() =>
      document.removeEventListener('scroll', onMainScroll, true),
    );
    let previousDraft = '';
    let pendingReturnFocus: string | null = null;
    let previousEntries: Entry[] | undefined;
    let previousStream = '';
    afterRenderEffect(() => {
      const key = this.draftKey();
      const entries = this.state.entries();
      const stream = this.state.selected();
      const canReturnFocus =
        this.state.ready() && !this.state.saving() && !this.state.uncertain();
      untracked(() => {
        if (stream !== previousStream) {
          this.menuId.set(null);
          this.selection.set(new Set());
          this.selecting.set(false);
          this.detailsId.set(null);
          this.query.set('');
          this.cancelDrag?.();
          this.follow = true;
          this.anchor = null;
          previousStream = stream;
          pendingReturnFocus = null;
          previousDraft = '';
        }
        if (entries !== previousEntries) {
          this.cancelDrag?.();
          this.selection.set(
            new Set(
              [...this.selection()].filter((id) =>
                entries.some((e) => e.entryId === id),
              ),
            ),
          );
          const viewport = this.scroll()?.nativeElement;
          if (viewport) {
            if (this.follow) {
              viewport.scrollTop = viewport.scrollHeight;
              // Layout can still change after this render (composer shrinks
              // after sending); settle on the real bottom one frame later.
              requestAnimationFrame(() => {
                if (this.follow) viewport.scrollTop = viewport.scrollHeight;
              });
            } else if (this.anchor) {
              const row = this.row(this.anchor.id);
              if (row)
                viewport.scrollTop +=
                  row.getBoundingClientRect().top -
                  viewport.getBoundingClientRect().top -
                  this.anchor.offset;
            }
          }
          this.rememberScroll();
          previousEntries = entries;
        }
        if (key !== previousDraft) {
          if (key) {
            this.outsideEditSave = false;
            // A new draft owns the focus; a return target left over from the
            // previous draft must not steal it on a later render (#130).
            pendingReturnFocus = null;
            this.editor()?.nativeElement.focus({ preventScroll: true });
          } else if (previousDraft && !this.outsideEditSave)
            pendingReturnFocus = previousDraft;
          previousDraft = key;
        }
        // A confirmed result clears the draft before reload/finally reenables
        // controls. Defer focus rather than attempting a disabled button once.
        if (pendingReturnFocus && canReturnFocus && !key) {
          const target =
            pendingReturnFocus === 'create'
              ? this.editor()?.nativeElement
              : this.row(pendingReturnFocus)?.querySelector<HTMLElement>(
                  '[data-edit]',
                );
          // Only restore focus that was lost with the editor; never steal it
          // from an element the user (or a test) focused meanwhile (#130).
          const active = document.activeElement;
          const focusLost =
            !active || active === document.body || !active.isConnected;
          if (!focusLost) pendingReturnFocus = null;
          else if (target && !target.matches(':disabled')) {
            target.focus({ preventScroll: true });
            pendingReturnFocus = null;
          }
        }
        if (this.detailsId() && !this.details()) this.closeDetails();
      });
    });
    // Registered after the effect above, which clears the search when the
    // stream changes; the handoff must win over that reset.
    afterRenderEffect(() => {
      const handoff = this.nav.searchHandoff();
      const stream = this.state.selected();
      const entries = this.state.entries();
      const loaded = this.state.ready() || this.state.offlineSince() !== null;
      untracked(() => {
        if (
          !handoff ||
          handoff.streamId !== stream ||
          !loaded ||
          !entries.some((entry) => entry.streamId === stream)
        )
          return;
        this.takeSearchHandoff(handoff.query, handoff.entryId);
        this.nav.searchHandoff.set(null);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.cancelPress();
      this.cancelDrag?.();
      // An unused overview hit must not apply to a later visit (#179).
      this.nav.searchHandoff.set(null);
    });
  }
  /**
   * #179: a content hit from the overview opens the stream search with the
   * same query and makes the first match in that entry the active hit.
   */
  private takeSearchHandoff(query: string, entryId: string): void {
    this.searchOpen.set(true);
    this.query.set(query);
    const index = this.results().hits.findIndex(
      (hit) => hit.entryId === entryId,
    );
    this.hit.set(Math.max(0, index));
    this.jumpHit();
    // Keyboard and screen reader users land on the hit navigation; the
    // search field is not focused so the phone keyboard stays closed.
    setTimeout(() =>
      this.nextHitButton()?.nativeElement.focus({ preventScroll: true }),
    );
  }
  private row(id: string): HTMLElement | undefined {
    return [
      ...this.host.nativeElement.querySelectorAll<HTMLElement>(
        '[data-entry-id]',
      ),
    ].find((el) => el.dataset['entryId'] === id);
  }
  protected onWindowScroll(): void {
    if (
      window.scrollX !== this.menuWindowScroll.x ||
      window.scrollY !== this.menuWindowScroll.y
    )
      this.closeMenu(false);
  }
  protected onScroll(): void {
    const scrollTop = this.scroll()?.nativeElement.scrollTop;
    // Ignore a queued scroll event for the position already visible at opening.
    if (scrollTop !== this.menuScrollTop) this.closeMenu(false);
    this.rememberScroll();
  }
  protected rememberScroll(): void {
    const viewport = this.scroll()?.nativeElement;
    if (!viewport) return;
    this.follow =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 55;
    this.awayFromBottom.set(!this.follow);
    const top = viewport.getBoundingClientRect().top;
    const row = [
      ...viewport.querySelectorAll<HTMLElement>('[data-entry-id]'),
    ].find((el) => el.getBoundingClientRect().bottom > top);
    this.anchor = row
      ? {
          id: row.dataset['entryId']!,
          offset: row.getBoundingClientRect().top - top,
        }
      : null;
  }
  protected bottom(): void {
    const viewport = this.scroll()?.nativeElement;
    if (viewport) viewport.scrollTop = viewport.scrollHeight;
    this.rememberScroll();
  }
  protected composerInput(event: Event): void {
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    if (!this.state.draft()) {
      if (this.composerBlocked()) {
        // Never keep text the app did not take as a draft (#134). Not during
        // an IME composition (Gboard): clearing would break it; the field is
        // reset when the composition ends (composerCompositionEnd).
        if (!(event instanceof InputEvent && event.isComposing))
          event.target.value = '';
        return;
      }
      this.state.beginCreate(this.emptyComposerType());
      this.emptyComposerType.set('item');
    }
    this.state.setDraftText(event.target.value);
    this.schedulePreview(event);
  }
  private schedulePreview(event: Event): void {
    clearTimeout(this.composerPreviewTimer);
    const text = this.state.draft()?.content.text ?? '';
    const first = entryLinks(text)[0]?.href ?? null;
    if (first === this.composerPreviewHref()) return;
    const pasted =
      event instanceof InputEvent &&
      (event.inputType === 'insertFromPaste' ||
        event.inputType === 'insertFromDrop');
    if (pasted || !first) this.composerPreviewHref.set(first);
    else
      this.composerPreviewTimer = setTimeout(
        () => this.composerPreviewHref.set(first),
        2_000,
      );
  }
  /**
   * Refuses typing while a save runs instead of making the field read-only:
   * toggling readOnly on a focused field closes the phone keyboard, which
   * made the view jump after every new entry (Nils, 11.11.2026).
   */
  protected composerBeforeInput(event: InputEvent): void {
    const refused = this.state.draft()
      ? this.state.saving() || !!this.state.uncertain()
      : this.composerBlocked();
    if (refused && event.cancelable) event.preventDefault();
  }
  /**
   * IME text (Gboard) cannot be refused in beforeinput. When a composition
   * ends while input is refused, put the field back to what the app holds.
   */
  protected composerCompositionEnd(event: CompositionEvent): void {
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    const draft = this.state.draft();
    const refused = draft
      ? this.state.saving() || !!this.state.uncertain()
      : this.composerBlocked();
    if (refused) event.target.value = draft?.content.text ?? '';
  }
  protected toggleComposerMode(): void {
    if (!this.state.draft()) {
      if (this.composerBlocked()) return;
      this.emptyComposerType.update((type) =>
        type === 'item' ? 'heading' : 'item',
      );
    } else this.state.switchCreateType();
    this.editor()?.nativeElement.focus({ preventScroll: true });
  }
  protected text(event: Event): void {
    if (event.target instanceof HTMLTextAreaElement)
      this.state.setDraftText(event.target.value);
  }
  protected checked(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.state.setDraftChecked(event.target.checked);
  }
  protected toggle(event: Event, entry: Entry): void {
    if (event.target instanceof HTMLInputElement && entry.type === 'item')
      event.target.checked = this.checkedOf(entry);
    void this.state.toggle(entry);
  }
  protected beginEdit(entry: Entry): void {
    this.state.beginEdit(entry);
  }
  protected editKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (
      event.key === 'Escape' &&
      !this.state.saving() &&
      !this.state.uncertain()
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.state.discardDraft();
    } else if (
      event.key === 'Enter' &&
      (!event.shiftKey || this.state.draft()?.type === 'heading')
    ) {
      event.preventDefault();
      void this.state.saveDraft();
    }
  }
  protected selectEntry(id: string): void {
    if (this.blocked()) return;
    this.selecting.set(true);
    const next = new Set(this.selection());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selection.set(next);
  }
  protected exitSelection(): void {
    this.selecting.set(false);
    this.selection.set(new Set());
  }
  protected activate(event: Event, entry: Entry): void {
    if (this.suppressClick) {
      event.preventDefault();
      this.suppressClick = false;
      return;
    }
    // Selecting text (desktop) must not open the editor.
    if (!this.selecting() && document.getSelection()?.toString()) return;
    if (this.selecting()) this.selectEntry(entry.entryId);
    // Tapping a heading edits it too (Nils, 11.11.2026).
    else this.beginEdit(entry);
  }
  protected press(event: PointerEvent, id: string): void {
    this.cancelPress();
    this.suppressClick = false;
    if (event.button !== 0 || this.blocked() || this.isPending(id)) return;
    this.pressStart = { x: event.clientX, y: event.clientY };
    this.pressTimer = setTimeout(() => {
      this.suppressClick = true;
      this.selecting.set(true);
      this.selection.set(new Set([...this.selection(), id]));
      this.announcement.set('Auswahl gestartet');
    }, 500);
  }
  protected movePress(event: PointerEvent): void {
    if (
      Math.hypot(
        event.clientX - this.pressStart.x,
        event.clientY - this.pressStart.y,
      ) > 9
    )
      this.cancelPress();
  }
  protected cancelPress(): void {
    clearTimeout(this.pressTimer);
  }
  protected async deleteSelected(): Promise<void> {
    await this.state.deleteEntries([...this.selection()]);
    if (!this.state.actionDraft()) this.exitSelection();
  }
  protected openDetails(entry: Entry, event: Event): void {
    this.returnFocus = this.menuId()
      ? this.menuTrigger
      : event.currentTarget instanceof HTMLElement
        ? event.currentTarget
        : null;
    this.closeMenu(false);
    this.detailsId.set(entry.entryId);
    this.dialog()?.nativeElement.showModal();
  }
  protected closeDetails(): void {
    this.dialog()?.nativeElement.close();
    this.detailsId.set(null);
    this.returnFocus?.focus({ preventScroll: true });
  }
  protected editDetails(): void {
    const entry = this.details();
    this.closeDetails();
    if (entry) this.beginEdit(entry);
  }
  protected toggleSearch(): void {
    this.searchOpen.update((value) => !value);
    if (!this.searchOpen()) {
      this.query.set('');
      this.hit.set(0);
      this.searchToggle()?.nativeElement.focus({ preventScroll: true });
    } else
      setTimeout(() =>
        this.searchInput()?.nativeElement.focus({ preventScroll: true }),
      );
  }
  protected search(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.query.set(event.target.value);
    this.hit.set(0);
    this.jumpHit();
  }
  protected searchKey(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    this.navigateHit(event.shiftKey ? -1 : 1);
  }
  protected navigateHit(delta: number): void {
    const count = this.results().hits.length;
    if (!count) return;
    this.hit.set((this.activeHit() + delta + count) % count);
    this.jumpHit();
  }
  private jumpHit(): void {
    // DOM marks update after the signal change; keep keyboard focus in search.
    requestAnimationFrame(() => {
      const mark =
        this.host.nativeElement.querySelector<HTMLElement>('mark.active-match');
      const viewport = this.scroll()?.nativeElement;
      if (mark && viewport) {
        viewport.scrollTop +=
          mark.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top -
          viewport.clientHeight / 2;
        this.rememberScroll();
      }
    });
  }
  protected shortcut(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.menuId()) {
      event.preventDefault();
      this.closeMenu(true);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (!this.searchOpen()) this.toggleSearch();
      else this.searchInput()?.nativeElement.focus();
    } else if (
      event.key === 'Escape' &&
      !this.dialog()?.nativeElement.open &&
      !this.state.draft()
    ) {
      if (this.searchOpen()) this.toggleSearch();
      else this.exitSelection();
    }
  }
  protected keyboardMove(event: KeyboardEvent, id: string): void {
    if (
      this.blocked() ||
      !['ArrowUp', 'ArrowDown', 'Delete'].includes(event.key)
    )
      return;
    event.preventDefault();
    const ids =
      this.selecting() && this.selection().has(id)
        ? this.selection()
        : new Set([id]);
    if (event.key === 'Delete') {
      void this.state.deleteEntries([...ids]);
      return;
    }
    const order = this.state.entries().map((e) => e.entryId);
    const indexes = order.flatMap((entryId, i) =>
      ids.has(entryId) ? [i] : [],
    );
    const up = event.key === 'ArrowUp';
    const target =
      order[up ? Math.min(...indexes) - 1 : Math.max(...indexes) + 1];
    if (target) void this.state.reorder(moveEntries(order, ids, target, !up));
  }
  protected startDrag(event: PointerEvent, id: string): void {
    if (
      event.button !== 0 ||
      this.blocked() ||
      !(event.currentTarget instanceof HTMLElement)
    )
      return;
    event.preventDefault();
    this.cancelDrag?.();
    const handle = event.currentTarget;
    const entries = this.state.entries();
    const ids =
      this.selecting() && this.selection().has(id)
        ? new Set(this.selection())
        : new Set([id]);
    const start = { x: event.clientX, y: event.clientY };
    let active = false;
    let frame = 0;
    let x = event.clientX;
    let y = event.clientY;
    const cleanup = () => {
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', cleanup);
      handle.removeEventListener('lostpointercapture', cleanup);
      this.dragging.set(new Set());
      this.drop.set(null);
      this.overTrash.set(false);
      this.cancelDrag = undefined;
    };
    const updateDrop = () => {
      const bounds = this.scroll()?.nativeElement.getBoundingClientRect();
      if (
        this.overTrash() ||
        !bounds ||
        x < bounds.left ||
        x > bounds.right ||
        y < bounds.top ||
        y > bounds.bottom
      ) {
        this.drop.set(null);
        return;
      }
      const rows = [
        ...this.host.nativeElement.querySelectorAll<HTMLElement>(
          '[data-entry-id]',
        ),
      ].filter((row) => !ids.has(row.dataset['entryId']!));
      const target =
        rows.find((row) => y < row.getBoundingClientRect().bottom) ??
        rows.at(-1);
      this.drop.set(
        target
          ? {
              id: target.dataset['entryId']!,
              after:
                y >
                target.getBoundingClientRect().top + target.offsetHeight / 2,
            }
          : null,
      );
    };
    const autoScroll = () => {
      const viewport = this.scroll()?.nativeElement;
      if (viewport && active && !this.overTrash()) {
        const bounds = viewport.getBoundingClientRect();
        const previousScrollTop = viewport.scrollTop;
        if (y < bounds.top + 40) viewport.scrollTop -= 10;
        else if (y > bounds.bottom - 40) viewport.scrollTop += 10;
        if (viewport.scrollTop !== previousScrollTop) updateDrop();
      }
      frame = requestAnimationFrame(autoScroll);
    };
    const move = (ev: PointerEvent) => {
      if (entries !== this.state.entries() || this.blocked()) {
        cleanup();
        return;
      }
      if (!active && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5)
        return;
      active = true;
      x = ev.clientX;
      y = ev.clientY;
      this.dragging.set(ids);
      const trash = this.host.nativeElement
        .querySelector<HTMLElement>('[data-trash]')
        ?.getBoundingClientRect();
      this.overTrash.set(
        !!trash &&
          x >= trash.left &&
          x <= trash.right &&
          y >= trash.top &&
          y <= trash.bottom,
      );
      updateDrop();
    };
    const end = (ev: PointerEvent) => {
      const valid =
        active && entries === this.state.entries() && !this.blocked();
      // Geometry or pointer coordinates may have changed since the last frame.
      if (valid) move(ev);
      const target = this.drop();
      const trash = this.overTrash();
      cleanup();
      if (!valid) return;
      this.rememberScroll();
      if (trash) void this.state.deleteEntries([...ids]);
      else if (target)
        void this.state.reorder(
          moveEntries(
            entries.map((e) => e.entryId),
            ids,
            target.id,
            target.after,
          ),
        );
    };
    this.cancelDrag = cleanup;
    handle.setPointerCapture(event.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', cleanup);
    handle.addEventListener('lostpointercapture', cleanup);
    frame = requestAnimationFrame(autoScroll);
  }
}
