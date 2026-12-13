import type { StreamIcon, StreamIconColor } from '@dream-stream/contracts';

/**
 * ADR-38 §4: pure view model for one stream/folder-choice avatar circle.
 * Without an icon the colour is `null` and the text is today's initial
 * letter (`label.slice(0, 1).toLocaleUpperCase('de')`, unchanged); with an
 * icon but no emoji, the letter is kept but drawn on the icon's colour;
 * with an emoji, the emoji replaces the letter. Leaf 2 builds
 * `app-stream-avatar` on this (no DOM here).
 */
export interface StreamAvatarView {
  readonly text: string;
  readonly isEmoji: boolean;
  readonly color: StreamIconColor | null;
}

export function streamAvatarView(
  label: string,
  icon: StreamIcon | undefined,
): StreamAvatarView {
  const initial = label.slice(0, 1).toLocaleUpperCase('de');
  if (!icon) return { text: initial, isEmoji: false, color: null };
  if (icon.emoji !== null)
    return { text: icon.emoji, isEmoji: true, color: icon.color };
  return { text: initial, isEmoji: false, color: icon.color };
}
