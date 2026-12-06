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
} from '@angular/cdk/drag-drop';
import { NgTemplateOutlet } from '@angular/common';
import {
  CONTRACT_LIMITS,
  buildFolderOverview,
  type Folder,
  type FolderOverviewEntry,
  type SearchHit,
  type StreamSummary,
} from '@dream-stream/contracts';
import { CrossSearch, type CrossSearchResult } from './cross-search';
import { FolderMoveDialog } from './folder-move-dialog';
import { FolderNameDialog } from './folder-name-dialog';
import { isFolderCollapsed, toggleFolderCollapsed } from './folder-collapse';
import { FolderStateService } from './folder-state';
import type { Stream } from './read-api';
import { buildSnippet, type Snippet } from './search-snippet';
import { SessionState } from './session-state';
import { SharedMarker } from './shared-marker';
import { creationOrderLabels } from './stream-order';
import { StreamNav } from './stream-nav';

/** Wait after the last keystroke before the content search runs (AC 5). */
export const CONTENT_SEARCH_DEBOUNCE_MS = 250;
/** ADR-36 §4: touch needs a long press before dragging starts; mouse not. */
export const FOLDER_DRAG_START_DELAY = { touch: 400, mouse: 0 };

type ContentState =
  { readonly kind: 'idle' } | { readonly kind: 'loading' } | CrossSearchResult;

interface ContentRow {
  readonly hit: SearchHit;
  /** For the shared marker (ADR-30 §7: hits name stream and symbol). */
  readonly stream: Stream | undefined;
  readonly snippet: Snippet;
  readonly kindLabel: 'Überschrift' | 'Erledigt' | 'Eintrag';
}

/** A single stream, wherever it is shown (top level or inside a folder). */
export interface OverviewStreamRow {
  readonly stream: StreamSummary;
  readonly label: string;
  readonly isDefault: boolean;
  /** `null` at the top level. */
  readonly folderId: string | null;
}

export interface OverviewFolderRow {
  readonly kind: 'folder';
  readonly folder: Folder;
  /** Every stream inside, even while a search hides most of them. */
  readonly totalCount: number;
  /** Shown streams (filtered while searching). Mutable array type to
   * match `CdkDropListData`'s generic (CDK's own typing is invariant). */
  readonly streams: OverviewStreamRow[];
  readonly expanded: boolean;
}
export type OverviewRow =
  OverviewFolderRow | ({ kind: 'stream' } & OverviewStreamRow);

/**
 * Searchable list of the user's streams (chat-list style entry screen).
 * ADR-36 (#283 part 2): folders and unassigned streams mixed at the top
 * level, ordered by activity (`buildFolderOverview`); stream names are
 * filtered immediately, entry contents of all streams are searched
 * debounced below in „In Einträgen“ (#179, ADR-27).
 */
