import type { StreamIcon, StreamIconColor } from '@dream-stream/contracts';
import { defaultStreamIconColor } from '@dream-stream/contracts';

/**
 * ADR-38 §4/§5 (#327): pure view model for one stream/folder-choice avatar
 * circle. Without a saved icon the colour is the id-derived fallback
 * (`defaultStreamIconColor`, never `null` any more — the plain accent
 * look is gone) and the text is today's initial letter
 * (`label.slice(0, 1).toLocaleUpperCase(locale)`, `locale` follows the
 * display language, ADR-39 §4); with an icon but no emoji, the letter is
 * kept but drawn on the icon's colour; with an emoji, the emoji replaces
 * the letter. `app-stream-avatar` builds on this (no DOM here).
 */
export interface StreamAvatarView {
  readonly text: string;
  readonly isEmoji: boolean;
  readonly color: StreamIconColor;
}

export function streamAvatarView(
  label: string,
  icon: StreamIcon | undefined,
  streamId: string,
  locale: string = 'de',
): StreamAvatarView {
  const initial = label.slice(0, 1).toLocaleUpperCase(locale);
  if (!icon)
    return {
      text: initial,
      isEmoji: false,
      color: defaultStreamIconColor(streamId),
    };
  if (icon.emoji !== null)
    return { text: icon.emoji, isEmoji: true, color: icon.color };
  return { text: initial, isEmoji: false, color: icon.color };
}
