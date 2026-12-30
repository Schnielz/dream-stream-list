import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  type AnimationCallbackEvent,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  PRICE_CURRENCIES,
  formatDueDateInput,
  formatPrice as formatPriceFn,
  formatPriceSpoken as formatPriceSpokenFn,
  formatRemindBefore,
  isPriceCurrency,
  isValidDueDate,
  parseDueDateInput,
  parseDueTimeInput,
  type Due,
  type Entry,
  type ImageIndexEntry,
  type OnlineCommand,
  type Price,
  type Remind,
  type RemindBefore,
  stripMarkdown,
} from '@dream-stream/contracts';
import { PushDevice } from './push-device';
import { freeAreaTap } from './edit-tap';
import { I18n } from './i18n/i18n';
import { localizeNotice, noticeSignal } from './i18n/notice';
import {
  REMINDER_CHOICES,
  REMINDER_CHOICES_EN,
  parseReminderField,
  reminderBellLabel,
  reminderPreview,
  type ReminderChoice,
  type ReminderField,
} from './reminder-field';
import { Reminders } from './reminders';
import { DueClock } from './due-clock';
import {
  deviceTimeZone,
  dueBadge,
  dueResolvedText,
  needsMinuteTicks,
  type DueBadge,
} from './due-display';
import type { OutboxItem } from './offline-cache';
import { SessionState } from './session-state';
import { SharingState } from './sharing-state';
import { ArchivedStreamsState } from './archived-streams-state';
import { closeModalDialog, showModalDialog } from './modal-dialog';
import { ConfirmDialog } from './confirm-dialog';
import { isErrorMessage } from './snackbar';
import { StreamNav } from './stream-nav';
import {
  moveByKey,
  moveEntries,
  nextVisibleNeighbour,
  searchStream,
} from './stream-interaction';
import {
  DEFAULT_STREAM_FILTER,
  StreamFilterState,
  isEntryVisible,
  sameStreamFilter,
  type EntryVisibilityContext,
  type StreamFilter,
} from './stream-filter';
import {
  RowMotion,
  shouldAnimateHide,
  shouldAnimateReveal,
  type RenderedRows,
} from './row-motion';
import {
  FLIP_ARM_TTL_MS,
  RowFlip,
  measureRows,
  sameMembers,
  startRowsAt,
  steadyAnchor,
  visibleArea,
  type LocalMove,
} from './row-flip';
import { LinkPreviewCard } from './link-preview-card';
import {
  formatSum,
  sectionSums,
  selectionSum,
  type SumView,
} from './section-sums';
import { entryLinks, type EntryLink } from './links';
import { listEnter } from './list-input';
import { replaceRange } from './text-insert';
import { MarkdownField } from './markdown-field';
import { MarkdownText } from './markdown-text';
import { pasteMarkdown } from './paste-markdown';
import { StickySectionHeading } from './sticky-section-heading';
import { ItemTransferDialog } from './item-transfer-dialog';
import { transferBlockReason, transferSelection } from './item-transfer-model';
import { ItemTransferState, type TransferStart } from './item-transfer-state';
import { EntryImages } from './entry-images';
import { EntryImageStore } from './entry-image-store';
import { ImagePicker } from './image-picker';
import { ImageDraftStrip } from './image-draft-strip';
import { ImagePlaceholder } from './image-placeholder';
import {
  confirmationDisplayed,
  heldBackEntries,
  type ConfirmedImages,
  type DisplayedStream,
} from './image-operations';
import { selectionTapEntry } from './selection-tap';
import { groupBubbles } from './bubble-groups';
import { BackgroundState } from './background-state';

interface RenderedSnapshot extends RenderedRows {
  readonly source: readonly Entry[];
  readonly filter: StreamFilter;
  /** Entry ids only (`live` also holds the keys of queued creations). */
  readonly entries: ReadonlySet<string>;
}
/**
 * #271 D1 (provisional, Nils decides): Back, Escape and a tap beside the
 * edit dialog 'save' (like the former outside tap) or 'discard'.
 */
const EDIT_DISMISS = 'save' as 'save' | 'discard';
/**
 * #271 D3 (provisional): a price/due chip tap also focuses its field, so the
 * keyboard opens; false = reveal and highlight only, focus on the title.
 */
const EDIT_CHIP_FOCUSES_FIELD = true as boolean;
type EditTarget = 'price' | 'due';
/** #329: the edit dialog's collapsible rows. */
type EditRow = 'price' | 'due' | 'images';
/** How long a check from this view explains a row being hidden. */
const LOCAL_CHECK_MS = 10_000;
const EMPTY_SNAPSHOT: RenderedSnapshot = {
  source: [],
  entries: new Set(),
  stream: '',
  live: new Set(),
  visible: new Set(),
  filter: DEFAULT_STREAM_FILTER,
};

