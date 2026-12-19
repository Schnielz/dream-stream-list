import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import type { StreamIcon } from '@dream-stream/contracts';
import { streamAvatarView } from './stream-avatar-view';
import { I18n } from './i18n/i18n';

/**
 * ADR-38 §4/§5 (#327): the avatar circle shown in the stream list, folder
 * contents, header and search hits, and the share-view choices. Pure
 * presentation over `streamAvatarView`; size comes from the host
 * (`--avatar-size`, default 40 px for the list), so callers keep their own
 * sizes (list 40 px, share-view 36 px, icon dialog preview 72 px, header
 * 24 px). `aria-hidden` as before — the stream/folder name is always
 * shown right next to it. `streamId` is required: without a saved icon
 * the colour is derived from it, so every caller must pass the real id.
 *
 * ADR-38 §7 (#282 PR 2): `imageUrl` (a live thumb route, a cached blob
 * URL, or a local object URL for an unsaved preview) replaces the
 * letter/emoji entirely, drawn with `object-fit: cover` over the colour
 * background. A load error falls back to the letter/emoji on the colour
 * and remembers the failed URL so it never retries/flickers in a loop; a
 * different `imageUrl` (e.g. a new `imageId`) clears that memory.
 */
@Component({
  selector: 'app-stream-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-avatar.html',
  styleUrl: './stream-avatar.css',
})
export class StreamAvatar {
  private readonly i18n = inject(I18n);
  readonly label = input.required<string>();
  readonly streamId = input.required<string>();
  readonly icon = input<StreamIcon | undefined>(undefined);
  readonly imageUrl = input<string | null>(null);

  private readonly failedUrl = signal<string | null>(null);
  /** #339: the last `imageUrl` that actually fired `(load)`, not errored. */
  private readonly loadedUrl = signal<string | null>(null);

  protected readonly view = () =>
    streamAvatarView(
      this.label(),
      this.icon(),
      this.streamId(),
      this.i18n.locale(),
    );

  /** The image to show, unless it is the one remembered as failed. */
  protected readonly showImageUrl = () => {
    const url = this.imageUrl();
    return url && url !== this.failedUrl() ? url : null;
  };

  /**
   * #339: true only while the currently shown image has actually loaded.
   * Drives `.has-image`, which hides the colour behind it (no fringe) —
   * false again while loading a new URL or after an error, so the
   * colour/letter fallback stays visible exactly then.
   */
  protected readonly hasLoadedImage = () => {
    const url = this.showImageUrl();
    return url !== null && url === this.loadedUrl();
  };

  constructor() {
    // A new URL (different image) deserves a fresh attempt.
    effect(() => {
      const url = this.imageUrl();
      if (url !== this.failedUrl()) this.failedUrl.set(null);
    });
  }

  protected onImageLoad(): void {
    this.loadedUrl.set(this.imageUrl());
  }

  protected onImageError(): void {
    this.failedUrl.set(this.imageUrl());
    if (this.loadedUrl() === this.imageUrl()) this.loadedUrl.set(null);
  }
}
