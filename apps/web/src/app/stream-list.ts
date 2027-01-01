import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  CdkDrag,
  CdkDropList,
  CdkDropListGroup,
  type CdkDragDrop,
  type CdkDragMove,
} from '@angular/cdk/drag-drop';
import { NgTemplateOutlet } from '@angular/common';
import {
  CONTRACT_LIMITS,
  buildFolderOverview,
  type Folder,
  type FolderOverviewEntry,
  type SearchHit,
  type StreamSummary,
  stripMarkdown,
} from '@dream-stream/contracts';
import { activityLabel } from './activity-time';
import { ArchivedStreamsState } from './archived-streams-state';
import { CrossSearch, type CrossSearchResult } from './cross-search';
import { DueClock } from './due-clock';
import { FolderMoveDialog } from './folder-move-dialog';
import { FolderNameDialog } from './folder-name-dialog';
import { FolderStateService } from './folder-state';
import { HiddenOpenCountsState } from './hidden-open-counts-state';
import { PinnedStreamsState } from './pinned-streams-state';
import { StreamPreviewState } from './stream-preview-state';
import { ApiFailure, NetworkFailure, type Stream } from './read-api';
import { buildSnippet, type Snippet } from './search-snippet';
import { SessionState } from './session-state';
import { SharedMarker } from './shared-marker';
import { StreamAvatar } from './stream-avatar';
import { StreamIconState } from './stream-icon-state';
import { creationOrderLabels, sortedByActivity } from './stream-order';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/** Wait after the last keystroke before the content search runs (AC 5). */
export const CONTENT_SEARCH_DEBOUNCE_MS = 250;
/** #307: touch needs a long press before dragging starts; mouse not. */
export const FOLDER_DRAG_START_DELAY = { touch: 400, mouse: 0 };

type ContentState =
  { readonly kind: 'idle' } | { readonly kind: 'loading' } | CrossSearchResult;

interface ContentRow {
  readonly hit: SearchHit;
  /** For the shared marker (ADR-30 §7: hits name stream and symbol). */
  readonly stream: Stream | undefined;
  readonly snippet: Snippet;
  readonly kindLabel: string;
}

/** A single stream, wherever it is shown (top level or inside a folder). */
export interface OverviewStreamRow {
  readonly stream: StreamSummary;
  readonly label: string;
  /** ADR-44: pinned by this account; never marked in search results. */
  readonly pinned: boolean;
  /** `null` at the top level (or while inside the owning folder). */
  readonly folderId: string | null;
  /**
   * #307: set only for a top-level search hit that came from inside a
   * folder, so the row can show the folder name as a suffix.
   */
  readonly folderName: string | null;
  /** #420 (ADR-45): preview data; `null` renders nothing. */
  readonly lastText: string | null;
  readonly lastBy: string | null;
  readonly openCount: number | null;
}

export interface OverviewFolderRow {
  readonly kind: 'folder';
  readonly folder: Folder;
  /** Every stream inside, even one not shown in the icon. */
  readonly totalCount: number;
  /**
   * #327: the folder's icon-stack front layer shows this stream's
   * avatar (first of the folder's activity-sorted streams, same order
   * `buildFolderOverview` already applies, ADR-36 §3); `undefined` for
   * an empty folder (shows the folder initial instead, ADR-36 §4).
   */
  readonly topStream: StreamSummary | undefined;
}
export type OverviewRow =
  OverviewFolderRow | ({ kind: 'stream' } & OverviewStreamRow);

/** ADR-44: pinned streams lead their level; both parts keep their order. */
function pinnedFirst(rows: OverviewRow[]): OverviewRow[] {
  const leads = (row: OverviewRow) => row.kind === 'stream' && row.pinned;
  return [...rows.filter(leads), ...rows.filter((row) => !leads(row))];
}

/**
 * Searchable list of the user's streams (chat-list style entry screen).
 * #307 (follow-up to ADR-36/#283 part 2): folders are entered rather than
 * expanded in place. At the top level, folders and unassigned streams are
 * mixed, ordered by activity (`buildFolderOverview`); inside a folder only
 * its own streams are shown, with a „← Ordnername“ header in place of the
 * title. Stream names are filtered immediately, entry contents of all
 * streams are searched debounced below in „In Einträgen“ (#179, ADR-27).
 */
