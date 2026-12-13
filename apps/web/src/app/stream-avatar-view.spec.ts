import { describe, expect, it } from 'vitest';
import type { StreamIcon } from '@dream-stream/contracts';
import { streamAvatarView } from './stream-avatar-view';

describe('ADR-38 §4: streamAvatarView', () => {
  it('shows today\u2019s initial letter without an icon', () => {
    expect(streamAvatarView('Einkauf', undefined)).toEqual({
      text: 'E',
      isEmoji: false,
      color: null,
    });
  });

  it('uppercases per German locale, independent of the input case', () => {
    expect(streamAvatarView('ïnput', undefined).text).toBe(
      'ïnput'.slice(0, 1).toLocaleUpperCase('de'),
    );
  });

  it('shows the initial letter on the icon colour when only a colour is set', () => {
    const icon: StreamIcon = { streamId: 's1', emoji: null, color: 'blue' };
    expect(streamAvatarView('Einkauf', icon)).toEqual({
      text: 'E',
      isEmoji: false,
      color: 'blue',
    });
  });

  it('shows the emoji on the icon colour when an emoji is set', () => {
    const icon: StreamIcon = { streamId: 's1', emoji: '🛒', color: 'green' };
    expect(streamAvatarView('Einkauf', icon)).toEqual({
      text: '🛒',
      isEmoji: true,
      color: 'green',
    });
  });
});
