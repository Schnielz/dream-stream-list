import { DeletedEntriesDialog } from './deleted-entries-dialog';
import { SharingSection } from './sharing-section';
import { SharingState } from './sharing-state';
import { Snackbar } from './snackbar';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FolderStateService } from './folder-state';
import { SessionState } from './session-state';
import { ShareHandoff } from './share-handoff';
import { StreamAdmin } from './stream-admin';
import { StreamAvatar } from './stream-avatar';
import { StreamIconDialog } from './stream-icon-dialog';
import { BackgroundPicker } from './background-picker';
import { StreamIconState } from './stream-icon-state';
import { StreamNav } from './stream-nav';
import { StreamOverviewSettings } from './stream-overview-settings';
import { I18n } from './i18n/i18n';

interface IconRequest {
  readonly streamId: string;
  readonly name: string;
  readonly icon: Parameters<StreamIconDialog['open']>[2];
}

/** Dialog to create, rename and delete streams (MVP-S2, issue #138). */
@Component({
  selector: 'app-stream-manager',
  imports: [
    Snackbar,
    SharingSection,
    StreamAvatar,
    StreamIconDialog,
    DeletedEntriesDialog,
    BackgroundPicker,
    StreamOverviewSettings,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-manager.html',
  styleUrl: './stream-manager.css',
})
export class StreamManager {
  protected readonly i18n = inject(I18n);
  protected readonly session = inject(SessionState);
  protected readonly admin = inject(StreamAdmin);
  protected readonly nav = inject(StreamNav);
  protected readonly streamIconState = inject(StreamIconState);
  private readonly folderState = inject(FolderStateService);
  private readonly sharing = inject(SharingState);
  private readonly share = inject(ShareHandoff);
  private readonly injector = inject(Injector);
  private readonly changes = inject(ChangeDetectorRef);
  /**
   * #271 D2 / #328: opened in a stream, the dialog is „Stream bearbeiten“
   * with only this stream's actions (rename, share, delete; #293: no
   * creating of another stream); on the list (also under the share view)
   * it is „Neuer Stream“ (create). The profile menu's account-panel button
   * only shows this dialog (and only as „Stream bearbeiten“) while a
   * stream is open; on the overview the FAB is the only entry point, so
   * no duplicate menu item is shown there (#328).
   */
  readonly editsStream = computed(
    () => this.nav.view() === 'stream' && !this.share.visible(),
  );
  readonly title = computed(() =>
    this.editsStream()
      ? this.i18n.t('streams.manager.editTitle')
      : this.i18n.t('streams.manager.newStreamLabel'),
  );
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly confirmingDelete = signal(false);
  private confirmedPrecondition: string | null = null;
  protected readonly renameValue = signal('');
  protected readonly createValue = signal('');

  protected readonly current = computed(() =>
    this.session.streams().find((s) => s.streamId === this.session.selected()),
  );
  /** ADR-30 §3: rename and delete only for the owner (server checks too). */
  protected readonly isOwner = computed(() => this.current()?.role === 'owner');
  /** The sharing section is created (lazily) only once the dialog opened. */
  protected readonly opened = signal(false);
  private releaseRefresh: (() => void) | null = null;
  /**
   * The icon dialog loads with its first opening (initial bundle budget);
   * the request waits until it exists.
   */
  protected readonly iconRequest = signal<IconRequest | null>(null);
  protected readonly iconWanted = signal(false);
  private readonly iconDialog = viewChild<StreamIconDialog>('iconDialog');
  /** ADR-42 (#189): counts openings; the first one loads the dialog. */
  protected readonly deletedRequests = signal(0);
  private readonly deletedButton =
    viewChild<ElementRef<HTMLButtonElement>>('deletedButton');
  /** Owner and editors (the server checks too). */
  protected readonly canRestore = computed(
    () => !!this.current() && this.current()!.role !== 'viewer',
  );
  /**
   * Restoring needs live server data. Unlike the other actions a new-entry
   * draft does not lock it: the reload afterwards keeps the draft.
   */
  protected readonly restoreLocked = computed(
    () =>
      this.admin.pending() ||
      !this.session.ready() ||
      !!this.session.offlineSince() ||
      this.session.offlineUnconfirmed() ||
      this.session.saving() ||
      !!this.session.uncertain(),
  );
  private readonly members = computed(
    () => this.sharing.sharing(this.session.selected())?.members ?? [],
  );
  protected readonly memberCount = computed(() => this.members().length);
  /** „Anna und Ben“ for the delete confirmation of a shared stream. */
  protected readonly memberNames = computed(() => {
    const names = this.members();
    if (!names.length) return '';
    if (names.length === 1) return names[0]!;
    return `${names.slice(0, -1).join(', ')} ${this.i18n.t('streams.and')} ${names.at(-1)!}`;
  });
  protected readonly disabled = computed(
    () => this.admin.pending() || !this.session.streamsEditable(),
  );
  /** Rename and delete also wait for a refresh after an unclear outcome. */
  protected readonly lockedForChange = computed(
    () => this.disabled() || this.admin.needsRefresh(),
  );

  constructor() {
    effect(() => {
      const request = this.iconRequest();
      if (!request) return;
      this.iconWanted.set(true);
      const dialog = this.iconDialog();
      if (!dialog) return;
      untracked(() => {
        this.iconRequest.set(null);
        dialog.open(request.streamId, request.name, request.icon);
      });
    });
    // The dialog must not stay modal over the login after the session ended.
    effect(() => {
      if (!this.session.account()) this.close();
    });
    // ADR-44: the edited stream is gone, the dialog goes with it.
    let selected = this.session.selected();
    effect(() => {
      const current = this.session.selected();
      untracked(() => {
        if (selected && !current && this.opened()) this.close();
        selected = current;
      });
    });
  }

  open(): void {
    this.admin.syncSession();
    this.opened.set(true);
    // A dialog keeps background refreshes back (ADR-30 §5).
    this.releaseRefresh ??= this.session.holdBackgroundRefresh();
    void this.sharing.refresh();
    this.confirmingDelete.set(false);
    this.renameValue.set(this.current()?.name ?? '');
    this.createValue.set('');
    // #380: write the fields before they can be typed into; a later render
    // would mix the prefill with input that already arrived.
    this.changes.detectChanges();
    this.dialog().nativeElement.showModal();
  }
  protected close(): void {
    this.confirmingDelete.set(false);
    this.confirmedPrecondition = null;
    const element = this.dialog().nativeElement;
    if (element.open) element.close();
    this.closed();
  }
  /**
   * Dialog closed (button, Escape, session end). Removing the sharing
   * section also drops a shown invitation link (ADR-30 §2).
   */
  protected closed(): void {
    this.confirmingDelete.set(false);
    this.opened.set(false);
    this.deletedRequests.set(0);
    this.releaseRefresh?.();
    this.releaseRefresh = null;
  }
  protected openDeletedEntries(): void {
    this.deletedRequests.update((count) => count + 1);
  }
  protected focusDeletedButton(): void {
    this.deletedButton()?.nativeElement.focus();
  }
  protected askDelete(): void {
    // Freeze the state the user is shown; a later reload demands a new confirmation.
    this.confirmedPrecondition = this.session.selectedPrecondition();
    this.confirmingDelete.set(!!this.confirmedPrecondition);
  }
  protected input(target: EventTarget | null, field: 'rename' | 'create') {
    const value = target instanceof HTMLInputElement ? target.value : '';
    (field === 'rename' ? this.renameValue : this.createValue).set(value);
  }
  protected async create(event: Event): Promise<void> {
    event.preventDefault();
    if (await this.admin.create(this.createValue())) {
      this.createValue.set('');
      // #307: a stream created from inside a folder's FAB stays there.
      const folderId = this.nav.currentFolderId();
      const accountId = this.session.account()?.accountId;
      const streamId = this.session.selected();
      if (folderId && accountId && streamId) {
        try {
          await this.folderState.assign(accountId, streamId, folderId);
          if (this.folderState.lastMutationUnfulfilled())
            this.admin.message.set(
              this.i18n.t('streams.manager.createdNotInFolder'),
            );
        } catch {
          this.admin.message.set(
            this.i18n.t('streams.manager.createdOfflineNotInFolder'),
          );
        }
      }
      // #293: land in the new stream's view, not in its edit dialog.
      this.close();
      // #297: the dialog hands the focus back to its opener, which the new
      // view removes. The title button, not the composer (phone keyboard).
      const restored = document.activeElement;
      this.nav.show();
      afterNextRender(
        () => {
          const active = document.activeElement;
          if (active !== document.body && active !== restored) return;
          document
            .querySelector<HTMLElement>('.title-button')
            ?.focus({ preventScroll: true });
        },
        { injector: this.injector },
      );
    }
  }
  protected async rename(event: Event): Promise<void> {
    event.preventDefault();
    const id = this.session.selected();
    if (id) await this.admin.rename(id, this.renameValue());
  }
  protected async confirmDelete(): Promise<void> {
    const confirmed = this.confirmedPrecondition;
    if (!confirmed) return;
    const deleted = await this.admin.deleteSelected(confirmed);
    // Success or not, a new attempt needs a fresh confirmation.
    this.confirmingDelete.set(false);
    this.confirmedPrecondition = null;
    if (deleted) {
      this.nav.toList();
      this.close();
    }
  }

  /** ADR-38 §4: owner-only sub-dialog to set/change/remove the icon. */
  protected openIconDialog(): void {
    const stream = this.current();
    if (!stream) return;
    this.iconRequest.set({
      streamId: stream.streamId,
      name: stream.name,
      icon: this.streamIconState.icons().get(stream.streamId),
    });
  }
}