@Component({
  selector: 'app-stream-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    NgTemplateOutlet,
    LinkPreviewCard,
    MarkdownField,
    MarkdownText,
    StickySectionHeading,
    ItemTransferDialog,
    EntryImages,
    ImagePicker,
    ImageDraftStrip,
    ImagePlaceholder,
  ],
  templateUrl: './stream-editor.html',
  styleUrls: [
    './stream-editor.css',
    './stream-editor-form.css',
    './stream-editor-filter.css',
    './stream-editor-selection.css',
    './stream-editor-composer.css',
    './stream-editor-bubbles.css',
    './stream-editor-rows.css',
    './stream-editor-price.css',
    './stream-editor-sums.css',
    './stream-editor-due.css',
    './stream-editor-remind.css',
    './stream-editor-dialog-rows.css',
    './image-remove.css',
    './stream-editor-foreign.css',
    './stream-editor-trash.css',
    './stream-editor-dialog.css',
  ],
  host: {
    '(document:keydown)': 'shortcut($event)',
    '(document:pointerdown)': 'outsideMenu($event)',
    '(window:resize)': 'closeMenu(false)',
    '(window:scroll)': 'onWindowScroll()',
    '(focusin)': 'trackFocus($event)',
    '(focusout)': 'trackFocusOut($event)',
  },
})
export class StreamEditor {
  protected readonly i18n = inject(I18n);
  protected readonly state = inject(SessionState);
  private readonly confirmDialog = inject(ConfirmDialog);
  protected readonly composerImagesOpen = signal(false);
  protected readonly imageTarget = signal<string | null>(null);
  protected readonly imageStore = inject(EntryImageStore);
  /** #286 AC1: the composer's local image selection (this stream). */
  protected readonly composerSelection = computed(() =>
    this.state.imageOperations.selection(this.state.selected()),
  );
  /** #286 AC6: what this stream view displays of entries and images. */
  private readonly imageView = computed((): DisplayedStream => ({
    accountId: this.state.account()?.accountId ?? '',
    stream: this.state.selected(),
    entryIds: new Set(this.state.entries().map((entry) => entry.entryId)),
    index: this.imageStore.index(),
    indexReadAt: this.imageStore.indexReadAt(),
    indexFailedAt: this.imageStore.indexFailedAt(),
  }));
  /**
   * #286 AC6: confirmed image writes of this account and stream the view
   * does not display yet. Derived from the view itself, not from `settle`,
   * so placeholder and row change in the same render.
   */
  private readonly waitingConfirmed = computed(() => {
    const view = this.imageView();
    if (!view.accountId) return [];
    return this.state.imageOperations
      .confirmed()
      .filter(
        (each) =>
          each.scope.accountId === view.accountId &&
          each.scope.stream === view.stream &&
          !confirmationDisplayed(each, view),
      );
  });
  /**
   * #286 review P2: rows of a confirmed create are held back while its
   * placeholder waits for the image index, never shown twice. Running,
   * failed or unclear creates hold nothing back: their row stays visible.
   */
  private readonly heldBack = computed(() =>
    heldBackEntries(this.waitingConfirmed(), this.state.entries()),
  );
  /**
   * #286 AC6: new entries with images of this account and stream, from the
   * post until the list shows them (running, failed/unclear or confirmed).
   */
  protected readonly imagePlaceholders = computed(() => {
    const account = this.state.account()?.accountId;
    const stream = this.state.selected();
    const owner = this.state.imageOperations;
    const here = (scope: { accountId: string; stream: string }) =>
      scope.accountId === account && scope.stream === stream;
    return [
      ...owner
        .operations()
        .filter(
          (op) => op.command.kind === 'createWithImages' && here(op.scope),
        )
        .map((op) => ({
          id: op.id,
          op,
          confirmed: null as ConfirmedImages | null,
        })),
      ...this.waitingConfirmed()
        .filter((each) => each.entryId === null)
        .map((each) => ({ id: each.id, op: null, confirmed: each })),
    ];
  });
  private readonly nav = inject(StreamNav);
  private readonly injector = inject(Injector);
  private readonly sharing = inject(SharingState);
  private readonly archivedState = inject(ArchivedStreamsState);
  /** ADR-40: an archived stream sends this account no reminders. */
  protected readonly streamArchived = computed(() =>
    this.archivedState.archivedIds().has(this.state.selected()),
  );
  /** #262: own personal reminders and the editor's „Nur für mich“ row. */
  protected readonly reminders = inject(Reminders);
  protected readonly push = inject(PushDevice);
  protected readonly reminderChoices = computed(() =>
    this.i18n.language() === 'en' ? REMINDER_CHOICES_EN : REMINDER_CHOICES,
  );
  readonly jumpBlocked = input(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** ADR-25: without a confirmed connection only the link chips show. */
  protected readonly previewsOffline = computed(
    () =>
      !this.state.online() ||
      this.state.offlineUnconfirmed() ||
      !!this.state.offlineSince(),
  );
  /**
   * The draft the view shows (#187). A checkbox change runs as an internal
   * edit draft; while it is being saved the view shows neither the inline
   * editor nor a changed composer, so nothing flashes. A failed save keeps
   * the draft, which then appears as usual for review.
   */
  protected readonly shownDraft = computed(() => {
    const draft = this.state.draft();
    return draft?.kind === 'edit' && draft.entryId === this.state.checkSaving()
      ? null
      : draft;
  });
  /**
   * Link whose preview the composer shows: at once after paste or drop,
   * after 2 s of no typing otherwise (Nils, 11.11.2026).
   */
  private readonly composerPreviewHref = signal<string | null>(null);
  private composerPreviewTimer: ReturnType<typeof setTimeout> | undefined;
  protected readonly composerPreview = computed<EntryLink | null>(() => {
    const draft = this.shownDraft();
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
  private readonly editDialog =
    viewChild<ElementRef<HTMLDialogElement>>('editDialog');
  private readonly editTitle = viewChild<ElementRef<HTMLElement>>('editTitle');
  protected readonly searchInput =
    viewChild<ElementRef<HTMLInputElement>>('searchInput');
  private readonly searchToggle =
    viewChild<ElementRef<HTMLButtonElement>>('searchToggle');
  private readonly nextHitButton =
    viewChild<ElementRef<HTMLButtonElement>>('nextHit');
  protected readonly emptyComposerType = signal<'item' | 'heading'>('item');
  protected readonly composerType = computed(
    () => this.shownDraft()?.type ?? this.emptyComposerType(),
  );
  protected readonly searchOpen = signal(false);
  protected readonly query = signal('');
  protected readonly hit = signal(0);
  private readonly filters = inject(StreamFilterState);
  /**
   * #184: a checked hit opened from the overview search suspends the view
   * filter for this stream visit; the stored preference stays unchanged.
   */
  protected readonly filterSuspended = signal(false);
  protected readonly filter = computed(
    () =>
      this.filterSuspended() ? DEFAULT_STREAM_FILTER : this.filters.filter(),
    { equal: sameStreamFilter },
  );
  private readonly editingId = computed(() => {
    const draft = this.shownDraft();
    return draft?.kind === 'edit' ? draft.entryId : null;
  });
  private visibility(entry: Entry): EntryVisibilityContext {
    // An open editor keeps its row, so no draft disappears with it.
    return {
      checked: this.checkedOf(entry),
      pinned: this.editingId() === entry.entryId,
    };
  }
  /** Entries the view filter shows; search and hit navigation use only these. */
  protected readonly visibleEntries = computed(() => {
    const filter = this.filter();
    const held = this.heldBack();
    return this.state
      .entries()
      .filter(
        (entry) =>
          !held.has(entry.entryId) &&
          isEntryVisible(entry, filter, this.visibility(entry)),
      );
  });
  /**
   * #240: open amounts per heading over ALL confirmed entries – deliberately
   * not `visibleEntries`, so search and the checked filter never change them.
   * Waiting creations are no entries yet and do not count.
   */
  protected readonly sectionSumViews = computed(
    () =>
      new Map(
        [
          ...sectionSums(this.state.entries(), (entry) =>
            this.checkedOf(entry),
          ),
        ].map(([headingId, sums]) => [
          headingId,
          formatSum(sums, false, this.i18n.language()),
        ]),
      ),
  );
  protected sectionSumView(headingId: string): SumView | undefined {
    return this.sectionSumViews().get(headingId);
  }
  /** #240: sum of the selected items (independent of the checked state). */
  protected readonly selectionSumView = computed((): SumView | null => {
    const sums = selectionSum(this.state.entries(), this.selection());
    return sums.length > 0 ? formatSum(sums, true, this.i18n.language()) : null;
  });
  protected readonly results = computed(() =>
    searchStream(this.visibleEntries(), this.query(), this.i18n.language()),
  );
  private readonly backgrounds = inject(BackgroundState);
  /** #420: derived from the open stream, so it never shows another's. */
  protected readonly background = computed(() =>
    this.backgrounds.of(this.state.selected()),
  );
  /** #420: bubble runs of the visible rows. */
  protected readonly bubbleGroups = computed(() =>
    groupBubbles(
      this.results().rows.map(({ entry }) => ({
        id: entry.entryId,
        heading: entry.type === 'heading',
        author: this.foreignName(entry),
      })),
    ),
  );
  /** #420: the composer's „+“ menu (heading, images). */
  protected readonly addMenuOpen = signal(false);
  private readonly addMore =
    viewChild<ElementRef<HTMLButtonElement>>('addMore');
  protected toggleAddMenu(event: MouseEvent): void {
    this.addMenuOpen.update((open) => !open);
    // Keyboard activation only: a tap keeps the field and its keyboard.
    if (!this.addMenuOpen() || event.detail !== 0) return;
    const menu = (event.currentTarget as HTMLElement).nextElementSibling;
    afterNextRender(
      () =>
        menu
          ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
          ?.focus(),
      { injector: this.injector },
    );
  }
  private closeAddMenu(): void {
    const active = document.activeElement;
    this.addMenuOpen.set(false);
    // Focus inside the menu would be lost with it; the composer keeps its own.
    if (active instanceof Element && active.closest('.composer-menu'))
      this.addMore()?.nativeElement.focus({ preventScroll: true });
  }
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
  protected outsideMenu(event: PointerEvent): void {
    if (
      this.addMenuOpen() &&
      event.target instanceof Element &&
      !event.target.closest('.composer-menu, .add-more')
    )
      this.addMenuOpen.set(false);
    if (
      event.target instanceof Element &&
      !event.target.closest('.entry-actions, .menu-trigger')
    )
      this.closeMenu(false);
  }
  /**
   * #271: the edit draft the modal dialog shows – not a check toggle saved
   * as an internal edit, not the draft of a deleted entry (own notice).
   */
  protected readonly editDraft = computed(() => {
    const draft = this.shownDraft();
    return draft?.kind === 'edit' && !this.orphanedDraft() ? draft : null;
  });
  protected readonly editOpen = computed(() => !!this.editDraft());
  /**
   * #271: the write result that belongs to the open dialog. The page behind
   * the modal dialog is inert (its live region and the snackbar are neither
   * read nor reachable), so the dialog shows and announces it itself. A
   * message from before the dialog opened is not repeated there.
   */
  private readonly staleWrite = noticeSignal(this.i18n, null);
  protected readonly dialogWrite = computed(() => {
    const message = this.state.writeMessage();
    return this.editOpen() &&
      message !== this.staleWrite() &&
      message !== this.i18n.t('shell.savedMessage') &&
      message !== this.i18n.t('shell.savedShort')
      ? message
      : '';
  });
  /** Failures are alerts (read at once), progress a polite status. */
  protected readonly dialogWriteError = computed(() =>
    isErrorMessage(this.dialogWrite()),
  );
  /**
   * #271 N3: the dialog's alert already says „Ausgang unklar“; its notice
   * then keeps only the action, so the outcome is not said twice.
   */
  protected readonly dialogSaysUnclear = computed(() =>
    this.dialogWrite().startsWith(this.i18n.t('editor.outcomeUnclearSection')),
  );
  /**
   * #271 N1: a save starts in the dialog. The message from before the
   * dialog (hidden there) is dropped, so an identical result of this save –
   * the same failure again – is a new message and is shown.
   */
  private startDialogWrite(): void {
    const stale = this.staleWrite();
    if (stale === null) return;
    this.staleWrite.set(null);
    if (this.state.writeMessage() === stale) this.state.writeMessage.set('');
  }
  /**
   * #271 N2: a running save disables the focused control (Speichern, a
   * field); the focus goes to the dialog title instead of the page body.
   */
  private keepEditFocus(): void {
    const dialog = this.editDialog()?.nativeElement;
    if (!dialog?.open) return;
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      (dialog.contains(active) && active.matches(':disabled'))
    )
      this.editTitle()?.nativeElement.focus({ preventScroll: true });
  }
  /** D3: field a tapped chip asked for; revealed and focused on open. */
  private editTarget: EditTarget | null = null;
  /** Control in the row that gets the focus back when the dialog closes. */
  private editReturn = '[data-edit]';
  /**
   * #329: the dialog's compact collapsible rows (Preis, Termin, Bilder).
   * Open state is per dialog open, never persisted; several rows may be
   * open at once.
   */
  private readonly openRowsState = signal<ReadonlySet<EditRow>>(new Set());
  protected isRowOpen(row: EditRow): boolean {
    return this.openRowsState().has(row);
  }
  /** Row header tap: toggles just that row, others stay as they are. */
  protected toggleRow(row: EditRow): void {
    const next = new Set(this.openRowsState());
    if (next.has(row)) next.delete(row);
    else next.add(row);
    this.openRowsState.set(next);
  }
  /**
   * Expands a row (idempotent) and, if its body was hidden, unhides it in
   * the DOM at once – the signal update alone only takes effect on the
   * next render, too late for a focus call in the same tick.
   */
  private revealRow(row: EditRow): void {
    if (!this.openRowsState().has(row)) {
      const next = new Set(this.openRowsState());
      next.add(row);
      this.openRowsState.set(next);
    }
    this.editDialog()
      ?.nativeElement.querySelector<HTMLElement>(`[data-row-body="${row}"]`)
      ?.removeAttribute('hidden');
  }
  /**
   * #371: `close` events still to come from our own `close()`. They arrive a
   * task later; by then a failed save may have reopened the dialog, and the
   * event must not count as a dismissal (it would save a second time).
   */
  private ownEditCloses = 0;
  /**
   * Shows or closes the native dialog for the current draft. Runs before
   * the focus return of the render, so the row is no longer inert then.
   */
  private syncEditDialog(open: boolean): void {
    const dialog = this.editDialog()?.nativeElement;
    if (!dialog) return;
    if (open && !dialog.open) {
      this.openRowsState.set(new Set());
      showModalDialog(dialog);
      this.nav.openLayer('edit', () => this.editBack());
      this.focusEditStart();
    } else if (!open) {
      this.editTarget = null;
      const wasOpen = dialog.open;
      if (closeModalDialog(dialog)) this.ownEditCloses++;
      this.nav.closeLayer('edit');
      if (wasOpen && this.orphanedDraft()) this.focusOrphanNotice();
    }
  }
  /**
   * #271: the edited entry was deleted meanwhile – the dialog gives way to
   * the draft notice, which takes the focus (never left on the body); the
   * list is the fallback.
   */
  private focusOrphanNotice(): void {
    const host = this.host.nativeElement;
    const target =
      host.querySelector<HTMLElement>('[data-orphan-notice]') ??
      host.querySelector<HTMLElement>('.stream-scroll');
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: false });
  }
  /**
   * AC 2: the title gets the focus (no keyboard). D3: a chip tap reveals,
   * highlights and focuses its field, because the user asked for it.
   */
  private focusEditStart(): void {
    const target = this.editTarget;
    this.editTarget = null;
    if (target === 'price' || target === 'due') this.revealRow(target);
    const field =
      target === 'price'
        ? this.priceInputField()?.nativeElement
        : target === 'due'
          ? this.dueDateField()?.nativeElement
          : undefined;
    if (!field) {
      this.editTitle()?.nativeElement.focus({ preventScroll: true });
      return;
    }
    const group = field.closest<HTMLElement>('.edit-price, .edit-due') ?? field;
    group.scrollIntoView?.({ block: 'center' });
    group.classList.remove('edit-target');
    group.classList.add('edit-target');
    setTimeout(() => group.classList.remove('edit-target'), 1_600);
    if (EDIT_CHIP_FOCUSES_FIELD) field.focus({ preventScroll: true });
    else this.editTitle()?.nativeElement.focus({ preventScroll: true });
  }
  /**
   * Back, Escape and a tap beside the dialog (D1): save like the old outside
   * tap; without any change just close. „Abbrechen“ discards.
   */
  protected async dismissEdit(): Promise<void> {
    const draft = this.state.draft();
    if (
      draft?.kind !== 'edit' ||
      this.state.saving() ||
      this.state.uncertain() ||
      this.reminders.saving()
    )
      return;
    const unchanged =
      !this.state.draftContentChanged() &&
      (draft.type !== 'item' ||
        this.reminders.pendingChange(draft.entryId) === undefined);
    if (unchanged || EDIT_DISMISS === 'discard') this.state.discardDraft();
    else await this.saveEdit();
  }
  /** #272: attached images of an entry (dialog image section). */
  protected editImageCount(entryId: string): number {
    return this.imageStore.index().filter((image) => image.entryId === entryId)
      .length;
  }
  /** #329: the Bilder row's collapsed summary ("1 Bild"/"n Bilder"). */
  protected editImagesSummary(entryId: string): string | null {
    const count = this.editImageCount(entryId);
    if (!count) return null;
    return count === 1
      ? this.i18n.t('editor.imageCountOne')
      : this.i18n.t('editor.imageCountOther', { count });
  }
  /** #321 part B 5c: the entry's saved images, same ordering as the row. */
  protected editImagesList(entryId: string): readonly ImageIndexEntry[] {
    return this.imageStore
      .index()
      .filter((image) => image.entryId === entryId)
      .sort((a, b) => a.position - b.position);
  }
  /** The open edit draft has unsaved changes (text, fields, reminders). */
  protected readonly editImagesChanged = computed(() => {
    const draft = this.state.draft();
    if (draft?.kind !== 'edit') return false;
    return (
      this.state.draftContentChanged() ||
      (draft.type === 'item' &&
        this.reminders.pendingChange(draft.entryId) !== undefined)
    );
  });
  /** Same online/write gates as „Bild hinzufügen“ in the row menu. */
  protected readonly editImagesReady = computed(
    () =>
      this.state.draft()?.kind === 'edit' &&
      !this.editImagesChanged() &&
      this.state.ready() &&
      this.state.online() &&
      !this.state.offlineSince() &&
      !this.state.offlineUnconfirmed() &&
      !this.state.queueMode() &&
      !this.state.saving() &&
      !this.state.uncertain() &&
      !this.state.actionDraft() &&
      !this.state.imagesOpen() &&
      !this.state.needsReview() &&
      !this.reminders.saving(),
  );
  /**
   * #272 × #271: hands an unchanged draft over to the entry's image picker.
   * Attach/detach bump the entry revision (ADR-31), so they never run while
   * a text draft (with its precondition) is open: the dialog closes without
   * a write (and its history layer with it), then the row picker opens.
   */
  protected openImagesFromEdit(): void {
    const draft = this.state.draft();
    if (draft?.kind !== 'edit' || draft.type !== 'item') return;
    if (!this.editImagesReady()) return;
    this.state.discardDraft();
    this.imageTarget.set(draft.entryId);
  }
  protected cancelEdit(): void {
    if (this.reminders.saving()) return;
    this.state.discardDraft();
  }
  /**
   * #321 part B 5c: removes one saved image from the edit dialog itself
   * (the viewer no longer offers this, #321 part B 5a). A guard flag keeps
   * a double tap from opening a second confirm while one is pending.
   */
  private removingEditImage = false;
  protected async removeEditImage(
    entryId: string,
    imageId: string,
  ): Promise<void> {
    if (this.removingEditImage) return;
    this.removingEditImage = true;
    try {
      const draftBefore = this.state.draft();
      const ok = await this.confirmDialog.confirm({
        message: this.i18n.t('editor.deleteImageConfirm'),
        confirmLabel: this.i18n.t('editor.delete'),
        danger: true,
      });
      if (!ok) return;
      // The confirm was async: re-check the draft and image are still the
      // ones the tap was for before sending anything.
      if (
        this.state.draft() !== draftBefore ||
        !this.editImagesReady() ||
        !this.imageStore.index().some((image) => image.imageId === imageId)
      )
        return;
      const images = this.editImagesList(entryId);
      const removedIndex = images.findIndex(
        (image) => image.imageId === imageId,
      );
      if (await this.state.detachImageInEdit(entryId, imageId)) {
        await this.imageStore.loadIndex();
        this.focusAfterEditImageRemoval(removedIndex);
      }
    } finally {
      this.removingEditImage = false;
    }
  }
  /** Focus the next tile's „−“, else „Bild hinzufügen“. */
  private focusAfterEditImageRemoval(removedIndex: number): void {
    afterNextRender(
      () => {
        const fieldset =
          this.editDialog()?.nativeElement.querySelector('.edit-images');
        if (!fieldset) return;
        const removeButtons = [
          ...fieldset.querySelectorAll<HTMLButtonElement>('button.remove'),
        ];
        const target =
          removeButtons[removedIndex] ??
          fieldset.querySelector<HTMLButtonElement>(
            '[data-testid="edit-images-add"]',
          );
        target?.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }
  /**
   * Browser/phone back removed the dialog's history entry. A dialog that
   * stays open (save running or refused) gets a new one.
   */
  private editBack(): void {
    void this.dismissEdit().then(() => {
      if (this.editOpen() && this.editDialog()?.nativeElement.open)
        this.nav.openLayer('edit', () => this.editBack());
    });
  }
  /** Escape anywhere in the dialog, also in a field (D1, see dismissEdit). */
  protected editDialogKey(event: KeyboardEvent): void {
    if (event.key === 'Tab' && !event.altKey && !event.ctrlKey) {
      this.wrapEditTab(event);
      return;
    }
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    void this.dismissEdit();
  }
  /**
   * #271 review: Tab stays in the dialog – after the last control comes the
   * first (Shift+Tab the other way), never the browser or the page body.
   */
  private wrapEditTab(event: KeyboardEvent): void {
    const dialog = event.currentTarget;
    if (!(dialog instanceof HTMLElement)) return;
    const controls = [
      ...dialog.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ].filter(
      (control) =>
        !control.matches(':disabled') &&
        control.tabIndex >= 0 &&
        (typeof control.checkVisibility !== 'function' ||
          control.checkVisibility({ visibilityProperty: true })),
    );
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    const outside = !(active instanceof Node) || !dialog.contains(active);
    // The title (tabindex -1) and the dialog itself lie before the first.
    const beforeFirst =
      active instanceof Node &&
      active !== first &&
      !!(
        active.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING
      );
    if (event.shiftKey && (outside || active === first || beforeFirst)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (outside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }
  /**
   * The browser closed the dialog itself (a repeated close request it no
   * longer lets the page cancel): treat it like Back, and show the dialog
   * again while the draft is still open.
   */
  protected editDialogClosed(): void {
    if (this.ownEditCloses > 0) {
      this.ownEditCloses--;
      return;
    }
    if (!this.editOpen()) return;
    void this.dismissEdit().then(() => {
      const dialog = this.editDialog()?.nativeElement;
      if (this.editOpen() && dialog && !dialog.open) {
        showModalDialog(dialog);
        this.editTitle()?.nativeElement.focus({ preventScroll: true });
      }
    });
  }
  /** A tap on the backdrop (outside the dialog box) counts as dismiss. */
  protected editBackdropTap(event: MouseEvent): void {
    const dialog = event.currentTarget;
    if (!(dialog instanceof HTMLElement) || event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    )
      void this.dismissEdit();
  }
  protected readonly selecting = signal(false);
  protected readonly selection = signal<Set<string>>(new Set());
  protected readonly detailsId = signal<string | null>(null);
  protected readonly details = computed(() =>
    this.state.entries().find((e) => e.entryId === this.detailsId()),
  );
  protected readonly orphanedDraft = computed(() => {
    const draft = this.shownDraft();
    return draft?.kind === 'edit' &&
      !this.state.entries().some((entry) => entry.entryId === draft.entryId)
      ? draft
      : null;
  });
  protected readonly blocked = computed(
    () =>
      !this.state.ready() ||
      this.state.imagesOpen() ||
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
      this.state.imagesOpen() ||
      this.state.saving() ||
      !!this.state.uncertain() ||
      !!this.state.draft() ||
      !!this.state.actionDraft() ||
      this.state.needsReview(),
  );
  /** Queued creations of the open stream, plus sent ones not yet re-read. */
  private readonly waitingCreates = computed(() => {
    const stream = this.state.selected();
    const creates = (items: OutboxItem[], sent: boolean) =>
      items.flatMap((item) =>
        item.streamId === stream && item.kind === 'create'
          ? [{ item, command: item.command, sent }]
          : [],
      );
    return [
      ...creates(this.state.outbox.items(), false),
      ...creates(this.state.outbox.sentAwaitingRead(), true),
    ];
  });
  /** The view filter applies to waiting creations the same way. */
  protected readonly visibleWaitingCreates = computed(() => {
    const filter = this.filter();
    return this.waitingCreates().filter((row) =>
      isEntryVisible(row.command, filter, this.queuedVisibility(row.command)),
    );
  });
  private queuedVisibility(
    command: Extract<OutboxItem, { kind: 'create' }>['command'],
  ): EntryVisibilityContext {
    return {
      checked: command.type === 'item' && command.content.checked,
    };
  }
  private readonly filterCheckbox =
    viewChild<ElementRef<HTMLInputElement>>('filterCheckbox');
  protected setShowChecked(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    this.filterSuspended.set(false);
    this.filters.update({ showChecked: event.target.checked });
  }
  /**
   * Last entry or queued row (its id or queued key) that held keyboard
   * focus, to recover focus when the filter hides it.
   */
  private lastFocusedRow: string | null = null;
  protected trackFocus(event: FocusEvent): void {
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(
            '[data-entry-id], [data-queued-key]',
          )
        : null;
    this.lastFocusedRow =
      row?.dataset['entryId'] ?? row?.dataset['queuedKey'] ?? null;
  }
  /**
   * Focus that left the editor (another element, a click into empty space)
   * is no longer ours: a later remote hide must not pull it back. A row
   * that is being removed, disabled while saving or collapsing, and the
   * window losing focus keep it for the hide logic.
   */
  protected trackFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (next instanceof Node) {
      if (!this.host.nativeElement.contains(next)) this.forgetFocusedRow();
      return;
    }
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target.isConnected &&
      !target.matches(':disabled') &&
      !target.closest('[inert], [data-leaving-id]') &&
      document.activeElement !== target
    )
      this.forgetFocusedRow();
  }
  /** Focus the user moved away is neither recovered nor restored (AC 11). */
  private forgetFocusedRow(): void {
    this.lastFocusedRow = null;
    this.flipFocus = null;
  }
  /**
   * Rows checked from this view (entry id or queued key → time): only
   * their hiding is announced as "abgehakt und ausgeblendet" (#184).
   */
  private readonly checkedHere = new Map<string, number>();
  private noteLocalCheck(id: string): void {
    const now = Date.now();
    for (const [other, at] of this.checkedHere)
      if (now - at > LOCAL_CHECK_MS) this.checkedHere.delete(other);
    this.checkedHere.set(id, now);
  }
  private takeLocalCheck(id: string): boolean {
    const at = this.checkedHere.get(id);
    this.checkedHere.delete(id);
    return at !== undefined && Date.now() - at <= LOCAL_CHECK_MS;
  }
  /** AC 10: collapse rows the filter sorts out, expand rows coming back. */
  private readonly motion = new RowMotion();
  /**
   * Rows at the last completed render. Angular may run the enter/leave
   * callbacks after the render effect has already recorded the new state;
   * then the snapshot before it is the state the rows come from.
   */
  private rendered: RenderedSnapshot = EMPTY_SNAPSHOT;
  private beforeRendered: RenderedSnapshot = EMPTY_SNAPSHOT;
  private baseline(): RenderedSnapshot {
    return this.rendered.source === this.visibleEntries()
      ? this.beforeRendered
      : this.rendered;
  }

  /** Entries removed in the last seconds (a delete Undo brings them back). */
  private removedAt = new Map<string, number>();
  protected leaveRow(event: AnimationCallbackEvent, entryId: string): void {
    // A collapsing row does not glide (AC 11) at the same time.
    this.flip.release(event.target);
    this.motion.leave(
      event,
      entryId,
      shouldAnimateHide({
        entryId,
        stream: this.state.selected(),
        live: new Set(this.state.entries().map((e) => e.entryId)),
        visible: new Set(this.visibleEntries().map((e) => e.entryId)),
        sameFilter: sameStreamFilter(this.filter(), this.baseline().filter),
        rendered: this.baseline(),
      }),
    );
  }
  protected enterRow(event: AnimationCallbackEvent, entryId: string): void {
    const since = Date.now() - 6_000;
    this.motion.enter(
      event,
      entryId,
      shouldAnimateReveal({
        entryId,
        stream: this.state.selected(),
        rendered: this.baseline(),
        recentlyRemoved: new Set(
          [...this.removedAt].flatMap(([id, at]) => (at > since ? [id] : [])),
        ),
      }),
    );
  }
  /** Queued creations: keyed by queue position, same rules as entries. */
  protected leaveQueued(event: AnimationCallbackEvent, key: string): void {
    const visible = new Set(this.visibleWaitingCreates().map(this.queuedKey));
    const live = new Set(this.waitingCreates().map(this.queuedKey));
    this.flip.release(event.target);
    this.motion.leave(
      event,
      key,
      shouldAnimateHide({
        entryId: key,
        stream: this.state.selected(),
        live,
        visible,
        sameFilter: sameStreamFilter(this.filter(), this.baseline().filter),
        rendered: this.baseline(),
      }),
    );
  }
  protected enterQueued(event: AnimationCallbackEvent, key: string): void {
    this.motion.enter(
      event,
      key,
      shouldAnimateReveal({
        entryId: key,
        stream: this.state.selected(),
        rendered: this.baseline(),
        recentlyRemoved: new Set(),
      }),
    );
  }
  protected readonly queuedKey = (row: {
    item: OutboxItem;
    sent: boolean;
  }): string => `queued:${row.sent ? 'sent' : 'wait'}:${row.item.seq}`;
  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  /** Repeats of the same text are announced again (cleared first). */
  private announce(text: string): void {
    clearTimeout(this.announceTimer);
    this.announcement.set('');
    this.announceTimer = setTimeout(() => this.announcement.set(text));
  }
  /**
   * Notices of the open stream, plus those of streams the account lost
   * access to (ADR-30 §7): they can no longer be opened, so they show here.
   */
  private readonly visibleNotices = computed(() => {
    const listed = new Set(this.state.streams().map((s) => s.streamId));
    const selected = this.state.selected();
    return this.state.outbox
      .notices()
      .filter(
        (notice) =>
          notice.streamId === selected || !listed.has(notice.streamId),
      );
  });
  protected readonly streamNotices = computed(() =>
    this.visibleNotices().filter((notice) => !notice.unclear),
  );
  /** Sent before access ended: outcome unknown, never „add again“. */
  protected readonly unclearNotices = computed(() =>
    this.visibleNotices().filter((notice) => notice.unclear),
  );
  protected setQueuedChecked(
    event: Event,
    row: { item: OutboxItem; sent: boolean },
  ): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    this.noteLocalCheck(this.queuedKey(row));
    const item = row.item;
    void this.state.outbox.setQueuedChecked(item, input.checked).then((ok) => {
      // Already being sent: the stored state wins, show it again.
      if (!ok) input.checked = !input.checked;
    });
  }
  protected isPending(entryId: string): boolean {
    return (
      !!this.state.outbox.pendingCheck(entryId) ||
      this.state.imageEntryPending(entryId)
    );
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
  protected readonly jumpFits = signal(true);
  private readonly composerZone =
    viewChild<ElementRef<HTMLElement>>('composerZone');
  protected readonly announcement = noticeSignal(this.i18n);
  private readonly draftKey = computed(() => {
    const draft = this.shownDraft();
    return draft ? (draft.kind === 'create' ? 'create' : draft.entryId) : '';
  });
  private pressTimer: ReturnType<typeof setTimeout> | undefined;
  private pressStart = { x: 0, y: 0 };
  private suppressClick = false;
  private cancelDrag: (() => void) | undefined;
  private returnFocus: HTMLElement | null = null;
  /**
   * The draft key whose focus should return to the editor once lost (e.g.
   * after a confirmed create reloads the list, #130). An explicit Escape
   * dismissal of the composer (editKey) cancels this so the deferred
   * render effect never re-steals focus the user just gave up on purpose
   * (#287: otherwise a later Back click only re-blurs instead of
   * navigating, because the composer looks focused again).
   */
  private pendingReturnFocus: string | null = null;
  /**
   * Set by editKey's Escape handler right before the create draft's key
   * disappears from under it. `document.activeElement === body` alone
   * cannot tell a deliberate blur apart from focus genuinely lost with a
   * removed row (#130), so this one-shot flag suppresses only the
   * create-composer auto-refocus, once, for the dismissal that caused it
   * (#287).
   */
  private explicitComposerBlur = false;
  private anchor: { id: string; offset: number } | null = null;
  private follow = true;
  /** AC 11: rows glide to their new place after a local reorder or Undo. */
  private readonly flip = new RowFlip();
  /** Dropped rows start their glide at the drop line, not their old slot. */
  private dropOrigin: {
    readonly ids: readonly string[];
    readonly target: { readonly id: string; readonly after: boolean };
  } | null = null;
  /**
   * A local move waiting for its new order on screen (consumed by the
   * first render of new entries): the visible rows and their on-screen boxes
   * before the move. See `scrollAfterLocalMove`.
   */
  private localMove: LocalMove | null = null;
  /**
   * Control that had focus when the move started (kept on the moved row);
   * `rendered` once the new order is on screen.
   */
  private flipFocus: {
    readonly target: HTMLElement;
    readonly until: number;
    rendered: boolean;
  } | null = null;
  private entryRows(): Map<string, HTMLElement> {
    const rows = new Map<string, HTMLElement>();
    for (const row of this.host.nativeElement.querySelectorAll<HTMLElement>(
      'li[data-entry-id]',
    ))
      if (!row.classList.contains('row-reveal'))
        rows.set(row.dataset['entryId']!, row);
    return rows;
  }
  /** FLIP "First": called by SessionState right before the move is sent. */
  private armFlip(): void {
    const drop = this.dropOrigin;
    this.dropOrigin = null;
    const viewport = this.scroll()?.nativeElement;
    if (!viewport) return;
    const rows = this.entryRows();
    // The drop indicator (3 px border) goes with the next render; measure
    // without it so rows that do not move do not glide by 3 px.
    if (drop)
      for (const row of rows.values())
        row.classList.remove('drop-before', 'drop-after');
    const layout = measureRows(viewport, rows);
    const line = drop ? this.dropLine(drop.target) : null;
    this.flip.arm(
      this.state.selected(),
      drop && line !== null ? startRowsAt(layout, drop.ids, line) : layout,
    );
    this.localMove = {
      until: Date.now() + FLIP_ARM_TTL_MS,
      ids: this.visibleEntries().map((entry) => entry.entryId),
      boxes: layout.boxes,
      frameTop: viewport.getBoundingClientRect().top,
    };
    const active = document.activeElement;
    this.flipFocus =
      active instanceof HTMLElement && active.closest('li[data-entry-id]')
        ? {
            target: active,
            until: Date.now() + FLIP_ARM_TTL_MS,
            rendered: false,
          }
        : null;
  }

  constructor() {
    // #286 AC6: a confirmed image write leaves its placeholder once this
    // stream displays the entry with its images.
    effect(() => {
      const view = this.imageView();
      if (!view.accountId || !this.state.imageOperations.confirmed().length)
        return;
      untracked(() => this.state.imageOperations.settle(view));
    });
    // #286 AC7: while selecting, a tap anywhere on a row only toggles it –
    // captured before images, chips, links or the text act on it.
    const selectionTap = (event: MouseEvent) => {
      if (!this.selecting()) return;
      const list = this.host.nativeElement.querySelector('ul.selecting');
      const id = list && selectionTapEntry(event.target, list);
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      if (this.suppressClick) {
        this.suppressClick = false;
        return;
      }
      if (!this.isPending(id)) this.selectEntry(id);
    };
    // Only the click of the long press itself is swallowed: a new pointer
    // gesture ends that (its click may have landed outside the rows).
    const freshGesture = () => {
      this.suppressClick = false;
    };
    const element = this.host.nativeElement;
    element.addEventListener('click', selectionTap, true);
    element.addEventListener('pointerdown', freshGesture, true);
    inject(DestroyRef).onDestroy(() => {
      element.removeEventListener('click', selectionTap, true);
      element.removeEventListener('pointerdown', freshGesture, true);
    });
    // #272 review: the composer picker closes once its create draft ends
    // (confirmed create, cleared or discarded) – not when opened before
    // typing, where no draft exists yet.
    let composerDraft = false;
    effect(() => {
      const draft = this.state.draft();
      const creating = draft?.kind === 'create';
      untracked(() => {
        if (composerDraft && !draft) this.composerImagesOpen.set(false);
        composerDraft = creating;
      });
    });
    // A new write result is no longer the one from before the dialog.
    effect(() => {
      const message = this.state.writeMessage();
      untracked(() => {
        if (message !== this.staleWrite()) this.staleWrite.set(null);
      });
    });
    afterRenderEffect(() => {
      const busy = this.state.saving() || this.reminders.saving();
      if (busy && this.editOpen()) untracked(() => this.keepEditFocus());
    });
    effect((cleanup) => {
      const zone = this.composerZone()?.nativeElement;
      const scroll = this.scroll()?.nativeElement;
      if (!zone || !scroll || typeof ResizeObserver === 'undefined') return;
      const measure = () => {
        const top = Math.max(
          scroll.getBoundingClientRect().top,
          window.visualViewport?.offsetTop ?? 0,
        );
        this.jumpFits.set(zone.getBoundingClientRect().top - 52 >= top);
      };
      const observer = new ResizeObserver(measure);
      observer.observe(this.host.nativeElement);
      observer.observe(zone);
      observer.observe(scroll);
      window.visualViewport?.addEventListener('resize', measure);
      window.visualViewport?.addEventListener('scroll', measure);
      measure();
      cleanup(() => {
        observer.disconnect();
        window.visualViewport?.removeEventListener('resize', measure);
        window.visualViewport?.removeEventListener('scroll', measure);
      });
    });
    const releaseComposer = this.nav.registerComposer(() => {
      const editor = this.editor()?.nativeElement;
      return this.shownDraft()?.kind !== 'edit' &&
        editor === document.activeElement
        ? editor
        : null;
    });
    inject(DestroyRef).onDestroy(releaseComposer);
    // #125: minute ticks only while an open timed due of today is shown.
    effect(() => {
      const clock = this.dueClock.clock();
      const zone = this.dueZone();
      const dues = this.state
        .entries()
        .flatMap((entry) =>
          entry.type === 'item' && entry.content.due
            ? [{ due: entry.content.due, checked: entry.content.checked }]
            : [],
        );
      const minutes = needsMinuteTicks(dues, clock, zone);
      untracked(() => this.dueClock.holdMinuteTicks(this, minutes));
    });
    inject(DestroyRef).onDestroy(() => this.dueClock.releaseMinuteTicks(this));
    // ADR-30 §5: no background refresh while rows are dragged.
    let releaseDrag: (() => void) | null = null;
    effect(() => {
      const dragging = this.dragging().size > 0;
      untracked(() => {
        if (dragging && !releaseDrag)
          releaseDrag = this.state.holdBackgroundRefresh();
        else if (!dragging && releaseDrag) {
          releaseDrag();
          releaseDrag = null;
        }
      });
    });
    inject(DestroyRef).onDestroy(() => releaseDrag?.());
    // Others' changes are announced politely, never as a status message.
    let externalChanges = this.state.externalChanges();
    effect(() => {
      const count = this.state.externalChanges();
      untracked(() => {
        if (count === externalChanges) return;
        externalChanges = count;
        this.announce(this.i18n.t('editor.externalChangesAnnounce'));
      });
    });
    // #199: selection and search are history layers; back closes them
    // first, and closing them here removes their history entry again.
    effect(() => {
      const selecting = this.selecting();
      untracked(() => {
        if (selecting)
          this.nav.openLayer('selection', () => this.exitSelection(true));
        else this.nav.closeLayer('selection');
      });
    });
    effect(() => {
      const open = this.searchOpen();
      untracked(() => {
        if (open) this.nav.openLayer('search', () => this.closeSearch());
        else this.nav.closeLayer('search');
      });
    });
    const stopFlip = this.state.onLocalOrderChange({
      before: () => this.armFlip(),
      // Rejected or unclear: the reload (maybe another order) just jumps.
      settled: (applied) => {
        if (applied) return;
        this.flip.cancel();
        this.localMove = null;
      },
      // The new order did not arrive: the next render (polling, maybe with
      // changes from elsewhere) is an ordinary one, without glide.
      reloaded: (ok) => {
        if (ok) return;
        this.flip.cancel();
        this.localMove = null;
        // No render follows: hand lost focus back once the handle is usable.
        if (this.flipFocus) this.flipFocus.rendered = true;
      },
    });
    inject(DestroyRef).onDestroy(stopFlip);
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
    let previousEntries: Entry[] | undefined;
    let previousStream = '';
    let previousVisible: string[] = [];
    let previousFilter = this.filter();
    let previousChecking: string | null = null;
    let pendingCheckFocus: string | null = null;
    afterRenderEffect(() => {
      const key = this.draftKey();
      const checking = this.state.checkSaving();
      const entries = this.state.entries();
      const stream = this.state.selected();
      const visible = this.visibleEntries();
      const filter = this.filter();
      const editOpen = this.editOpen();
      const canReturnFocus =
        this.state.ready() && !this.state.saving() && !this.state.uncertain();
      untracked(() => {
        this.syncEditDialog(editOpen);
        if (stream !== previousStream) {
          this.menuId.set(null);
          this.selection.set(new Set());
          this.selecting.set(false);
          this.detailsId.set(null);
          this.query.set('');
          this.filterSuspended.set(false);
          this.motion.finishAll();
          this.flip.cancel();
          this.flipFocus = null;
          this.dropOrigin = null;
          this.localMove = null;
          this.checkedHere.clear();
          this.removedAt.clear();
          this.cancelDrag?.();
          this.follow = true;
          this.anchor = null;
          previousStream = stream;
          this.pendingReturnFocus = null;
          this.explicitComposerBlur = false;
          previousDraft = '';
          previousVisible = [];
          this.lastFocusedRow = null;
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
          const move =
            this.localMove && Date.now() <= this.localMove.until
              ? this.localMove
              : null;
          this.localMove = null;
          if (viewport) {
            if (move) this.scrollAfterLocalMove(viewport, move, visible);
            else if (this.follow) {
              viewport.scrollTop = viewport.scrollHeight;
              // Layout can still change after this render (composer shrinks
              // after sending); settle on the real bottom one frame later.
              requestAnimationFrame(() => {
                if (this.follow) viewport.scrollTop = viewport.scrollHeight;
              });
            } else if (this.anchor) this.keepAnchor(viewport, this.anchor);
          }
          this.rememberScroll();
          previousEntries = entries;
          if (this.flipFocus) this.flipFocus.rendered = true;
          // FLIP "Last" and play, once the scroll position is final (no
          // later frame moves it), so every row glides once.
          if (this.flip.armed) {
            const rows = this.entryRows();
            if (viewport)
              this.flip.play(stream, measureRows(viewport, rows), rows);
            else this.flip.cancel();
          }
        }
        this.keepFocusAfterMove();
        // #187: the row's checkbox is disabled while its check is saved and
        // may lose focus; give it back afterwards (below).
        if (previousChecking && !checking) pendingCheckFocus = previousChecking;
        previousChecking = checking;
        if (key !== previousDraft) {
          if (key) {
            // A new draft owns the focus; a return target left over from the
            // previous draft must not steal it on a later render (#130).
            this.pendingReturnFocus = null;
            this.explicitComposerBlur = false;
            pendingCheckFocus = null;
            // #271: an edit draft focuses its dialog (syncEditDialog).
            if (key === 'create')
              this.editor()?.nativeElement.focus({ preventScroll: true });
          } else if (previousDraft) {
            // #287: Escape just dismissed this very composer on purpose;
            // do not schedule a refocus for the draft it was showing.
            if (previousDraft === 'create' && this.explicitComposerBlur)
              this.explicitComposerBlur = false;
            else this.pendingReturnFocus = previousDraft;
          }
          previousDraft = key;
        }
        // Entry rows, then queued creations: the order on screen.
        const queuedLive = this.waitingCreates().map(this.queuedKey);
        const ids = [
          ...visible.map((entry) => entry.entryId),
          ...this.visibleWaitingCreates().map(this.queuedKey),
        ];
        const shown = new Set(ids);
        if (ids.join('\n') !== previousVisible.join('\n')) {
          const live = new Set([
            ...entries.map((entry) => entry.entryId),
            ...queuedLive,
          ]);
          // Still in the stream but no longer shown: hidden by the filter.
          const hidden = previousVisible.filter(
            (id) => live.has(id) && !shown.has(id),
          );
          // Batch actions and the menu act only on visible rows.
          if ([...this.selection()].some((id) => !shown.has(id)))
            this.selection.set(
              new Set([...this.selection()].filter((id) => shown.has(id))),
            );
          const menu = this.menuId();
          if (menu && !shown.has(menu)) this.closeMenu(false);
          // A check change (not a filter change) hid rows: move focus that
          // was in a hidden row to the next visible row and say so.
          if (hidden.length && sameStreamFilter(filter, previousFilter)) {
            const checkedHere = hidden.filter((id) => this.takeLocalCheck(id));
            const active = document.activeElement;
            const focusLost =
              !active || active === document.body || !active.isConnected;
            // A collapsing row (AC 10) may still hold focus until moved.
            const activeRow = active?.closest<HTMLElement>(
              '[data-entry-id], [data-queued-key], [data-leaving-id]',
            );
            const activeId =
              activeRow?.dataset['entryId'] ??
              activeRow?.dataset['queuedKey'] ??
              activeRow?.dataset['leavingId'];
            const owner = hidden.find(
              (id) =>
                id === this.pendingReturnFocus ||
                id === activeId ||
                (focusLost && id === this.lastFocusedRow),
            );
            if (owner) {
              if (this.pendingReturnFocus === owner)
                this.pendingReturnFocus = null;
              this.focusRowOrFilter(
                nextVisibleNeighbour(previousVisible, owner, shown),
              );
            }
            // Only a check from this view is announced as such; a row
            // hidden otherwise (saved editor, another device) is announced
            // neutrally when it took the focus along, else not at all.
            if (checkedHere.length)
              this.announce(
                checkedHere.length === 1
                  ? this.i18n.t('editor.entryHiddenCheckedOne')
                  : this.i18n.t('editor.entriesHiddenCheckedOther', {
                      count: checkedHere.length,
                    }),
              );
            else if (owner)
              this.announce(
                hidden.length === 1
                  ? this.i18n.t('editor.entryHiddenOne')
                  : this.i18n.t('editor.entriesHiddenOther', {
                      count: hidden.length,
                    }),
              );
          }
          previousVisible = ids;
        }
        previousFilter = filter;
        const live = new Set(entries.map((entry) => entry.entryId));
        if (stream === this.rendered.stream) {
          const now = Date.now();
          // Entries only: queued keys are no deleted entries to restore.
          for (const id of this.rendered.entries)
            if (!live.has(id)) this.removedAt.set(id, now);
          for (const [id, at] of this.removedAt)
            if (now - at > 6_000) this.removedAt.delete(id);
        }
        if (this.rendered.source !== visible)
          this.beforeRendered = this.rendered;
        this.rendered = {
          source: visible,
          entries: live,
          stream,
          live: new Set([...live, ...queuedLive]),
          visible: shown,
          filter,
        };
        // A confirmed result clears the draft before reload/finally reenables
        // controls. Defer focus rather than attempting a disabled button once.
        if (this.pendingReturnFocus && canReturnFocus && !key) {
          const row =
            this.pendingReturnFocus === 'create'
              ? undefined
              : this.row(this.pendingReturnFocus);
          const target =
            this.pendingReturnFocus === 'create'
              ? this.editor()?.nativeElement
              : (row?.querySelector<HTMLElement>(this.editReturn) ??
                row?.querySelector<HTMLElement>('[data-edit]'));
          // Only restore focus that was lost with the editor; never steal it
          // from an element the user (or a test) focused meanwhile (#130).
          const active = document.activeElement;
          const focusLost =
            !active || active === document.body || !active.isConnected;
          if (!focusLost) this.pendingReturnFocus = null;
          else if (target && !target.matches(':disabled')) {
            target.focus({ preventScroll: true });
            this.pendingReturnFocus = null;
          }
        }
        if (pendingCheckFocus && canReturnFocus) {
          const id = pendingCheckFocus;
          pendingCheckFocus = null;
          const active = document.activeElement;
          const focusLost =
            !active || active === document.body || !active.isConnected;
          // Only focus lost with this row; a hidden row was handled above.
          if (focusLost && this.lastFocusedRow === id)
            this.row(id)
              ?.querySelector<HTMLElement>(
                'input[type="checkbox"]:not(:disabled)',
              )
              ?.focus({ preventScroll: true });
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
    // #262: a tapped reminder shows its entry once the stream is loaded.
    afterRenderEffect(() => {
      const handoff = this.nav.entryHandoff();
      const stream = this.state.selected();
      const ready = this.state.ready() || this.state.offlineSince() !== null;
      untracked(() => {
        if (!handoff || handoff.streamId !== stream || !ready) return;
        this.nav.entryHandoff.set(null);
        this.showEntry(handoff.entryId);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.motion.finishAll();
      this.flip.cancel();
      clearTimeout(this.announceTimer);
      this.cancelPress();
      this.cancelDrag?.();
      // An unused overview hit must not apply to a later visit (#179).
      this.nav.searchHandoff.set(null);
    });
  }
  /**
   * #262: scrolls a tapped reminder's entry into view and focuses it; a
   * filtered-out entry is shown by suspending the filter for this visit; a
   * deleted or inaccessible one is announced.
   */
  private showEntry(entryId: string): void {
    const entry = this.state.entries().find((e) => e.entryId === entryId);
    if (!entry) {
      this.announce(this.i18n.t('editor.entryNoLongerAvailable'));
      return;
    }
    if (!isEntryVisible(entry, this.filters.filter(), this.visibility(entry)))
      this.filterSuspended.set(true);
    requestAnimationFrame(() => {
      const row = this.row(entryId);
      row?.scrollIntoView?.({ block: 'center' });
      const target =
        row?.querySelector<HTMLElement>(
          'input[type="checkbox"]:not(:disabled)',
        ) ?? row;
      target?.focus({ preventScroll: true });
      this.rememberScroll();
    });
  }
  /**
   * #179: a content hit from the overview opens the stream search with the
   * same query and makes the first match in that entry the active hit.
   */
  private takeSearchHandoff(query: string, entryId: string): void {
    const entry = this.state.entries().find((e) => e.entryId === entryId);
    if (
      entry &&
      !isEntryVisible(entry, this.filters.filter(), this.visibility(entry))
    ) {
      // A hidden hit is shown by suspending the filter for this visit (#184).
      this.filterSuspended.set(true);
      this.announce(this.i18n.t('editor.filterSuspendedHint'));
    }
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
  /**
   * Focuses a row's checkbox (or its menu, or a queued row's button), else
   * the filter checkbox.
   */
  private focusRowOrFilter(id: string | null): void {
    const row = id ? this.row(id) : undefined;
    const target =
      row?.querySelector<HTMLElement>(
        'input[type="checkbox"]:not(:disabled)',
      ) ??
      row?.querySelector<HTMLElement>('[data-edit]') ??
      row?.querySelector<HTMLElement>('button:not(:disabled)') ??
      this.filterCheckbox()?.nativeElement;
    target?.focus({ preventScroll: true });
  }
  /** Scrolls so that `anchor` is again `offset` px below the frame top. */
  private keepAnchor(
    viewport: HTMLElement,
    anchor: { readonly id: string; readonly offset: number },
  ): void {
    const row = this.row(anchor.id);
    if (row)
      viewport.scrollTop +=
        row.getBoundingClientRect().top -
        viewport.getBoundingClientRect().top -
        anchor.offset;
  }
  /**
   * AC 11, the render of the user's own move. Same rows as before (a pure
   * reorder): the content height is unchanged, so the scroll position stays
   * (the anchor may be a swapped row, bottom-follow would fight the reveal).
   * Rows added or removed elsewhere meanwhile: a list following the bottom
   * stays at the bottom; otherwise keep a row in place that the move did not
   * touch, else the usual anchor. The focused moved
   * row is then revealed; nothing scrolls a frame later.
   */
  private scrollAfterLocalMove(
    viewport: HTMLElement,
    move: LocalMove,
    visible: readonly Entry[],
  ): void {
    const ids = visible.map((entry) => entry.entryId);
    if (!sameMembers(move.ids, ids)) {
      const anchor = steadyAnchor(move, ids) ?? this.anchor;
      if (this.follow) viewport.scrollTop = viewport.scrollHeight;
      else if (anchor) this.keepAnchor(viewport, anchor);
    }
    this.revealMovedRow(viewport);
  }
  /**
   * AC 11: a moved row that keeps the focus but left the visible area
   * (moved past the edge) comes back with the smallest scroll. Not if the
   * user put the focus somewhere else while saving.
   */
  private revealMovedRow(viewport: HTMLElement): void {
    const target = this.flipFocus?.target;
    const active = document.activeElement;
    const focusLost =
      !active || active === document.body || !active.isConnected;
    if (!target || (active !== target && !focusLost)) return;
    const row = target.closest<HTMLElement>('li[data-entry-id]');
    if (!row?.isConnected || typeof row.scrollIntoView !== 'function') return;
    const box = row.getBoundingClientRect();
    const view = visibleArea(viewport);
    if (box.top < view.top || box.bottom > view.bottom)
      row.scrollIntoView({ block: 'nearest' });
  }
  /**
   * AC 11: the moved row keeps the focus. Angular may move its element in
   * the DOM, and the handle is disabled while saving; once it is usable
   * again and focus has not gone anywhere else, put it back.
   */
  private keepFocusAfterMove(): void {
    const pending = this.flipFocus;
    if (!pending?.rendered) return;
    const active = document.activeElement;
    const lost = !active || active === document.body || !active.isConnected;
    if (
      !lost ||
      !pending.target.isConnected ||
      Date.now() > pending.until ||
      active === pending.target
    )
      this.flipFocus = null;
    else if (!pending.target.matches(':disabled')) {
      pending.target.focus({ preventScroll: true });
      this.flipFocus = null;
    }
  }
  /** An entry row by id or a queued row by its key. */
  private row(id: string): HTMLElement | undefined {
    return [
      ...this.host.nativeElement.querySelectorAll<HTMLElement>(
        '[data-entry-id], [data-queued-key]',
      ),
    ].find(
      (el) => el.dataset['entryId'] === id || el.dataset['queuedKey'] === id,
    );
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
    if (!this.shownDraft()) {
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
    if (
      event.target.value === '' &&
      !(event instanceof InputEvent && event.isComposing)
    )
      void this.clearComposer();
    this.schedulePreview(event);
  }
  /** #286 AC1: × at a composer preview drops only that local file. */
  protected removeComposerImage(id: string): void {
    const selection = this.composerSelection();
    if (!selection) return;
    selection.remove(id);
    this.state.composerImagesPending.set(selection.files().length > 0);
  }
  /** Picker's own close control; the focus returns to its toggle. */
  protected closeComposerImages(): void {
    this.composerImagesOpen.set(false);
    afterNextRender(
      () =>
        this.addMore()?.nativeElement.focus({
          preventScroll: true,
        }),
      { injector: this.injector },
    );
  }
  protected async clearComposer(): Promise<void> {
    if (
      (this.state.composerImageIds().length ||
        this.state.composerImagesPending()) &&
      !(await this.confirmDialog.confirm({
        message: this.i18n.t('editor.discardDraftImagesConfirm'),
        confirmLabel: this.i18n.t('editor.discard'),
        danger: true,
      }))
    )
      return;
    const type = this.composerType();
    if (!this.state.clearCreateDraft()) return;
    this.emptyComposerType.set(type);
    clearTimeout(this.composerPreviewTimer);
    this.composerPreviewHref.set(null);
    this.editor()?.nativeElement.focus({ preventScroll: true });
  }
  /** A converted paste is inserted as typing, but still previews at once. */
  private converting = false;
  /** #386: formatted HTML becomes markdown; else the browser pastes. */
  protected composerPaste(event: ClipboardEvent): void {
    // While input is refused, the plain paste is refused in beforeinput.
    if (
      this.shownDraft()
        ? this.state.saving() || !!this.state.uncertain()
        : this.composerBlocked()
    )
      return;
    this.converting = true;
    try {
      pasteMarkdown(event, this.composerType() === 'heading');
    } finally {
      this.converting = false;
    }
  }
  protected editPaste(event: ClipboardEvent): void {
    pasteMarkdown(event, this.state.draft()?.type === 'heading');
  }
  private schedulePreview(event: Event): void {
    clearTimeout(this.composerPreviewTimer);
    const text = this.state.draft()?.content.text ?? '';
    const first = entryLinks(text)[0]?.href ?? null;
    if (first === this.composerPreviewHref()) return;
    const pasted =
      this.converting ||
      (event instanceof InputEvent &&
        (event.inputType === 'insertFromPaste' ||
          event.inputType === 'insertFromDrop'));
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
    const refused = this.shownDraft()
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
    const draft = this.shownDraft();
    const refused = draft
      ? this.state.saving() || !!this.state.uncertain()
      : this.composerBlocked();
    if (refused) event.target.value = draft?.content.text ?? '';
    else if (draft?.kind === 'create' && event.target.value === '')
      void this.clearComposer();
  }
  protected toggleComposerMode(): void {
    if (
      this.state.composerImageIds().length ||
      this.state.composerImagesPending()
    )
      return;
    if (!this.shownDraft()) {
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
  // #202: price chip and the editor's price field; #271: a chip tap edits.
  protected readonly priceCurrencies = PRICE_CURRENCIES;
  /** Entry text for spoken names and alt texts (#386). */
  protected readonly plain = stripMarkdown;
  protected formatPrice(price: Price): string {
    return formatPriceFn(price, this.i18n.language());
  }
  protected formatPriceSpoken(price: Price): string {
    return formatPriceSpokenFn(price, this.i18n.language());
  }
  private readonly priceInputField =
    viewChild<ElementRef<HTMLInputElement>>('priceInput');
  protected priceOf(
    entry: Entry | Extract<OnlineCommand, { kind: 'create' }>,
  ): Price | undefined {
    return entry.type === 'item' ? entry.content.price : undefined;
  }
  /** #329: the price row's collapsed summary, same formatter as the chip. */
  protected priceRowSummary(content: { price?: Price }): string | null {
    return content.price ? this.formatPrice(content.price) : null;
  }
  /**
   * #232: username of the account that added a foreign item (mirrored
   * tail, name bottom left); null for own entries and for headings, which
   * stay unchanged.
   */
  protected foreignName(entry: Entry): string | null {
    return entry.type === 'item'
      ? (this.state.foreignCreators().get(entry.entryId) ?? null)
      : null;
  }
  /**
   * #237: the open stream counts as shared when the sharing state says so
   * (own stream with at least one member, or someone else's stream) or as
   * soon as it shows foreign entries.
   */
  protected readonly sharedStream = computed(() => {
    if (this.state.foreignCreators().size > 0) return true;
    const id = this.state.selected();
    const stream = this.state.streams().find((each) => each.streamId === id);
    return stream !== undefined && this.sharing.isShared(stream);
  });
  /**
   * #237: own username bottom right on own items of a shared stream; null
   * in private streams, for headings and foreign items, and without
   * creator information (older server or cache copy, AC 7).
   */
  protected ownName(entry: Entry): string | null {
    if (entry.type !== 'item' || !this.sharedStream()) return null;
    if (this.state.foreignCreators().has(entry.entryId)) return null;
    return this.state.ownCreatorName();
  }
  /** #232: "Hinzugefügt von" in the details of any foreign entry. */
  protected addedBy(entry: Entry): string | null {
    return this.state.foreignCreators().get(entry.entryId) ?? null;
  }
  // #125: due badge, details and the editor's due fields (#271: tappable).
  private readonly dueClock = inject(DueClock);
  /** Device zone, re-read with every clock tick (travel, settings). */
  protected readonly dueZone = computed(() => {
    this.dueClock.clock();
    return deviceTimeZone();
  });
  private readonly dueDateField =
    viewChild<ElementRef<HTMLInputElement>>('dueDateInput');
  private readonly dueTimeField =
    viewChild<ElementRef<HTMLInputElement>>('dueTimeInput');
  private readonly duePickerDate =
    viewChild<ElementRef<HTMLInputElement>>('duePickerDate');
  private readonly duePickerTime =
    viewChild<ElementRef<HTMLInputElement>>('duePickerTime');
  /** Polite notice for picker results that change no visible text field. */
  protected readonly dueNotice = noticeSignal(this.i18n);
  /** #355: the reason is stored as text, maybe before a language switch. */
  protected noticeReason(reason: string): string {
    return localizeNotice(reason, this.i18n.language());
  }
  protected dueOf(
    entry: Entry | Extract<OnlineCommand, { kind: 'create' }>,
  ): Due | undefined {
    return entry.type === 'item' ? entry.content.due : undefined;
  }
  protected dueBadgeOf(
    entry: Entry | Extract<OnlineCommand, { kind: 'create' }>,
  ): DueBadge | null {
    const due = this.dueOf(entry);
    if (!due || entry.type !== 'item') return null;
    return dueBadge(
      due,
      entry.content.checked,
      this.dueClock.clock(),
      this.dueZone(),
      this.i18n.language(),
    );
  }
  /**
   * #329: the Termin row's collapsed summary – the same text the due badge
   * shows, plus the shared reminder when one is set (reuses the same
   * formatter as the bell label).
   */
  protected dueRowSummary(content: {
    due?: Due;
    checked: boolean;
    remind?: Remind;
  }): string | null {
    if (!content.due) return null;
    const language = this.i18n.language();
    const badge = dueBadge(
      content.due,
      content.checked,
      this.dueClock.clock(),
      this.dueZone(),
      language,
    );
    const before = content.remind?.before;
    return before
      ? `${badge.label} · ${this.i18n.t('editor.reminderLegend')} ${formatRemindBefore(before, language)}`
      : badge.label;
  }
  /** Details dialog: full day, local time, state and the original zone. */
  protected dueDetails(entry: Entry): string | null {
    const due = this.dueOf(entry);
    const badge = this.dueBadgeOf(entry);
    if (!due || !badge) return null;
    return `${dueResolvedText(due, this.dueZone(), this.i18n.language())}${badge.overdue ? this.i18n.t('editor.dueOverdueSuffix') : ''}`;
  }
  /**
   * #262 (ADR-33 §7): bell on the due chip when the shared or the own
   * personal reminder exists; resting personal reminders show nothing
   * (no chip without a due).
   */
  protected reminderBell(
    entry: Entry | Extract<OnlineCommand, { kind: 'create' }>,
  ): string | null {
    if (entry.type !== 'item' || !entry.content.due) return null;
    const personal =
      'entryId' in entry ? this.reminders.of(entry.entryId) : undefined;
    return reminderBellLabel(
      entry.content.remind?.before,
      personal,
      this.i18n.language(),
    );
  }
  /** The shared row: always in shared streams, else only when one exists. */
  protected showSharedRemind(entryId: string): boolean {
    if (this.sharedStream()) return true;
    const entry = this.state.entries().find((e) => e.entryId === entryId);
    return (
      (entry?.type === 'item' && !!entry.content.remind) ||
      this.state.remindField().unit !== 'none'
    );
  }
  /** Preview of a row: the resolved time in this device's zone, or past. */
  protected remindPreview(
    due: Due | undefined,
    field: ReminderField,
    zone: string | undefined,
  ): string | null {
    if (!due) return null;
    const language = this.i18n.language();
    const parsed = parseReminderField(field, language);
    if (!parsed.ok || !parsed.before) return null;
    return this.previewText(due, parsed.before, zone ?? this.dueZone());
  }
  private previewText(due: Due, before: RemindBefore, zone: string) {
    return (
      reminderPreview(
        due,
        before,
        zone,
        this.dueZone(),
        this.dueClock.clock().nowMinute,
        this.i18n.language(),
      )?.text ?? null
    );
  }
  /** Zone the shared row's preview uses: stored if unchanged, else device. */
  protected sharedRemindZone(): string | undefined {
    const draft = this.state.draft();
    return draft?.type === 'item' ? draft.content.remind?.zone : undefined;
  }
  protected personalRemindZone(entryId: string): string | undefined {
    const stored = this.reminders.mine().get(entryId);
    const parsed = parseReminderField(
      this.reminders.field(),
      this.i18n.language(),
    );
    return parsed.ok &&
      parsed.before &&
      stored &&
      stored.before.value === parsed.before.value &&
      stored.before.unit === parsed.before.unit
      ? stored.zone
      : undefined;
  }
  /** Some row of the editor is set: say whether this device gets it. */
  protected remindAnySet(): boolean {
    return (
      this.state.remindField().unit !== 'none' ||
      this.reminders.field().unit !== 'none'
    );
  }
  protected remindValue(kind: 'shared' | 'personal', event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    if (kind === 'shared') this.state.setRemindValueText(event.target.value);
    else this.reminders.setValueText(event.target.value);
  }
  protected remindUnit(kind: 'shared' | 'personal', event: Event): void {
    if (!(event.target instanceof HTMLSelectElement)) return;
    const unit = event.target.value as ReminderChoice;
    if (!REMINDER_CHOICES.some((choice) => choice.value === unit)) return;
    if (kind === 'shared') this.state.setRemindUnit(unit);
    else this.reminders.setUnit(unit);
  }
  protected dueDateText(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.state.setDueDateText(event.target.value);
  }
  protected dueTimeText(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.state.setDueTimeText(event.target.value);
  }
  protected removeDue(): void {
    this.state.clearDue();
    this.dueNotice.set(this.i18n.t('editor.dueRemovedNotice'));
    this.dueDateField()?.nativeElement.focus({ preventScroll: true });
  }
  /** Keeps the focused field above the on-screen keyboard. */
  protected revealField(event: Event): void {
    if (event.target instanceof HTMLElement)
      event.target.scrollIntoView?.({ block: 'nearest' });
  }
  /**
   * Opens the native date/time picker of a rendered but invisible input
   * (ADR-32 §6), prefilled with the current valid field value. Without
   * `showPicker` or when it throws, the text field gets the focus.
   */
  protected openDuePicker(kind: 'date' | 'time'): void {
    const picker = (
      kind === 'date' ? this.duePickerDate() : this.duePickerTime()
    )?.nativeElement;
    if (!picker) return;
    const field = this.state.dueField();
    if (kind === 'date') {
      const parsed = parseDueDateInput(
        field.dateText,
        this.dueClock.clock().today,
        this.i18n.language(),
      );
      picker.value = parsed.ok ? parsed.date : '';
    } else {
      const parsed = parseDueTimeInput(field.timeText, this.i18n.language());
      if (parsed.ok) picker.value = parsed.time;
      else if (field.timeText.trim() === '') {
        // Date-only views do not tick hourly; refresh before seeding.
        this.dueClock.refresh();
        const hour = new Date(this.dueClock.clock().nowMinute).getHours();
        picker.value = `${String(hour).padStart(2, '0')}:00`;
      } else {
        this.focusDueField(kind);
        return;
      }
    }
    try {
      if (typeof picker.showPicker !== 'function')
        throw new Error('showPicker unsupported');
      picker.showPicker();
    } catch {
      this.focusDueField(kind);
    }
  }
  /** Picker result: read `.value` only; empty = „Löschen“ in the dialog. */
  protected duePicked(kind: 'date' | 'time', event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const value = event.target.value;
    if (kind === 'date') {
      if (value === '') {
        this.state.clearDue();
        this.dueNotice.set(this.i18n.t('editor.dueRemovedNotice'));
      } else if (isValidDueDate(value))
        this.state.setDueDateText(
          formatDueDateInput(value, this.i18n.language()),
        );
    } else if (value === '') {
      this.state.setDueTimeText('');
      this.dueNotice.set(this.i18n.t('editor.timeRemovedNotice'));
    } else {
      const parsed = parseDueTimeInput(value.slice(0, 5), this.i18n.language());
      if (parsed.ok) this.state.setDueTimeText(parsed.time);
    }
    this.focusDueField(kind);
  }
  /**
   * The native dialog closed without `change`/`cancel` (ADR-32 §6): focus
   * goes back to the text field, unless the user moved it elsewhere.
   */
  protected duePickerBlur(kind: 'date' | 'time', event: FocusEvent): void {
    if (event.relatedTarget === null) this.focusDueField(kind);
  }
  protected focusDueField(kind: 'date' | 'time'): void {
    (kind === 'date'
      ? this.dueDateField()
      : this.dueTimeField()
    )?.nativeElement.focus({ preventScroll: true });
  }
  protected priceText(event: Event): void {
    if (event.target instanceof HTMLInputElement)
      this.state.setPriceText(event.target.value);
  }
  /** Escape goes to the dialog (D1); Enter submits the form. */
  protected priceKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') this.editKey(event);
  }
  protected priceCurrency(event: Event): void {
    if (
      event.target instanceof HTMLSelectElement &&
      isPriceCurrency(event.target.value)
    )
      this.state.setPriceCurrency(event.target.value);
  }
  /** Submit of the inline editor: an invalid price or due keeps focus on its field. */
  protected async saveEdit(): Promise<void> {
    if (!this.reminders.saving()) this.startDialogWrite();
    await this.reminders.saveEdit();
    if (!this.state.draft()) return;
    if (this.state.priceField().error) {
      this.revealRow('price');
      this.priceInputField()?.nativeElement.focus({ preventScroll: true });
    } else {
      const field = this.state.dueField().errorField;
      if (field) {
        this.revealRow('due');
        this.focusDueField(field);
      }
    }
  }
  protected toggle(event: Event, entry: Entry): void {
    if (event.target instanceof HTMLInputElement && entry.type === 'item')
      event.target.checked = this.checkedOf(entry);
    this.noteLocalCheck(entry.entryId);
    void this.state.toggle(entry);
  }
  /**
   * Opens the edit dialog (#271). `returnTo` is the row control that gets
   * the focus back, `target` a chip's field (D3).
   */
  protected beginEdit(
    entry: Entry,
    returnTo = '.text-action',
    target: EditTarget | null = null,
  ): void {
    if (this.state.draft()) return;
    this.staleWrite.set(this.state.writeMessage() || null);
    this.editReturn = entry.type === 'heading' ? '[data-edit]' : returnTo;
    this.editTarget = target;
    this.state.beginEdit(entry);
    if (this.state.draft()?.kind !== 'edit') this.editTarget = null;
  }
  /**
   * #271 AC 6: a price or due chip opens the dialog at its field; in
   * selection mode it selects like the text.
   */
  protected chipTap(event: Event, entry: Entry, target: EditTarget): void {
    if (this.selecting()) {
      this.selectEntry(entry.entryId);
      return;
    }
    if (this.blocked() || this.isPending(entry.entryId)) return;
    event.stopPropagation();
    this.beginEdit(
      entry,
      target === 'price' ? '.price-chip' : '.due-badge',
      target,
    );
  }
  protected editKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    // One step at a time: an open „+“ menu closes first (see shortcut()).
    if (event.key === 'Escape' && this.addMenuOpen()) return;
    if (event.key === 'Escape' && this.shownDraft()?.kind !== 'edit') {
      event.preventDefault();
      event.stopPropagation();
      this.editor()?.nativeElement.blur();
      // Deliberate dismissal, not focus accidentally lost with a removed
      // row/editor (#130): mark it so the deferred render effect does not
      // reinterpret the resulting `document.activeElement === body` as
      // "lost" and steal focus back, or Back only re-blurs the composer
      // instead of navigating (#287).
      this.pendingReturnFocus = null;
      this.explicitComposerBlur = true;
      return;
    }
    // #271: Escape in the edit dialog is handled by the dialog (D1).
    if (event.key === 'Escape') return;
    // 229: an Android keyboard still composing.
    if (event.key === 'Enter' && event.keyCode === 229) return;
    if (this.continueList(event)) return;
    if (
      event.key === 'Enter' &&
      (!event.shiftKey || this.state.draft()?.type === 'heading')
    ) {
      event.preventDefault();
      void this.reminders.saveEdit();
    }
  }
  /** #386: Enter in a list line stays in the list instead of saving. */
  private continueList(event: KeyboardEvent): boolean {
    const field = event.target;
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      !(field instanceof HTMLTextAreaElement) ||
      this.state.draft()?.type !== 'item' ||
      this.state.saving() ||
      this.state.uncertain()
    )
      return false;
    const edit = listEnter(
      field.value,
      field.selectionStart,
      field.selectionEnd,
    );
    if (!edit) return false;
    event.preventDefault();
    replaceRange(field, edit.start, edit.end, edit.insert);
    return true;
  }
  protected selectEntry(id: string): void {
    if (this.blocked()) return;
    this.selecting.set(true);
    const next = new Set(this.selection());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selection.set(next);
  }
  /**
   * Ends selection mode. Focus inside the disappearing bar (or, after back,
   * nowhere) moves to a selected row, else the filter checkbox (#199).
   */
  protected exitSelection(byBack = false): void {
    const bar = this.host.nativeElement.querySelector('.selection-bar');
    const active = document.activeElement;
    const rescue =
      (!!active && !!bar?.contains(active)) ||
      (byBack && (!active || active === document.body));
    const [first = null] = this.selection();
    this.selecting.set(false);
    this.selection.set(new Set());
    if (!rescue) return;
    setTimeout(() => {
      const now = document.activeElement;
      if (!now || now === document.body || !now.isConnected)
        this.focusRowOrFilter(first);
    });
  }
  /**
   * #195: the one selected entry, for „Bearbeiten“ and „Details“ in the
   * selection bar (the row menu is hidden on touch).
   */
  protected readonly selectedEntry = computed(() => {
    const ids = this.selection();
    if (!this.selecting() || ids.size !== 1) return null;
    const [id] = ids;
    return this.visibleEntries().find((entry) => entry.entryId === id) ?? null;
  });
  protected readonly canEditSelected = computed(() => {
    const entry = this.selectedEntry();
    return !!entry && !this.blocked() && !this.isPending(entry.entryId);
  });
  /** Opens the edit dialog and leaves selection mode. */
  protected editSelected(): void {
    const entry = this.selectedEntry();
    if (!entry || !this.canEditSelected()) return;
    this.exitSelection();
    this.beginEdit(entry);
  }
  protected detailsSelected(event: Event): void {
    const entry = this.selectedEntry();
    if (entry) this.openDetails(entry, event);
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
  /**
   * #321 part B 6: a tap on any free area of a confirmed row's bubble
   * (padding beside the text, price-row/image-grid gaps, creator name)
   * opens the edit dialog, same as tapping the text itself. Selection mode
   * is handled by the capture listener (`selectionTap`) before this ever
   * runs; interactive children keep their own click handler and never
   * reach here unhandled (`freeAreaTap` excludes them).
   */
  protected lineTap(event: Event, entry: Entry): void {
    if (this.selecting()) return;
    const line = event.currentTarget;
    if (!(line instanceof Element) || !freeAreaTap(event.target, line)) return;
    if (this.blocked() || this.isPending(entry.entryId)) return;
    if (document.getSelection()?.toString()) return;
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    this.beginEdit(entry);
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
      this.announcement.set(this.i18n.t('editor.selectionStartedAnnounce'));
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
  /**
   * Selection inserts a toolbar and moves the touched row. Chromium can send
   * the compatibility click to the new control under the finger (e.g. Exit),
   * bypassing activate()'s click guard. Cancel it at the original touch end.
   */
  protected finishTouchPress(event: TouchEvent): void {
    if (!this.suppressClick) return;
    event.preventDefault();
    this.suppressClick = false;
  }
  // #273 (ADR-34 §6): „Verschieben“; state and dialog live in
  // item-transfer-*, this view only gates, opens and refocuses.
  protected readonly transfer = inject(ItemTransferState);
  private readonly transferButton =
    viewChild<ElementRef<HTMLButtonElement>>('transferButton');
  protected readonly transferRequests = signal(0);
  protected readonly transferStart = signal<TransferStart | null>(null);
  protected readonly transferBlock = computed(() => {
    const picked = transferSelection(this.visibleEntries(), this.selection());
    if (
      this.state.imageOperations.blocksTransfer(
        this.state.selected(),
        picked.entryIds,
      )
    )
      return this.i18n.t('editor.openImageOperationsFirst');
    const outbox = this.state.outbox;
    return transferBlockReason(
      {
        selectedCount: this.selection().size,
        hasHeading: picked.hasHeading,
        online:
          this.state.online() &&
          !this.state.offlineSince() &&
          !this.state.offlineUnconfirmed(),
        editorBusy: this.blocked(),
        queued:
          outbox.items().length > 0 || outbox.sentAwaitingRead().length > 0,
        undoActive: !!this.state.undo(),
        transferOpen: this.transfer.unsettled(),
      },
      this.i18n.language(),
    );
  });
  protected openTransfer(): void {
    if (this.transferBlock() || this.dragging().size) return;
    const picked = transferSelection(this.visibleEntries(), this.selection());
    if (!picked.entryIds.length) return;
    const source = this.state.selected();
    const ids = new Set(picked.entryIds);
    this.transferStart.set({
      sourceStreamId: source,
      sourceName:
        this.state.streams().find((stream) => stream.streamId === source)
          ?.name ?? '',
      entryIds: picked.entryIds,
      withDue: this.state
        .entries()
        .some(
          (entry) =>
            ids.has(entry.entryId) &&
            entry.type === 'item' &&
            !!entry.content.due,
        ),
    });
    this.transferRequests.update((count) => count + 1);
  }
  protected transferDismissed(done: boolean): void {
    // Focus is back on „Verschieben“ (native dialog), so ending the
    // selection moves it on to a row or the filter (#199 rescue).
    if (done) {
      this.exitSelection();
      return;
    }
    this.transferButton()?.nativeElement.focus({ preventScroll: true });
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
    if (!entry) return;
    // Opened from the selection bar (#195): editing ends the selection.
    if (this.selecting()) this.exitSelection();
    this.beginEdit(entry, '[data-edit]');
  }
  /** Closes the search (back button, #199); focus goes to its toggle. */
  private closeSearch(): void {
    if (this.searchOpen()) this.toggleSearch();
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
    // #271: Escape in a dialog (edit, settings, details …) belongs to that
    // dialog only; the selection or search below stays (one step a time).
    if (
      event.key === 'Escape' &&
      event.target instanceof Element &&
      event.target.closest('dialog[open]')
    )
      return;
    if (event.key === 'Escape' && this.addMenuOpen()) {
      event.preventDefault();
      this.closeAddMenu();
      return;
    }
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
    // Positions in the full order; neighbours among the visible rows (#184).
    const order = this.state.entries().map((e) => e.entryId);
    const next = moveByKey(
      order,
      new Set(this.visibleEntries().map((e) => e.entryId)),
      ids,
      event.key === 'ArrowUp',
    );
    if (next !== order) void this.state.reorder(next);
  }
  /**
   * The drop line on screen, measured once the indicator border is gone
   * (it would shift the line by its width).
   */
  private dropLine(target: { id: string; after: boolean }): number | null {
    const box = this.row(target.id)?.getBoundingClientRect();
    return box ? (target.after ? box.bottom : box.top) : null;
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
      else if (target) {
        const order = entries.map((e) => e.entryId);
        // AC 11: the dropped rows glide from the drop line.
        this.dropOrigin = {
          ids: order.filter((entryId) => ids.has(entryId)),
          target,
        };
        void this.state.reorder(
          moveEntries(order, ids, target.id, target.after),
        );
        this.dropOrigin = null;
      }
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
