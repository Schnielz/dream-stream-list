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
    expect(validate({ streamId: 'stream-1', emoji: '🛒', color: 'gray' })).toBe(
      true,
    );
    expect(validate({ streamId: 'stream-1', emoji: null, color: 'gray' })).toBe(
      true,
    );
    expect(validate({ streamId: 'stream-1', emoji: '🛒', color: 'pink' })).toBe(
      false,
    );
    expect(
      validate({
        streamId: 'stream-1',
        emoji: '🛒',
        color: 'gray',
        extra: 1,
      }),
    ).toBe(false);
  });

  it('validates the icons response and the put request shapes', () => {
    const validateResponse = ajv.compile(streamIconsResponseSchema);
    expect(
      validateResponse({
        icons: [{ streamId: 'stream-1', emoji: '🛒', color: 'gray' }],
      }),
    ).toBe(true);
    expect(validateResponse({ icons: [], extra: 1 })).toBe(false);

    const validatePut = ajv.compile(streamIconPutRequestSchema);
    expect(validatePut({ emoji: '🛒', color: 'gray' })).toBe(true);
    expect(validatePut({ emoji: null, color: 'gray' })).toBe(true);
    expect(validatePut({ emoji: '🛒', color: 'gray', streamId: 'x' })).toBe(
      false,
    );
    expect(validatePut({ color: 'gray' })).toBe(false);
  });
});
