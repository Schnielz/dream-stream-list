import { Snackbar } from './snackbar';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { SessionState } from './session-state';
import { StreamAdmin } from './stream-admin';
import { StreamNav } from './stream-nav';

/** Dialog to create, rename and delete streams (MVP-S2, issue #138). */
@Component({
  selector: 'app-stream-manager',
  imports: [Snackbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-manager.html',
  styleUrl: './stream-manager.css',
})
export class StreamManager {
  protected readonly session = inject(SessionState);
  protected readonly admin = inject(StreamAdmin);
  protected readonly nav = inject(StreamNav);
  private readonly dialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly confirmingDelete = signal(false);
  private confirmedPrecondition: string | null = null;
  protected readonly renameValue = signal('');
  protected readonly createValue = signal('');

  protected readonly current = computed(() =>
    this.session.streams().find((s) => s.streamId === this.session.selected()),
  );
  protected readonly isDefault = computed(
    () => this.session.account()?.defaultStreamId === this.session.selected(),
  );
  protected readonly disabled = computed(
    () => this.admin.pending() || !this.session.streamsEditable(),
  );
  /** Rename and delete also wait for a refresh after an unclear outcome. */
  protected readonly lockedForChange = computed(
    () => this.disabled() || this.admin.needsRefresh(),
  );

  constructor() {
    // The dialog must not stay modal over the login after the session ended.
    effect(() => {
      if (!this.session.account()) this.close();
    });
  }

  open(): void {
    this.admin.syncSession();
    this.confirmingDelete.set(false);
    this.renameValue.set(this.current()?.name ?? '');
    this.createValue.set('');
    this.dialog().nativeElement.showModal();
  }
  protected close(): void {
    this.confirmingDelete.set(false);
    this.confirmedPrecondition = null;
    const element = this.dialog().nativeElement;
    if (element.open) element.close();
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
      this.nav.show();
      this.createValue.set('');
      this.renameValue.set(this.current()?.name ?? '');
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
}
