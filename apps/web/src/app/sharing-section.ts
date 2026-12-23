import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import type { Stream } from './read-api';
import { SessionState } from './session-state';
import { SharingAdmin } from './sharing-admin';
import { SharingState } from './sharing-state';
import { StreamNav } from './stream-nav';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';

/**
 * ADR-30 §6 „Verwaltung“: sharing of the active stream inside the stream
 * manager, loaded lazily. The owner creates links (shown once), revokes
 * open links and removes members; a member sees owner and members and can
 * leave. The UI reads `role` only to hide actions; the server decides.
 */
@Component({
  selector: 'app-sharing-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './sharing-section.css',
  templateUrl: './sharing-section.html',
})
export class SharingSection {
  protected readonly i18n = inject(I18n);
  protected readonly session = inject(SessionState);
  protected readonly admin = inject(SharingAdmin);
  private readonly sharing = inject(SharingState);
  private readonly nav = inject(StreamNav);
  readonly stream = input.required<Stream>();
  private readonly createButton =
    viewChild<ElementRef<HTMLButtonElement>>('createButton');
  private readonly leaveButton =
    viewChild<ElementRef<HTMLButtonElement>>('leaveButton');

  protected readonly shared = computed(() =>
    this.sharing.sharing(this.stream().streamId),
  );
  protected readonly isOwner = computed(() => this.stream().role === 'owner');
  protected readonly link = computed(() => {
    const created = this.admin.created();
    return created?.streamId === this.stream().streamId ? created : null;
  });
  protected readonly locked = computed(
    () => this.admin.pending() || !this.session.streamsEditable(),
  );
  protected readonly canShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  /** Username whose removal is being confirmed. */
  protected readonly removing = signal<string | null>(null);
  protected readonly revokeOpen = signal(true);
  protected readonly confirmingLeave = signal(false);
  protected readonly copyStatus = noticeSignal(this.i18n);

  constructor() {
    this.admin.syncSession();
    this.admin.attach();
    inject(DestroyRef).onDestroy(() => this.admin.detach());
  }

  protected createLink(): void {
    this.copyStatus.set('');
    void this.admin.createLink(this.stream().streamId);
  }

  protected async copy(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      this.copyStatus.set(this.i18n.t('shell.linkCopied'));
    } catch {
      this.copyStatus.set(this.i18n.t('shell.linkCopyFailed'));
    }
  }

  protected async share(url: string): Promise<void> {
    try {
      await navigator.share({
        title: this.i18n.t('shell.invitationToName', {
          name: this.stream().name,
        }),
        url,
      });
    } catch {
      // Cancelled by the user or unavailable: the copy field stays.
    }
  }

  protected askRemove(username: string): void {
    this.revokeOpen.set(true);
    this.removing.set(username);
  }

  protected setRevokeOpen(event: Event): void {
    const target = event.target;
    if (target instanceof HTMLInputElement) this.revokeOpen.set(target.checked);
  }

  protected async confirmRemove(): Promise<void> {
    const username = this.removing();
    if (!username) return;
    await this.admin.remove(
      this.stream().streamId,
      username,
      this.revokeOpen(),
    );
    this.removing.set(null);
    this.createButton()?.nativeElement.focus();
  }

  protected cancelRemove(): void {
    this.removing.set(null);
    this.createButton()?.nativeElement.focus();
  }

  protected cancelLeave(): void {
    this.confirmingLeave.set(false);
    queueMicrotask(() => this.leaveButton()?.nativeElement.focus());
  }

  protected async confirmLeave(): Promise<void> {
    const left = await this.admin.leave(this.stream().streamId);
    this.confirmingLeave.set(false);
    if (left) this.nav.toList();
  }

  /** `dd.MM.yyyy` / `dd/MM/yyyy`, locale-aware (#352), without Angular's DatePipe. */
  protected formatDay(iso: string): string {
    return new Date(iso).toLocaleDateString(this.i18n.locale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }

  /** Same, plus hours/minutes. */
  protected formatDayTime(iso: string): string {
    return new Date(iso).toLocaleString(this.i18n.locale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
