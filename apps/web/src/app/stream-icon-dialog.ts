import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  STREAM_ICON_COLORS,
  defaultStreamIconColor,
  normalizeStreamIconEmoji,
  type StreamIcon,
  type StreamIconColor,
} from '@dream-stream/contracts';
import { closeModalDialog, showModalDialog } from './modal-dialog';
import { SessionState } from './session-state';
import { StreamAvatar } from './stream-avatar';
import { StreamIconState } from './stream-icon-state';

/** German label for each palette swatch's `aria-label` (ADR-38 §4). */
const COLOR_LABELS: Record<StreamIconColor, string> = {
  gray: 'Grau',
  red: 'Rot',
  orange: 'Orange',
  yellow: 'Gelb',
  green: 'Grün',
  teal: 'Türkis',
  blue: 'Blau',
  purple: 'Lila',
};

interface ColorOption {
  readonly color: StreamIconColor;
  readonly label: string;
}

/**
 * ADR-38 §4/§5 (#327): sub-dialog opened from „Stream bearbeiten“ (owner
 * only) to set/change/remove a stream's shared icon. Modelled on
 * `FolderNameDialog`: native `<dialog>`, OnPush, signals, no success
 * message, a short German hint on failure. Nested inside the stream
 * manager's `<dialog>` so it stacks on top of it (top layer).
 */
@Component({
  selector: 'app-stream-icon-dialog',
  imports: [StreamAvatar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-icon-dialog.html',
  styleUrl: './stream-icon-dialog.css',
})
export class StreamIconDialog {
  protected readonly session = inject(SessionState);
  private readonly streamIconState = inject(StreamIconState);
  private readonly dialogRef =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly colorOptions: readonly ColorOption[] =
    STREAM_ICON_COLORS.map((color) => ({ color, label: COLOR_LABELS[color] }));

  protected readonly streamId = signal('');
  protected readonly streamName = signal('');
  /** '' = colour only; otherwise exactly one normalised emoji. */
  protected readonly emojiValue = signal('');
  protected readonly colorValue = signal<StreamIconColor>('gray');
  protected readonly hint = signal('');
  protected readonly pending = signal(false);
  protected readonly notice = signal('');
  private savedEmoji = '';
  private savedColor: StreamIconColor = 'gray';
  /** Whether an icon is currently saved (shows „Entfernen“). */
  protected readonly hasSavedIcon = signal(false);

  protected readonly previewIcon = computed<StreamIcon>(() => ({
    streamId: this.streamId(),
    emoji: this.emojiValue() || null,
    color: this.colorValue(),
  }));
  protected readonly unchanged = computed(
    () =>
      this.emojiValue() === this.savedEmoji &&
      this.colorValue() === this.savedColor,
  );
  protected readonly disabled = computed(
    () => this.pending() || !this.session.streamsEditable(),
  );

  /** Opens for the given stream; `icon` is the currently saved one, if any. */
  open(
    streamId: string,
    streamName: string,
    icon: StreamIcon | undefined,
  ): void {
    // ADR-38 §5 (#327): without a saved icon the dialog starts with the
    // id-derived fallback colour, not a fixed default — "Entfernen" falls
    // back to the same colour every avatar shows without an icon.
    const fallback = defaultStreamIconColor(streamId);
    this.streamId.set(streamId);
    this.streamName.set(streamName);
    this.savedEmoji = icon?.emoji ?? '';
    this.savedColor = icon?.color ?? fallback;
    this.hasSavedIcon.set(!!icon);
    this.emojiValue.set(this.savedEmoji);
    this.colorValue.set(this.savedColor);
    this.hint.set('');
    this.notice.set('');
    // #282 review: a write abandoned by the identity guard leaves `pending`
    // set; a fresh open must never start disabled.
    this.pending.set(false);
    showModalDialog(this.dialogRef().nativeElement);
  }

  protected close(): void {
    closeModalDialog(this.dialogRef().nativeElement);
  }

  /**
   * ADR-38 §4: segments the raw value into graphemes and keeps the LAST
   * one for which `normalizeStreamIconEmoji` is valid, so typing a new
   * emoji after an old one replaces it. Non-empty input without any
   * valid emoji keeps the previous value and shows a hint; an empty
   * field clears to colour-only.
   */
  protected input(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const raw = event.target.value;
    if (raw.trim() === '') {
      this.emojiValue.set('');
      this.hint.set('');
      event.target.value = '';
      return;
    }
    const segmenter = new Intl.Segmenter(undefined, {
      granularity: 'grapheme',
    });
    const graphemes = [...segmenter.segment(raw)].map((s) => s.segment);
    let found: string | null = null;
    for (let i = graphemes.length - 1; i >= 0; i--) {
      const candidate = normalizeStreamIconEmoji(graphemes[i]!);
      if (candidate) {
        found = candidate;
        break;
      }
    }
    if (found) {
      this.emojiValue.set(found);
      this.hint.set('');
      event.target.value = found;
    } else {
      this.hint.set('Bitte ein Emoji eingeben.');
      event.target.value = this.emojiValue();
    }
  }

  protected selectColor(color: StreamIconColor): void {
    if (this.disabled()) return;
    this.colorValue.set(color);
  }

  private identity(): string | null {
    const account = this.session.account();
    return account
      ? `${account.accountId}:${account.authenticationGeneration}:${this.session.sessionGeneration()}:${this.streamId()}`
      : null;
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.disabled() || this.unchanged()) return;
    const accountId = this.session.account()?.accountId;
    const identity = this.identity();
    if (!accountId || !identity) return;
    this.pending.set(true);
    this.notice.set('');
    const result = await this.streamIconState.set(
      accountId,
      this.streamId(),
      this.emojiValue() || null,
      this.colorValue(),
    );
    // #282: guard against a stream/account switch while pending.
    if (this.identity() !== identity) return;
    this.pending.set(false);
    if (!result.ok) {
      this.notice.set(this.messageFor(result.reason));
      return;
    }
    this.close();
  }

  protected async remove(): Promise<void> {
    if (this.disabled()) return;
    const accountId = this.session.account()?.accountId;
    const identity = this.identity();
    if (!accountId || !identity) return;
    this.pending.set(true);
    this.notice.set('');
    const result = await this.streamIconState.remove(
      accountId,
      this.streamId(),
    );
    if (this.identity() !== identity) return;
    this.pending.set(false);
    if (!result.ok) {
      this.notice.set(this.messageFor(result.reason));
      return;
    }
    this.close();
  }

  private messageFor(
    reason: 'offline' | 'invalid' | 'forbidden' | 'notFound',
  ): string {
    if (reason === 'forbidden')
      return 'Nur der Eigentümer kann das Icon ändern.';
    return 'Das hat nicht geklappt. Bitte später erneut versuchen.';
  }
}
