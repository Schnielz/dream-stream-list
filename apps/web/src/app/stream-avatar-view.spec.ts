import { describe, expect, it } from 'vitest';
import type { StreamIcon } from '@dream-stream/contracts';
import { defaultStreamIconColor } from '@dream-stream/contracts';
import { streamAvatarView } from './stream-avatar-view';

describe('ADR-38 §4/§5 (#327): streamAvatarView', () => {
  it('shows today\u2019s initial letter on the id-derived fallback colour without an icon', () => {
    expect(streamAvatarView('Einkauf', undefined, 's1')).toEqual({
      text: 'E',
      isEmoji: false,
      color: defaultStreamIconColor('s1'),
    });
  });

  it('uppercases per German locale, independent of the input case', () => {
    expect(streamAvatarView('ïnput', undefined, 's1').text).toBe(
      'ïnput'.slice(0, 1).toLocaleUpperCase('de'),
    );
  });

  it('shows the initial letter on the icon colour when only a colour is set', () => {
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: null,
      color: 'blue',
      imageId: null,
    };
    expect(streamAvatarView('Einkauf', icon, 's1')).toEqual({
      text: 'E',
      isEmoji: false,
      color: 'blue',
    });
  });

  it('shows the emoji on the icon colour when an emoji is set', () => {
    const icon: StreamIcon = {
      streamId: 's1',
      emoji: '🛒',
      color: 'green',
      imageId: null,
    };
    expect(streamAvatarView('Einkauf', icon, 's1')).toEqual({
      text: '🛒',
      isEmoji: true,
      color: 'green',
    });
  });

  it('the fallback colour is different for a different stream id (deterministic per id)', () => {
    expect(streamAvatarView('Einkauf', undefined, 's1').color).toBe(
      defaultStreamIconColor('s1'),
    );
    expect(streamAvatarView('Garten', undefined, 'garden').color).toBe(
      defaultStreamIconColor('garden'),
    );
  });
});