@Component({
  selector: 'app-stream-list',
  imports: [
    SharedMarker,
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
  protected readonly session = inject(SessionState);
  protected readonly nav = inject(StreamNav);
  protected readonly folderState = inject(FolderStateService);
  private readonly crossSearch = inject(CrossSearch);
  readonly create = output<void>();
  /** Longer queries would be rejected by the server contract (ADR-27). */
  protected readonly queryMaxLength = CONTRACT_LIMITS.search.queryMaxLength;
  /** Kept in StreamNav so the results are back after leaving a stream. */
  protected readonly query = this.nav.overviewQuery;
  protected readonly trimmedQuery = computed(() => this.query().trim());
  protected readonly dragStartDelay = FOLDER_DRAG_START_DELAY;
  /** A folder header is a drop target only, never a sortable list itself. */
  protected readonly noDragItems: OverviewStreamRow[] = [];

  /** Bumped on every collapse/expand so the view recomputes (ADR-36 §4). */
  private readonly collapseTick = signal(0);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly openFolderMenu = signal<string | null>(null);
  protected readonly openStreamMenu = signal<string | null>(null);
  protected readonly notice = signal('');
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly accountId = computed(
    () => this.session.account()?.accountId ?? null,
  );
  private readonly rawOverview = computed<FolderOverviewEntry[]>(() =>
    buildFolderOverview(
      this.folderState.folders(),
      this.folderState.assignments(),
      this.session.streams(),
    ),
  );

  /**
   * Top-level rows after search filtering (ADR-36 §4): with a query, a
   * folder is shown — expanded, regardless of the stored collapse state —
   * only while it has a matching stream, or every stream unfiltered when
   * the folder's own name matches. The stored collapse state is never
   * touched by a search.
   */
  protected readonly rows = computed<OverviewRow[]>(() => {
    const needle = this.trimmedQuery().toLocaleLowerCase('de');
    const searching = !!needle;
    const streams = this.session.streams();
    const labels = creationOrderLabels(streams);
    const defaultId = this.session.account()?.defaultStreamId;
    const accountId = this.accountId();
    this.collapseTick();
    const matches = (label: string) =>
      label.toLocaleLowerCase('de').includes(needle);
    const toRow = (
      stream: StreamSummary,
      folderId: string | null,
    ): OverviewStreamRow => ({
      stream,
      label: labels.get(stream.streamId) ?? stream.name,
      isDefault: stream.streamId === defaultId,
      folderId,
    });
    const out: OverviewRow[] = [];
    for (const entry of this.rawOverview()) {
      if (entry.kind === 'stream') {
        const row = toRow(entry.stream, null);
        if (!searching || matches(row.label))
          out.push({ kind: 'stream', ...row });
        continue;
      }
      const folderNameMatches = searching && matches(entry.folder.name);
      const contained = entry.streams.map((s) =>
        toRow(s, entry.folder.folderId),
      );
      const shown =
        !searching || folderNameMatches
          ? contained
          : contained.filter((row) => matches(row.label));
      if (searching && shown.length === 0) continue;
      const expanded =
        searching ||
        !(accountId && isFolderCollapsed(accountId, entry.folder.folderId));
      out.push({
        kind: 'folder',
        folder: entry.folder,
        totalCount: entry.streams.length,
        streams: shown,
        expanded,
      });
    }
    return out;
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
      snippet: buildSnippet(hit.text, query),
      kindLabel:
        hit.type === 'heading'
          ? 'Überschrift'
          : hit.checked
            ? 'Erledigt'
            : 'Eintrag',
    }));
  });
  /** „Offline – veraltet, Stand von …“ for a result from the read cache. */
  protected readonly staleLabel = computed(() => {
    const state = this.content();
    if (state.kind !== 'offline') return '';
    const time = new Date(state.savedAt);
    const today = new Date().toDateString() === time.toDateString();
    const stamp = time.toLocaleString('de-DE', {
      ...(today ? {} : { day: '2-digit', month: '2-digit' }),
      hour: '2-digit',
      minute: '2-digit',
    });
    return `Offline – veraltet, Stand von ${stamp}`;
  });
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sequence = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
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
    const result = await this.crossSearch.search(query);
    // Only the newest query of the same session may show its answer.
    if (
      sequence !== this.sequence ||
      generation !== this.session.sessionGeneration()
    )
      return;
    this.searchedQuery.set(query);
    this.content.set(result);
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

  // --- Folder management (ADR-36 §4) ---------------------------------

  protected toggleFolder(folderId: string): void {
    const accountId = this.accountId();
    if (!accountId) return;
    toggleFolderCollapsed(accountId, folderId);
    this.collapseTick.update((n) => n + 1);
  }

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

  protected async deleteFolder(folder: Folder): Promise<void> {
    this.openFolderMenu.set(null);
    this.focusTrigger(`folder:${folder.folderId}`);
    const accountId = this.accountId();
    if (!accountId) return;
    try {
      await this.folderState.deleteFolder(accountId, folder.folderId);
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
    } catch {
      this.showNotice('Keine Verbindung. Bitte später erneut versuchen.');
      return;
    }
    if (this.folderState.lastMutationUnfulfilled())
      this.showNotice('Löschen hat nicht geklappt. Bitte erneut versuchen.');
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
      this.showNotice('Keine Verbindung. Bitte später erneut versuchen.');
      return;
    }
    if (this.folderState.lastMutationUnfulfilled())
      this.showNotice(
        'Verschieben hat nicht geklappt. Bitte erneut versuchen.',
      );
  }

  /** ADR-36 §4: drag a stream row onto a folder header (or the top level). */
  protected onDrop(
    event: CdkDragDrop<OverviewStreamRow[]>,
    targetFolderId: string | null,
  ): void {
    const row = event.item.data as OverviewStreamRow | undefined;
    if (!row || row.folderId === targetFolderId) return;
    void this.assignToFolder(row.stream.streamId, targetFolderId);
  }
}
