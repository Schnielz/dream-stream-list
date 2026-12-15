import { createRequire } from 'node:module';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  STREAM_ICON_COLORS,
  defaultStreamIconColor,
  normalizeStreamIconEmoji,
  routeContracts,
  streamIconPutRequestSchema,
  streamIconSchema,
  streamIconsResponseSchema,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

const ajv = new Ajv({ allErrors: true, strict: true });

describe('ADR-38 stream icon contracts', () => {
  describe('normalizeStreamIconEmoji', () => {
    const valid: readonly [string, string][] = [
      ['🛒', '🛒'],
      [' 🛒 ', '🛒'],
      ['👨‍👩‍👧', '👨‍👩‍👧'],
      ['👍🏽', '👍🏽'],
      ['🇩🇪', '🇩🇪'],
      ['🏴󠁧󠁢󠁥󠁮󠁧󠁿', '🏴󠁧󠁢󠁥󠁮󠁧󠁿'],
      ['1️⃣', '1️⃣'],
      ['❤️', '❤️'],
    ];
    for (const [input, expected] of valid) {
      it(`accepts ${JSON.stringify(input)}`, () => {
        expect(normalizeStreamIconEmoji(input)).toBe(expected);
      });
    }

    const invalid: readonly string[] = [
      '',
      '   ',
      'A',
      '1',
      'Einkauf',
      '🛒🛒',
      '🛒a',
      '\u0007',
      'x'.repeat(33),
    ];
    for (const input of invalid) {
      it(`rejects ${JSON.stringify(input)}`, () => {
        expect(normalizeStreamIconEmoji(input)).toBeNull();
      });
    }

    // #325: text-presentation symbols (Emoji without Emoji_Presentation and
    // without VS16) must be rejected; their emoji-presentation variants
    // (with VS16) must stay accepted.
    const rejectedTextPresentation: readonly string[] = [
      '©',
      '®',
      '™',
      '‼',
      '☺',
      '↔',
    ];
    for (const input of rejectedTextPresentation) {
      it(`rejects text-presentation symbol ${JSON.stringify(input)}`, () => {
        expect(normalizeStreamIconEmoji(input)).toBeNull();
      });
    }

    const acceptedEmojiPresentation: readonly string[] = [
      '©️',
      '™️',
      '☺️',
      '❤️',
      '1️⃣',
      '🇩🇪',
      '🏴󠁧󠁢󠁳󠁣󠁴󠁿',
      '👨‍👩‍👧',
      '👍🏽',
      '🛒',
      '🫫',
    ];
    for (const input of acceptedEmojiPresentation) {
      it(`accepts ${JSON.stringify(input)}`, () => {
        expect(normalizeStreamIconEmoji(input)).toBe(input);
      });
    }

    it('accepts every emoji value (incl. skins) from the emoji-picker-element-data de/cldr dataset', () => {
      const require = createRequire(import.meta.url);
      const data =
        require('emoji-picker-element-data/de/cldr/data.json') as readonly {
          emoji: string;
          group: number;
          skins?: readonly { emoji: string }[];
        }[];
      expect(data.length).toBeGreaterThan(0);
      // group 2 = bare skin-tone/hair modifiers used only to render the
      // skin-tone chooser widget; emoji-picker-element's own `allGroups`
      // (picker.js) excludes group 2 from the rendered categories, so
      // these bare modifiers are never emitted by a real emoji-click.
      const pickable = data.filter((entry) => entry.group !== 2);
      const rejected: string[] = [];
      for (const entry of pickable) {
        if (normalizeStreamIconEmoji(entry.emoji) !== entry.emoji) {
          rejected.push(entry.emoji);
        }
        for (const skin of entry.skins ?? []) {
          if (normalizeStreamIconEmoji(skin.emoji) !== skin.emoji) {
            rejected.push(skin.emoji);
          }
        }
      }
      expect(rejected).toEqual([]);
    });
  });

  describe('defaultStreamIconColor (ADR-38 §5, #327)', () => {
    it('is deterministic for the same id', () => {
      expect(defaultStreamIconColor('home')).toBe(
        defaultStreamIconColor('home'),
      );
    });

    it('always returns a palette member', () => {
      for (const id of ['', 'a', 'home', 'stream-with-a-very-long-id-123']) {
        expect(STREAM_ICON_COLORS).toContain(defaultStreamIconColor(id));
      }
    });

    it('matches a fixed table of ids (computed once, hard-coded)', () => {
      expect(defaultStreamIconColor('home')).toBe('blue');
      expect(defaultStreamIconColor('garden')).toBe('green');
      expect(defaultStreamIconColor('stream-42')).toBe('orange');
    });

    it('hits all eight colours across 800 synthetic ids', () => {
      const seen = new Set<string>();
      for (let i = 0; i < 800; i++)
        seen.add(defaultStreamIconColor(`stream-${i}`));
      expect([...seen].sort()).toEqual([...STREAM_ICON_COLORS].sort());
    });
  });

  it('exposes exactly the eight documented colours', () => {
    expect(STREAM_ICON_COLORS).toEqual([
      'gray',
      'red',
      'orange',
      'yellow',
      'green',
      'teal',
      'blue',
      'purple',
    ]);
  });

  it('declares the three stream-icon routes as implemented with their own error envelope', () => {
    for (const id of [
      'streamIcons.list',
      'streamIcons.put',
      'streamIcons.delete',
    ] as const) {
      const route = routeContracts.find((candidate) => candidate.id === id);
      expect(route?.implementationStatus).toBe('implemented');
      expect(route?.errorResponseSchema).toBe(
        routeContracts.find((c) => c.id === 'streamIcons.list')
          ?.errorResponseSchema,
      );
    }
  });

  it('validates documented examples and rejects additional properties', () => {
    for (const id of [
      'streamIcons.list',
      'streamIcons.put',
      'streamIcons.delete',
    ] as const) {
      const route = routeContracts.find((candidate) => candidate.id === id)!;
      const validateRequest = ajv.compile(route.requestSchema);
      expect(validateRequest(contractExamples[id].validRequest)).toBe(true);
      expect(validateRequest(contractExamples[id].invalidRequest)).toBe(false);
      const validateResponse = ajv.compile(route.responseSchema);
      expect(validateResponse(contractExamples[id].validResponse)).toBe(true);
    }
  });

  it('rejects an unknown colour and additional properties on the icon shape', () => {
    const validate = ajv.compile(streamIconSchema);
    expect(
      validate({
        streamId: 'stream-1',
        emoji: '🛒',
        color: 'gray',
        imageId: null,
      }),
    ).toBe(true);
    expect(
      validate({
        streamId: 'stream-1',
        emoji: null,
        color: 'gray',
        imageId: null,
      }),
    ).toBe(true);
    expect(
      validate({
        streamId: 'stream-1',
        emoji: '🛒',
        color: 'pink',
        imageId: null,
      }),
    ).toBe(false);
    expect(
      validate({
        streamId: 'stream-1',
        emoji: '🛒',
        color: 'gray',
        imageId: null,
        extra: 1,
      }),
    ).toBe(false);
  });

  // ADR-38 §7 (#282 PR 2): `imageId` is a required field in the wire shape.
  it('requires imageId on the icon shape and accepts a valid image id', () => {
    const validate = ajv.compile(streamIconSchema);
    expect(validate({ streamId: 'stream-1', emoji: '🛒', color: 'gray' })).toBe(
      false,
    );
    expect(
      validate({
        streamId: 'stream-1',
        emoji: null,
        color: 'gray',
        imageId: '12345678-1234-1234-1234-123456789012',
      }),
    ).toBe(true);
    expect(
      validate({
        streamId: 'stream-1',
        emoji: null,
        color: 'gray',
        imageId: 'not-a-uuid',
      }),
    ).toBe(false);
  });

  it('validates the icons response and the put request shapes', () => {
    const validateResponse = ajv.compile(streamIconsResponseSchema);
    expect(
      validateResponse({
        icons: [
          { streamId: 'stream-1', emoji: '🛒', color: 'gray', imageId: null },
        ],
      }),
    ).toBe(true);
    expect(validateResponse({ icons: [], extra: 1 })).toBe(false);

    const validatePut = ajv.compile(streamIconPutRequestSchema);
    expect(validatePut({ emoji: '🛒', color: 'gray' })).toBe(true);
    expect(validatePut({ emoji: null, color: 'gray' })).toBe(true);
    expect(validatePut({ emoji: null, color: 'gray', imageId: null })).toBe(
      true,
    );
    expect(
      validatePut({
        emoji: null,
        color: 'gray',
        imageId: '12345678-1234-1234-1234-123456789012',
      }),
    ).toBe(true);
    expect(validatePut({ emoji: '🛒', color: 'gray', streamId: 'x' })).toBe(
      false,
    );
    expect(validatePut({ color: 'gray' })).toBe(false);
    expect(validatePut({ emoji: null, color: 'gray', imageId: 'nope' })).toBe(
      false,
    );
  });
});
