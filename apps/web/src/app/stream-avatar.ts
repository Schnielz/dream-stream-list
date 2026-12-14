import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { StreamIcon } from '@dream-stream/contracts';
import { streamAvatarView } from './stream-avatar-view';

/**
 * ADR-38 §4/§5 (#327): the avatar circle shown in the stream list, folder
 * contents, header and search hits, and the share-view choices. Pure
 * presentation over `streamAvatarView`; size comes from the host
 * (`--avatar-size`, default 40 px for the list), so callers keep their own
 * sizes (list 40 px, share-view 36 px, icon dialog preview 72 px, header
 * 24 px). `aria-hidden` as before — the stream/folder name is always
 * shown right next to it. `streamId` is required: without a saved icon
 * the colour is derived from it, so every caller must pass the real id.
 */
@Component({
  selector: 'app-stream-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stream-avatar.html',
  styleUrl: './stream-avatar.css',
})
export class StreamAvatar {
  readonly label = input.required<string>();
  readonly streamId = input.required<string>();
  readonly icon = input<StreamIcon | undefined>(undefined);

  protected readonly view = () =>
    streamAvatarView(this.label(), this.icon(), this.streamId());
}
