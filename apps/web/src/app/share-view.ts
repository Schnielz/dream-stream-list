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
  untracked,
} from '@angular/core';
import { ShareHandoff } from './share-handoff';
import { SHARE_TEXT_LIMIT } from './share-target';
import { StreamAvatar } from './stream-avatar';
import { I18n } from './i18n/i18n';

/**
 * Share confirmation (#216): pick the streams, check or edit the text,
 * confirm. All state lives in `ShareHandoff`; shared text is only ever
 * rendered through Angular bindings (no innerHTML).
 */
@Component({
  selector: 'app-share-view',
  imports: [StreamAvatar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './share-view.html',
  styleUrls: ['./share-view.css', './image-remove.css'],
})
export class ShareView {
  protected readonly i18n = inject(I18n);
  protected readonly share = inject(ShareHandoff);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly limit = SHARE_TEXT_LIMIT;
  protected readonly picked = computed(
    () => new Set(this.share.targets().map((target) => target.streamId)),
  );
  protected readonly pickedNames = computed(() =>
    this.share
      .targets()
      .map((target) => target.label)
      .join(', '),
  );

  constructor() {
    // Focus never falls to <body>: each state moves it to its main control.
    effect(() => {
      const kind = this.share.state()?.kind;
      if (!kind) return;
      untracked(() =>
        afterNextRender(() => this.focus(), { injector: this.injector }),
      );
    });
    // Leaving (open, cancel, logout, destroy) drops a finished result.
    inject(DestroyRef).onDestroy(() => {
      const kind = this.share.state()?.kind;
      if (kind === 'problem') this.share.dismiss();
    });
  }

  private focus(): void {
    const root = this.host.nativeElement;
    // A result message sits at the top, maybe above a long list.
    if (this.share.message()) root.scrollTop = 0;
    const target =
      root.querySelector<HTMLElement>('[data-initial-focus]:not(:disabled)') ??
      root.querySelector<HTMLElement>('h2');
    target?.focus({ preventScroll: true });
  }

  protected pick(streamId: string): void {
    this.share.choose(streamId);
  }

  protected input(event: Event): void {
    if (event.target instanceof HTMLTextAreaElement)
      this.share.setText(event.target.value);
  }

  protected remove(id: string): void {
    this.share.removeImage(id);
  }

  protected submit(event: Event): void {
    event.preventDefault();
    void this.share.confirm();
  }
}