@Component({
  selector: 'app-stream-list',
  imports: [
    SharedMarker,
    StreamAvatar,
    FolderNameDialog,
    FolderMoveDialog,
    CdkDropList,
    CdkDropListGroup,
    CdkDrag,
    NgTemplateOutlet,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-list.html',
  styleUrl: './stream-list.css',
})
export class StreamList {
  protected readonly i18n = inject(I18n);
  protected readonly session = inject(SessionState);
  protected readonly nav = inject(StreamNav);
  protected readonly folderState = inject(FolderStateService);
  private readonly archive = inject(ArchivedStreamsState);
  private readonly pins = inject(PinnedStreamsState);
  private readonly previewState = inject(StreamPreviewState);
  private readonly hiddenCounts = inject(HiddenOpenCountsState);
  protected readonly hiddenCountIds = this.hiddenCounts.hiddenIds;
  /** Streams with a running open count write. */
  protected readonly togglingCount = signal<ReadonlySet<string>>(new Set());
  private destroyed = false;
  protected readonly streamIconState = inject(StreamIconState);
  private readonly crossSearch = inject(CrossSearch);
  private readonly clock = inject(DueClock);
  protected readonly plain = stripMarkdown;
  readonly create = output<void>();
  /** Longer queries would be rejected by the server contract (ADR-27). */
  protected readonly queryMaxLength = CONTRACT_LIMITS.search.queryMaxLength;
  /** Kept in StreamNav so the results are back after leaving a stream. */
  protected readonly query = this.nav.overviewQuery;
  protected readonly trimmedQuery = computed(() => this.query().trim());
  protected readonly dragStartDelay = FOLDER_DRAG_START_DELAY;
  /** A drop target that never holds draggable items of its own. */
  protected readonly noDragItems: OverviewStreamRow[] = [];
  /**
   * #321: stream-row lists and the entered-folder list never accept a
   * drag from a sibling list — only folder rows and the „← Ordnername“
   * header do. This removes the reorder look (placeholder jumping into
   * another row's list) while still letting that row return to its own
   * list on drop/escape.
   */
  protected readonly noEnter = (): boolean => false;
  /** Highlighted drop target under the pointer (`isPointerOverContainer`). */
  protected readonly dropTarget = signal<string | null>(null);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly openFolderMenu = signal<string | null>(null);
  protected readonly openStreamMenu = signal<string | null>(null);
  protected readonly notice = noticeSignal(this.i18n);
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Folder to focus once it reappears after leaving it (#307 AC: focus). */
  private focusFolderOnReturn: string | null = null;

  private readonly accountId = computed(
    () => this.session.account()?.accountId ?? null,
  );
  /** ADR-40: the archived ones among the account's streams. */
  private readonly archivedStreams = computed(() => {
    const ids = this.archive.archivedIds();
    return this.session.streams().filter((s) => ids.has(s.streamId));
  });
  /** Only at the top level, and only while there is something to switch to. */
  protected readonly showArchiveToggle = computed(
    () =>
      this.nav.archiveOpen() ||
      (!this.nav.currentFolderId() && this.archivedStreams().length > 0),
  );
  protected readonly titleKey = computed(() =>
    this.nav.archiveOpen() ? 'streams.archive.title' : 'streams.list.title',
  );
  protected readonly pinnedIds = inject(PinnedStreamsState).pinnedIds;
  /** Streams with a running archive or restore write. */
  protected readonly archiving = signal<ReadonlySet<string>>(new Set());
  private readonly rawOverview = computed<FolderOverviewEntry[]>(() => {
    const archived = this.archive.archivedIds();
    return buildFolderOverview(
      this.folderState.folders(),
      this.folderState.assignments(),
      this.session.streams().filter((s) => !archived.has(s.streamId)),
    );
  });
  /** The entered folder's own record, or `null` at the top level. */
  /** Remembers whether the entered folder was ever seen in the state. */
  private enteredFolderSeen = false;
  protected readonly currentFolder = computed<Folder | null>(() => {
    const id = this.nav.currentFolderId();
    if (!id) return null;
    return this.folderState.folders().find((f) => f.folderId === id) ?? null;
  });

  /**
   * #307: inside a folder, only its own streams (filtered by the search
   * field, which then searches just this folder). At the top level,
   * folders and unassigned streams mixed; a query shows matching streams
   * flat (with their folder's name as a suffix) and folders whose own
   * name matches as a folder row.
   */
  protected readonly rows = computed<OverviewRow[]>(() => {
    const needle = this.trimmedQuery().toLocaleLowerCase(this.i18n.locale());
    const searching = !!needle;
    const streams = this.session.streams();
    const labels = creationOrderLabels(streams);
    const pinnedIds = this.pins.pinnedIds();
    const previews = this.previewState.previews();
    const hiddenCounts = this.hiddenCounts.hiddenIds();
    const matches = (label: string) =>
      label.toLocaleLowerCase(this.i18n.locale()).includes(needle);
    const toRow = (
      stream: StreamSummary,
      folderId: string | null,
      folderName: string | null = null,
    ): OverviewStreamRow => ({
      stream,
      label: labels.get(stream.streamId) ?? stream.name,
      pinned:
        !searching && !this.nav.archiveOpen() && pinnedIds.has(stream.streamId),
      folderId,
      folderName,
      lastText: previews.get(stream.streamId)?.last?.text ?? null,
      lastBy: previews.get(stream.streamId)?.last?.by ?? null,
      openCount: hiddenCounts.has(stream.streamId)
        ? null
        : (previews.get(stream.streamId)?.openCount ?? null),
    });
    const overview = this.rawOverview();
    if (this.nav.archiveOpen()) {
      const folderNames = new Map(
        this.folderState.folders().map((f) => [f.folderId, f.name]),
      );
      const assigned = new Map(
        this.folderState.assignments().map((a) => [a.streamId, a.folderId]),
      );
      return sortedByActivity(this.archivedStreams())
        .map((s) =>
          toRow(
            s,
            null,
            folderNames.get(assigned.get(s.streamId) ?? '') ?? null,
          ),
        )
        .filter((row) => !searching || matches(row.label))
        .map((row) => ({ kind: 'stream' as const, ...row }));
    }
    const folderId = this.nav.currentFolderId();
    if (folderId) {
      const entry = overview.find(
        (e) => e.kind === 'folder' && e.folder.folderId === folderId,
      );
      if (!entry || entry.kind !== 'folder') return [];
      return pinnedFirst(
        entry.streams
          .map((s) => toRow(s, folderId))
          .filter((row) => !searching || matches(row.label))
          .map((row) => ({ kind: 'stream' as const, ...row })),
      );
    }
    const out: OverviewRow[] = [];
    for (const entry of overview) {
      if (entry.kind === 'stream') {
        const row = toRow(entry.stream, null);
        if (!searching || matches(row.label))
          out.push({ kind: 'stream', ...row });
        continue;
      }
      if (searching && matches(entry.folder.name)) {
        out.push({
          kind: 'folder',
          folder: entry.folder,
          totalCount: entry.streams.length,
          topStream: entry.streams[0],
        });
        continue;
      }
      if (!searching) {
        out.push({
          kind: 'folder',
          folder: entry.folder,
          totalCount: entry.streams.length,
          topStream: entry.streams[0],
        });
        continue;
      }
      // Searching, folder name itself did not match: show matching
      // streams inside it flat, with the folder name as a suffix.
      for (const stream of entry.streams) {
        const row = toRow(stream, null, entry.folder.name);
        if (matches(row.label)) out.push({ kind: 'stream', ...row });
      }
    }
    return pinnedFirst(out);
  });
  protected readonly content = signal<ContentState>({ kind: 'idle' });
  /** Query the shown content result belongs to (used for highlighting). */
  private readonly searchedQuery = signal('');
  protected readonly contentRows = computed<ContentRow[]>(() => {
    const state = this.content();
    if (state.kind !== 'online' && state.kind !== 'offline') return [];
    const query = this.searchedQuery();
    const streams = new Map(
      this.session.streams().map((stream) => [stream.streamId, stream]),
    );
    return state.hits.map((hit) => ({
      hit,
      stream: streams.get(hit.streamId),
      snippet: buildSnippet(stripMarkdown(hit.text), query),
      kindLabel:
        hit.type === 'heading'
          ? this.i18n.t('streams.list.kindHeading')
          : hit.checked
            ? this.i18n.t('streams.list.kindDone')
            : this.i18n.t('streams.list.kindEntry'),
    }));
  });
  /** „Offline – veraltet, Stand von …“ for a result from the read cache. */
  protected readonly staleLabel = computed(() => {
    const state = this.content();
    if (state.kind !== 'offline') return '';
    const time = new Date(state.savedAt);
    const today = new Date().toDateString() === time.toDateString();
    const stamp = time.toLocaleString(this.i18n.locale(), {
      ...(today ? {} : { day: '2-digit', month: '2-digit' }),
      hour: '2-digit',
      minute: '2-digit',
    });
    return this.i18n.t('streams.list.staleOffline', { stamp });
  });
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sequence = 0;

  constructor() {
    // A folder deleted elsewhere (other device/tab) while entered: leave it
    // instead of showing an empty view without a way back. Only after it was
    // seen once, so a not-yet-loaded folder state does not exit early.
    effect(() => {
      const id = this.nav.currentFolderId();
      const present = !!id && this.currentFolder() !== null;
      untracked(() => {
        if (!id) {
          this.enteredFolderSeen = false;
          return;
        }
        if (present) this.enteredFolderSeen = true;
        else if (this.enteredFolderSeen) {
          this.enteredFolderSeen = false;
          this.nav.exitFolder();
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      clearTimeout(this.timer);
      clearTimeout(this.noticeTimer);
      this.sequence++;
      document.removeEventListener('click', this.onDocumentClick);
      document.removeEventListener('keydown', this.onDocumentKeydown);
    });
    document.addEventListener('click', this.onDocumentClick);
    document.addEventListener('keydown', this.onDocumentKeydown);
    // Back from a stream: show the results for the kept query again.
    const initial = this.trimmedQuery();
    if (initial) void this.runSearch(initial);
    // Transfer cache notifications also invalidate already shown search hits.
    let cacheVersion = this.crossSearch.changes();
    effect(() => {
      const version = this.crossSearch.changes();
      untracked(() => {
        if (version === cacheVersion) return;
        cacheVersion = version;
        const query = this.trimmedQuery();
        if (query) void this.runSearch(query);
      });
    });
    // A logout or account switch drops results that belong to the old account.
    let accountId = this.session.account()?.accountId;
    effect(() => {
      const current = this.session.account()?.accountId;
      untracked(() => {
        if (current === accountId) return;
        accountId = current;
        clearTimeout(this.timer);
        this.sequence++;
        this.content.set({ kind: 'idle' });
      });
    });
    // ADR-40: the archive filter or the archive itself changed – the shown
    // hits no longer fit, so a query is searched again at once.
    let archiveOpen = this.nav.archiveOpen();
    let archivedIds = this.archive.archivedIds();
    effect(() => {
      const open = this.nav.archiveOpen();
      const ids = this.archive.archivedIds();
      untracked(() => {
        if (open === archiveOpen && ids === archivedIds) return;
        archiveOpen = open;
        archivedIds = ids;
        clearTimeout(this.timer);
        this.openStreamMenu.set(null);
        const query = this.trimmedQuery();
        if (query) void this.runSearch(query);
      });
    });
    // Focus the folder row once it reappears after returning from it.
    effect(() => {
      const folderId = this.focusFolderOnReturn;
      if (!folderId || this.nav.currentFolderId()) return;
      this.rows();
      untracked(() => {
        this.focusFolderOnReturn = null;
        afterNextRender(
          () => {
            this.focusTrigger(`folder:${folderId}`);
          },
          { injector: this.injector },
        );
      });
    });
  }

  private readonly onDocumentClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return;
    if (
      this.openFolderMenu() &&
      !event.target.closest('.folder-menu, .folder-menu-trigger')
    )
      this.openFolderMenu.set(null);
    if (
      this.openStreamMenu() &&
      !event.target.closest('.stream-menu, .stream-menu-trigger')
    )
      this.openStreamMenu.set(null);
  };

  /** Escape closes an open row menu and returns focus to its trigger. */
  private readonly onDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    const folderId = this.openFolderMenu();
    const streamId = this.openStreamMenu();
    if (!folderId && !streamId) return;
    event.preventDefault();
    this.closeMenus();
    if (folderId) this.focusTrigger(`folder:${folderId}`);
    else if (streamId) this.focusTrigger(`stream:${streamId}`);
  };

  private closeMenus(): void {
    this.openFolderMenu.set(null);
    this.openStreamMenu.set(null);
  }

  /** Focuses the trigger of a row menu, if it is still rendered. */
  private focusTrigger(key: string): boolean {
    const trigger = this.host.nativeElement.querySelector<HTMLElement>(
      `[data-menu-for="${CSS.escape(key)}"]`,
    );
    trigger?.focus();
    return !!trigger;
  }

  /** Moves focus into a freshly opened row menu (first enabled action). */
  private focusMenu(key: string): void {
    afterNextRender(
      () => {
        this.host.nativeElement
          .querySelector<HTMLElement>(
            `[data-menu="${CSS.escape(key)}"] button:not([disabled])`,
          )
          ?.focus();
      },
      { injector: this.injector },
    );
  }

  protected input(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    this.query.set(event.target.value);
    clearTimeout(this.timer);
    const query = this.trimmedQuery();
    if (!query) {
      this.sequence++;
      this.content.set({ kind: 'idle' });
      return;
    }
    this.timer = setTimeout(
      () => void this.runSearch(query),
      CONTENT_SEARCH_DEBOUNCE_MS,
    );
  }

  private async runSearch(query: string): Promise<void> {
    const sequence = ++this.sequence;
    const generation = this.session.sessionGeneration();
    this.content.set({ kind: 'loading' });
    const open = this.nav.archiveOpen();
    const result = await this.crossSearch.search(
      query,
      open ? 'only' : 'exclude',
    );
    // Only the newest query of the same session and view may show its answer.
    if (
      sequence !== this.sequence ||
      generation !== this.session.sessionGeneration() ||
      open !== this.nav.archiveOpen()
    )
      return;
    this.searchedQuery.set(query);
    this.content.set(result);
  }

  /** Time of the last activity; relabelled when the day changes. */
  protected activity(stream: StreamSummary): string {
    return activityLabel(
      stream.lastActivityAt ?? stream.createdAt,
      this.clock.clock().today,
      this.i18n.language(),
    );
  }

  protected open(streamId: string): void {
    void this.nav.open(streamId);
  }

  protected openHit(hit: SearchHit): void {
    void this.nav.openSearchHit(
      hit.streamId,
      hit.entryId,
      this.searchedQuery(),
    );
  }

  private showNotice(text: string): void {
    this.notice.set(text);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(''), 6_000);
  }

  // --- Stream pins (ADR-44) ---------------------------------------------

  /** No success message: the row moves and shows its marker. */
  protected async setPinned(row: OverviewStreamRow): Promise<void> {
    const streamId = row.stream.streamId;
    const key = `stream:${streamId}`;
    const pinned = !this.pins.pinnedIds().has(streamId);
    this.openStreamMenu.set(null);
    this.focusTrigger(key);
    const accountId = this.accountId();
    if (!accountId || !this.session.streamsEditable()) return;
    const generation = this.session.sessionGeneration();
    const current = () =>
      accountId === this.accountId() &&
      generation === this.session.sessionGeneration();
    try {
      await this.pins.setPinned(accountId, streamId, pinned);
    } catch (error) {
      const full =
        error instanceof ApiFailure && (await error.code()) === 'PIN_LIMIT';
      if (current())
        this.showNotice(
          this.i18n.t(
            full
              ? 'streams.list.pinLimit'
              : error instanceof NetworkFailure
                ? 'streams.noConnection'
                : pinned
                  ? 'streams.list.pinFailed'
                  : 'streams.list.unpinFailed',
          ),
        );
      return;
    }
    // The row moved; keep the focus on it unless the user went elsewhere.
    if (current() && !this.destroyed)
      afterNextRender(
        () => {
          const active = document.activeElement;
          if (!active || active === document.body) this.focusTrigger(key);
        },
        { injector: this.injector },
      );
  }

  // --- Open count per stream (ADR-46) -----------------------------------

  /** No success message: the count disappears or comes back. */
  protected async toggleOpenCount(row: OverviewStreamRow): Promise<void> {
    const streamId = row.stream.streamId;
    const hidden = !this.hiddenCounts.hiddenIds().has(streamId);
    this.openStreamMenu.set(null);
    this.focusTrigger(`stream:${streamId}`);
    const accountId = this.accountId();
    if (!accountId || !this.session.streamsEditable()) return;
    if (this.togglingCount().has(streamId)) return;
    const generation = this.session.sessionGeneration();
    this.togglingCount.update((ids) => new Set(ids).add(streamId));
    try {
      await this.hiddenCounts.setHidden(accountId, streamId, hidden);
    } catch (error) {
      if (
        accountId === this.accountId() &&
        generation === this.session.sessionGeneration()
      )
        this.showNotice(
          this.i18n.t(
            error instanceof NetworkFailure
              ? 'streams.noConnection'
              : 'streams.openCount.failed',
          ),
        );
    } finally {
      this.togglingCount.update(
        (ids) => new Set([...ids].filter((id) => id !== streamId)),
      );
    }
  }

  // --- Stream archive (ADR-40) ------------------------------------------

  protected toggleArchive(): void {
    if (this.nav.archiveOpen()) this.nav.exitArchive();
    else this.nav.enterArchive();
  }

  /** Archives or restores at once: reversible, so no question and no success. */
  protected async setArchived(
    row: OverviewStreamRow,
    archived: boolean,
  ): Promise<void> {
    const streamId = row.stream.streamId;
    const key = `stream:${streamId}`;
    this.openStreamMenu.set(null);
    this.focusTrigger(key);
    const accountId = this.accountId();
    if (!accountId || !this.session.streamsEditable()) return;
    if (this.archiving().has(streamId)) return;
    const generation = this.session.sessionGeneration();
    const current = () =>
      accountId === this.accountId() &&
      generation === this.session.sessionGeneration();
    // Row order before the row disappears, for the focus afterwards.
    const keys = [
      ...this.host.nativeElement.querySelectorAll<HTMLElement>(
        '[data-menu-for]',
      ),
    ].map((trigger) => trigger.dataset['menuFor']!);
    this.archiving.update((ids) => new Set(ids).add(streamId));
    try {
      await this.archive.setArchived(accountId, streamId, archived);
    } catch (error) {
      if (current())
        this.showNotice(
          this.i18n.t(
            error instanceof NetworkFailure
              ? 'streams.noConnection'
              : archived
                ? 'streams.archive.failed'
                : 'streams.archive.restoreFailed',
          ),
        );
      return;
    } finally {
      this.archiving.update(
        (ids) => new Set([...ids].filter((id) => id !== streamId)),
      );
    }
    if (current() && !this.destroyed) this.focusAfterRemoval(keys, key);
  }

  /**
   * The acted-on row is gone: next row, else previous row, else the archive
   * toggle, else the search field. Focus the user moved elsewhere stays.
   */
  private focusAfterRemoval(keys: readonly string[], removed: string): void {
    const at = keys.indexOf(removed);
    const candidates = [...keys.slice(at + 1), ...keys.slice(0, at).reverse()];
    afterNextRender(
      () => {
        const active = document.activeElement;
        if (active && active !== document.body) return;
        const host = this.host.nativeElement;
        for (const key of candidates) {
          const trigger = host.querySelector<HTMLElement>(
            `[data-menu-for="${CSS.escape(key)}"]`,
          );
          if (!trigger) continue;
          // The row itself; a locked stream row leaves its menu button.
          const row = trigger.previousElementSibling as HTMLButtonElement;
          (row.disabled ? trigger : row).focus();
          return;
        }
        const fallback =
          host.querySelector<HTMLElement>('.archive-toggle') ??
          host.querySelector<HTMLElement>('input[type=search]');
        fallback?.focus();
      },
      { injector: this.injector },
    );
  }

  // --- Folder navigation (#307) ---------------------------------------

  protected enterFolder(folderId: string): void {
    this.nav.enterFolder(folderId);
  }

  protected exitFolder(): void {
    const folderId = this.nav.currentFolderId();
    if (!folderId) return;
    this.focusFolderOnReturn = folderId;
    this.nav.exitFolder();
  }

  // --- Folder management ------------------------------------------------

  protected toggleFolderMenu(folderId: string, event: Event): void {
    event.stopPropagation();
    const open = this.openFolderMenu() !== folderId;
    this.openStreamMenu.set(null);
    this.openFolderMenu.set(open ? folderId : null);
    if (open) this.focusMenu(`folder:${folderId}`);
  }

  protected toggleStreamMenu(streamId: string, event: Event): void {
    event.stopPropagation();
    const open = this.openStreamMenu() !== streamId;
    this.openFolderMenu.set(null);
    this.openStreamMenu.set(open ? streamId : null);
    if (open) this.focusMenu(`stream:${streamId}`);
  }

  protected renameFolder(folder: Folder, dialog: FolderNameDialog): void {
    this.openFolderMenu.set(null);
    this.focusTrigger(`folder:${folder.folderId}`);
    dialog.openRename(folder.folderId, folder.name);
  }

  /**
   * #340: the rename dialog only knows the folder id (it has no Folder
   * reference of its own); resolve it here and reuse `deleteFolder` as-is.
   */
  protected onFolderDeleteRequested(folderId: string): void {
    const folder = this.folderState
      .folders()
      .find((f) => f.folderId === folderId);
    if (folder) void this.deleteFolder(folder);
  }

  protected async deleteFolder(folder: Folder): Promise<void> {
    this.openFolderMenu.set(null);
    this.focusTrigger(`folder:${folder.folderId}`);
    const accountId = this.accountId();
    if (!accountId) return;
    const wasEntered = this.nav.currentFolderId() === folder.folderId;
    try {
      await this.folderState.deleteFolder(accountId, folder.folderId);
      if (wasEntered) {
        // #307 AC: deleting the entered folder returns to the top level.
        this.nav.exitFolder();
        // The folder no longer exists: focus the first row of the top level.
        afterNextRender(
          () => {
            this.host.nativeElement
              .querySelector<HTMLElement>(
                'button.row:not([disabled]), button.folder-row',
              )
              ?.focus();
          },
          { injector: this.injector },
        );
      } else {
        // The folder row is gone: keep focus in the list instead of <body>.
        afterNextRender(
          () => {
            if (this.focusTrigger(`folder:${folder.folderId}`)) return;
            this.host.nativeElement
              .querySelector<HTMLElement>('button.row:not([disabled])')
              ?.focus();
          },
          { injector: this.injector },
        );
      }
    } catch {
      this.showNotice(this.i18n.t('streams.noConnection'));
      return;
    }
    if (this.folderState.lastMutationUnfulfilled())
      this.showNotice(this.i18n.t('streams.deleteFailed'));
  }

  protected openMoveDialog(
    row: OverviewStreamRow,
    dialog: FolderMoveDialog,
  ): void {
    this.openStreamMenu.set(null);
    this.focusTrigger(`stream:${row.stream.streamId}`);
    dialog.open(row.stream.streamId, row.label, row.folderId);
  }

  private async assignToFolder(
    streamId: string,
    folderId: string | null,
  ): Promise<void> {
    const accountId = this.accountId();
    if (!accountId || !this.session.streamsEditable()) return;
    try {
      await this.folderState.assign(accountId, streamId, folderId);
    } catch {
      this.showNotice(this.i18n.t('streams.noConnection'));
      return;
    }
    if (this.folderState.lastMutationUnfulfilled())
      this.showNotice(this.i18n.t('streams.moveFailed'));
  }

  /**
   * #321: highlights the folder (or „← Ordnername“ header, `out`) the
   * pointer is currently over while dragging, matching
   * `isPointerOverContainer` so the frame shown is exactly "a drop here
   * will act". `document.elementFromPoint` is used instead of CDK's own
   * container tracking because that only fires for enterable lists, and
   * stream-row lists now reject every sibling drag (`noEnter`).
   */
  protected dragMoved(event: CdkDragMove<OverviewStreamRow>): void {
    const { x, y } = event.pointerPosition;
    const el = document.elementFromPoint(x, y);
    const host = this.host.nativeElement;
    const target =
      el && host.contains(el)
        ? el.closest<HTMLElement>('[data-drop-target]')
        : null;
    const value = target?.getAttribute('data-drop-target') ?? null;
    if (value !== this.dropTarget()) this.dropTarget.set(value);
  }

  protected dragEnded(): void {
    this.dropTarget.set(null);
  }

  /**
   * #307: drag a stream row onto a folder row (top level, assigns it), or
   * onto the „← Ordnername“ header inside a folder (`targetFolderId` is
   * `null`, takes it out).
   * #321: dropping back where the drag started, or releasing where the
   * pointer is no longer over the drop list (e.g. empty space below the
   * list, which CDK still reports as the last "current" container), does
   * nothing — this could otherwise move a search hit out of its folder.
   */
  protected onDrop(
    event: CdkDragDrop<OverviewStreamRow[]>,
    targetFolderId: string | null,
  ): void {
    if (event.container === event.previousContainer) return;
    if (!event.isPointerOverContainer) return;
    const row = event.item.data as OverviewStreamRow | undefined;
    if (!row || row.folderId === targetFolderId) return;
    void this.assignToFolder(row.stream.streamId, targetFolderId);
  }
}
