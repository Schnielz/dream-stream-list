import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  STREAM_ICON_COLORS,
  defaultStreamIconColor,
  normalizeStreamIconEmoji,
  type Language,
  type StreamIcon,
  type StreamIconColor,
} from '@dream-stream/contracts';
import { closeModalDialog, showModalDialog } from './modal-dialog';
import { prepareImage } from './image-resize';
import { SessionState } from './session-state';
import { StreamAvatar } from './stream-avatar';
import { StreamIconState } from './stream-icon-state';
import { ThemeState } from './theme-picker';
import { I18n } from './i18n/i18n';
import { noticeSignal } from './i18n/notice';
import type { MessageKey } from './i18n/catalog';

/** Message key for each palette swatch's `aria-label` (ADR-38 §4). */
const COLOR_LABEL_KEYS: Record<StreamIconColor, MessageKey> = {
  gray: 'streams.icon.colorGray',
  red: 'streams.icon.colorRed',
  orange: 'streams.icon.colorOrange',
  yellow: 'streams.icon.colorYellow',
  green: 'streams.icon.colorGreen',
  teal: 'streams.icon.colorTeal',
  blue: 'streams.icon.colorBlue',
  purple: 'streams.icon.colorPurple',
};

/** Self-hosted CLDR data for the picker (ADR-38 §5, #327; ADR-39 §4). */
const EMOJI_DATA_SOURCE: Record<Language, string> = {
  de: '/emoji/de/data.json',
  en: '/emoji/en/data.json',
};

/**
 * #333: one picker cell is `--emoji-size` (1.375rem = 22 px) plus 2 ×
 * `--emoji-padding` (0.5rem) = 38 px; the picker adds ~40 px around the
 * grid (scrollbar, padding; measured: 8 columns → 344 px). Keep a 2 px
 * reserve, at least 5 and at most 9 columns.
 */
const EMOJI_CELL_PX = 38;
const EMOJI_PICKER_CHROME_PX = 42;
export function emojiPickerColumns(availableWidth: number): number {
  const fit = Math.floor(
    (availableWidth - EMOJI_PICKER_CHROME_PX) / EMOJI_CELL_PX,
  );
  return Math.min(9, Math.max(5, fit));
}

/**
 * #333: size of one category tab so `tabs` tabs fit into `availableWidth`
 * (minus the picker's 2 px border): emoji 22 px (18 px when tight),
 * padding up to the picker's default 8 px, at least 2 px.
 */
export function emojiPickerTab(
  availableWidth: number,
  tabs: number,
): { size: number; padding: number } {
  const per = Math.floor((availableWidth - 2) / Math.max(1, tabs));
  const size = per >= 22 + 2 * 4 ? 22 : 18;
  const padding = Math.min(8, Math.max(2, Math.floor((per - size) / 2)));
  return { size, padding };
}

interface ColorOption {
  readonly color: StreamIconColor;
  readonly label: () => string;
}

/**
 * ADR-38 §5 (#327): loaded once, lazily (own chunk; the initial bundle
 * stays unchanged) on the first time ANY icon dialog is opened, then
 * reused — never imported twice, never on module load.
 */
let pickerModulePromise: Promise<typeof import('emoji-picker-element')> | null =
  null;

function loadPickerModule(): Promise<typeof import('emoji-picker-element')> {
  pickerModulePromise ??= import('emoji-picker-element');
  return pickerModulePromise;
}

/**
 * ADR-38 §4/§5 (#327): sub-dialog opened from „Stream bearbeiten“ (owner
 * only) to set/change/remove a stream's shared icon. Modelled on
 * `FolderNameDialog`: native `<dialog>`, OnPush, signals, no success
 * message, a short German hint on failure. Nested inside the stream
 * manager's `<dialog>` so it stacks on top of it (top layer).
 * `emoji-picker` (custom element from `emoji-picker-element`) replaces
 * the former text field; `CUSTOM_ELEMENTS_SCHEMA` is required because
 * Angular does not know its properties/events.
 */
@Component({
  selector: 'app-stream-icon-dialog',
  imports: [StreamAvatar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-icon-dialog.html',
  styleUrls: ['./stream-icon-dialog.css', './image-remove.css'],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
export class StreamIconDialog {
  protected readonly i18n = inject(I18n);
  protected readonly session = inject(SessionState);
  protected readonly theme = inject(ThemeState);
  protected readonly streamIconState = inject(StreamIconState);
  private readonly injector = inject(Injector);
  private readonly dialogRef =
    viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly pickerRef = viewChild<ElementRef<HTMLElement>>('picker');
  private readonly emojiButtonRef =
    viewChild<ElementRef<HTMLButtonElement>>('emojiButton');

  protected readonly colorOptions: readonly ColorOption[] =
    STREAM_ICON_COLORS.map((color) => ({
      color,
      label: () => this.i18n.t(COLOR_LABEL_KEYS[color]),
    }));

  protected readonly streamId = signal('');
  protected readonly streamName = signal('');
  /** '' = colour only; otherwise exactly one normalised emoji. */
  protected readonly emojiValue = signal('');
  protected readonly colorValue = signal<StreamIconColor>('gray');
  protected readonly pending = signal(false);
  protected readonly notice = noticeSignal(this.i18n);
  /**
   * ADR-38 §5: `'error'` when the picker's lazy chunk or its data could
   * not be loaded (offline before first use) — colour editing still
   * works, only the picker area shows a short message instead.
   */
  protected readonly pickerState = signal<'loading' | 'ready' | 'error'>(
    'loading',
  );
  /** #339: the picker is closed behind „Emoji wählen“ until toggled open. */
  protected readonly pickerOpen = signal(false);
  private savedEmoji = '';
  private savedColor: StreamIconColor = 'gray';
  /** The currently saved icon's image id, if any (null = none). */
  private readonly savedImageId = signal<string | null>(null);
  /** Whether an icon is currently saved (shows „Entfernen“). */
  protected readonly hasSavedIcon = signal(false);
  /** A freshly picked, client-resized photo not uploaded yet. */
  private readonly pickedFile = signal<Blob | null>(null);
  /** Local object URL for `pickedFile`'s preview; revoked on replace/close. */
  protected readonly photoPreviewUrl = signal<string | null>(null);
  /** User asked to drop the current/picked image back to letter/emoji. */
  private readonly imageRemoved = signal(false);
  /** Guards a picker load that outlives its dialog open() (stale apply). */
  private openSequence = 0;

  protected readonly previewIcon = computed<StreamIcon>(() => ({
    streamId: this.streamId(),
    emoji: this.emojiValue() || null,
    color: this.colorValue(),
    // Own icon images are shown via [imageUrl] on app-stream-avatar, not here.
    imageId: null,
  }));
  protected readonly previewImageUrl = computed(() => {
    if (this.imageRemoved()) return null;
    return (
      this.photoPreviewUrl() ??
      this.streamIconState.iconImageUrl(this.streamId())
    );
  });

  protected readonly hasImage = computed(
    () =>
      !this.imageRemoved() &&
      (this.pickedFile() !== null || this.savedImageId() !== null),
  );
  /** #339: whether an emoji is currently chosen (drives the round remove button). */
  protected readonly hasEmoji = computed(() => this.emojiValue() !== '');
  /** #339: the shared round remove button is shown for either a photo or an emoji. */
  protected readonly canRemovePreview = computed(
    () => this.hasImage() || this.hasEmoji(),
  );
  protected readonly unchanged = computed(
    () =>
      this.emojiValue() === this.savedEmoji &&
      this.colorValue() === this.savedColor &&
      this.pickedFile() === null &&
      !this.imageRemoved(),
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
    this.savedImageId.set(icon?.imageId ?? null);
    this.hasSavedIcon.set(!!icon);
    this.emojiValue.set(this.savedEmoji);
    this.colorValue.set(this.savedColor);
    this.notice.set('');
    this.clearPickedPhoto();
    this.imageRemoved.set(false);
    // #282 review: a write abandoned by the identity guard leaves `pending`
    // set; a fresh open must never start disabled.
    this.pending.set(false);
    // #339: a picker left open from a previous stream must not survive
    // the switch (stale ResizeObserver target, confusing re-render).
    this.closePicker();
    showModalDialog(this.dialogRef().nativeElement);
  }

  /**
   * #339: „Emoji wählen“ toggles the picker. Opening loads the picker
   * module on first use (module-level promise, own lazy chunk — see
   * `loadPickerModule`); closing drops the DOM and disconnects the fit
   * `ResizeObserver` (#333).
   */
  protected togglePicker(): void {
    if (this.disabled()) return;
    if (this.pickerOpen()) {
      this.closePicker();
      return;
    }
    this.pickerOpen.set(true);
    this.loadPicker();
  }

  /** #339: closes the picker (if open) and disconnects its ResizeObserver. */
  protected closePicker(): void {
    this.pickerOpen.set(false);
    this.pickerResize?.disconnect();
    this.pickerResize = null;
  }

  /**
   * ADR-38 §5 (ADR-39 §4): imports the picker module once (module-level
   * promise, own lazy chunk) and preflights the self-hosted data file for
   * the current display language; on either failure (offline before first
   * use) the picker area shows a short message and colour editing keeps
   * working.
   *
   * #388: the element is configured right after it is rendered, before the
   * module is imported. Otherwise it shows up unfitted (tabs sticking out of
   * the dialog until the data arrived) and starts loading the library's
   * default data from a third-party CDN.
   */
  private loadPicker(): void {
    const sequence = ++this.openSequence;
    const language = this.i18n.language();
    const dataSource = EMOJI_DATA_SOURCE[language];
    this.pickerState.set('loading');
    afterNextRender(
      () => {
        const el = this.pickerRef()?.nativeElement;
        if (!el || sequence !== this.openSequence) return;
        // Set before the upgrade, the element takes these over as its own.
        Object.assign(el, { locale: language, dataSource });
        this.fitPickerColumns(el);
        void this.loadPickerParts(sequence, el, language, dataSource);
      },
      { injector: this.injector },
    );
  }

  private async loadPickerParts(
    sequence: number,
    el: HTMLElement,
    language: Language,
    dataSource: string,
  ): Promise<void> {
    try {
      // Using the export keeps the module from being tree-shaken away;
      // importing it runs `customElements.define('emoji-picker', …)`.
      void (await loadPickerModule()).Picker;
      // #420: flat search field like everywhere else; the library offers no
      // variable for its background.
      const field = document.createElement('style');
      field.textContent = 'input.search{background:var(--field)}';
      el.shadowRoot?.append(field);
      // #327 review: a 404 or an HTML fallback counts as unavailable. GET
      // (not HEAD): only GET is answered by the service worker offline.
      const response = await fetch(dataSource);
      if (
        !response.ok ||
        !(response.headers.get('content-type') ?? '').includes('json')
      )
        throw new Error('emoji data unavailable');
      const i18n = (
        await (language === 'de'
          ? import('emoji-picker-element/i18n/de.js')
          : import('emoji-picker-element/i18n/en.js'))
      ).default;
      if (sequence !== this.openSequence) return;
      Object.assign(el, { i18n });
      this.pickerState.set('ready');
    } catch {
      if (sequence !== this.openSequence) return;
      this.pickerState.set('error');
    }
  }

  private pickerResize: ResizeObserver | null = null;

  constructor() {
    // #339: a picker's ResizeObserver must not survive the whole dialog
    // being destroyed (nested inside the stream manager dialog).
    inject(DestroyRef).onDestroy(() => this.pickerResize?.disconnect());
  }

  /**
   * #333: `emoji-picker` is `width: min-content` with a fixed grid of
   * `--num-columns` × emoji cell; 8 columns need ~344 px, wider than the
   * dialog on phones (282 px inside at 360 px) → horizontal scrolling.
   * Fit the column count to the width actually available instead.
   */
  private fitPickerColumns(el: HTMLElement): void {
    const wrap = el.parentElement;
    if (!wrap) return;
    const apply = () => {
      const width = wrap.clientWidth;
      el.style.setProperty('--num-columns', String(emojiPickerColumns(width)));
      // The category tabs (one per emoji group, nine without custom emoji)
      // form a fixed row too and were clipped on phones; shrink them to fit.
      // Before the picker rendered there are none to count yet.
      const tabs = el.shadowRoot?.querySelectorAll('.nav-button').length || 9;
      const tab = emojiPickerTab(width, tabs);
      el.style.setProperty('--category-emoji-size', `${tab.size}px`);
      el.style.setProperty('--category-emoji-padding', `${tab.padding}px`);
    };
    apply();
    this.pickerResize?.disconnect();
    if (typeof ResizeObserver === 'undefined') return;
    this.pickerResize = new ResizeObserver(apply);
    this.pickerResize.observe(wrap);
  }

  protected close(): void {
    this.clearPickedPhoto();
    this.closePicker();
    closeModalDialog(this.dialogRef().nativeElement);
  }

  /** Revokes the preview object URL and drops the picked (unuploaded) file. */
  private clearPickedPhoto(): void {
    const url = this.photoPreviewUrl();
    if (url) URL.revokeObjectURL(url);
    this.photoPreviewUrl.set(null);
    this.pickedFile.set(null);
  }

  /** „Foto wählen“ → hidden file input `change`. */
  protected async onPhotoChosen(event: Event): Promise<void> {
    if (!(event.target instanceof HTMLInputElement)) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || this.disabled()) return;
    this.notice.set('');
    try {
      const blob = await prepareImage(file);
      this.clearPickedPhoto();
      this.pickedFile.set(blob);
      this.photoPreviewUrl.set(URL.createObjectURL(blob));
      // ADR-38 §7: the picked image replaces any chosen emoji.
      this.emojiValue.set('');
      this.imageRemoved.set(false);
    } catch (error) {
      this.notice.set(
        error instanceof Error
          ? error.message
          : this.i18n.t('streams.icon.prepareFailed'),
      );
    }
  }

  /** „Bild entfernen“: back to letter/emoji on the colour. */
  protected removeImage(): void {
    if (this.disabled()) return;
    this.clearPickedPhoto();
    this.imageRemoved.set(true);
  }

  /** ADR-38 §5: `emoji-click` from the picker; invalid/custom ignored. */
  protected onEmojiClick(event: Event): void {
    const detail = (event as CustomEvent<{ unicode?: string }>).detail;
    const unicode = detail?.unicode;
    if (!unicode) return;
    const candidate = normalizeStreamIconEmoji(unicode);
    if (candidate) {
      this.emojiValue.set(candidate);
      // ADR-38 §7: picking an emoji clears a picked (unuploaded) photo.
      this.clearPickedPhoto();
      // #339: a successful choice closes the picker and returns focus to
      // the button that opened it.
      this.closePicker();
      this.emojiButtonRef()?.nativeElement.focus();
    }
  }

  /** „Kein Emoji“: back to colour-only. */
  protected clearEmoji(): void {
    if (this.disabled()) return;
    this.emojiValue.set('');
  }

  /**
   * #339: the shared round remove button on the preview. An image takes
   * priority (the same single control removes whichever is currently
   * shown); aria-label in the template reflects the same choice.
   */
  protected removePreview(): void {
    if (this.disabled()) return;
    if (this.hasImage()) this.removeImage();
    else this.clearEmoji();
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
    const pickedFile = this.pickedFile();
    const result = pickedFile
      ? await this.streamIconState.setImage(
          accountId,
          this.streamId(),
          pickedFile,
          this.colorValue(),
        )
      : await this.streamIconState.set(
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
    reason:
      | 'offline'
      | 'invalid'
      | 'forbidden'
      | 'notFound'
      | 'tooLarge'
      | 'unsupportedFormat'
      | 'quota'
      | 'conflict',
  ): string {
    if (reason === 'forbidden') return this.i18n.t('streams.icon.forbidden');
    // ADR-38 §7: everyday wording, reusing the existing entry-image wording
    // (apps/web/src/app/image-operations.ts).
    if (reason === 'tooLarge') return this.i18n.t('streams.icon.tooLarge');
    if (reason === 'unsupportedFormat')
      return this.i18n.t('streams.icon.unsupportedFormat');
    if (reason === 'quota') return this.i18n.t('streams.icon.quota');
    if (reason === 'conflict') return this.i18n.t('streams.icon.conflict');
    return this.i18n.t('streams.icon.genericFailed');
  }
}
