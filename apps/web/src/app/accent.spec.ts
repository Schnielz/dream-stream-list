import { afterEach, describe, expect, it } from 'vitest';
import {
  ACCENT_COLORS,
  ACCENT_STORAGE_KEY,
  BUBBLE_TONES,
  CREATOR_NAME_TONE,
  DEFAULT_ACCENT,
  DARK_TONES,
  PRICE_CHIP_TONES,
  accentLightness,
  applyAccent,
  contrastRatio,
  oklchToHex,
  oklchToLinearSrgb,
  parseAccent,
  readStoredAccent,
  relativeLuminance,
  storeAccent,
} from './accent';

/** Minimal Storage stand-in; `fail` makes every access throw. */
function memoryStorage(initial: Record<string, string> = {}, fail = false) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key: string): string | null {
      if (fail) throw new DOMException('denied', 'SecurityError');
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      if (fail) throw new DOMException('full', 'QuotaExceededError');
      data.set(key, value);
    },
  };
}

const WHITE = 1;

describe('keyboard-pressed filled action contrast (#164)', () => {
  for (const color of ACCENT_COLORS) {
    for (const mode of ['light', 'dark'] as const) {
      it(`${color.label}/${mode}: on-accent stays AA on the strong active surface`, () => {
        const foreground =
          mode === 'light'
            ? 1
            : relativeLuminance(
                [0x14, 0x17, 0x1e].map((channel) => {
                  const encoded = channel / 255;
                  return encoded <= 0.04045
                    ? encoded / 12.92
                    : ((encoded + 0.055) / 1.055) ** 2.4;
                }) as [number, number, number],
              );
        const { strong } = accentLightness(color);
        const background =
          mode === 'light'
            ? oklchToLinearSrgb(strong, color.chroma, color.hue)
            : oklchToLinearSrgb(
                DARK_TONES.strong.lightness,
                DARK_TONES.strong.chroma,
                color.hue,
              );
        expect(
          contrastRatio(foreground, relativeLuminance(background)),
        ).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe('dark accent contrast (#164)', () => {
  for (const color of ACCENT_COLORS) {
    it(`${color.label}: text, links, names, price, controls and filled actions remain readable`, () => {
      const tone = (key: keyof typeof DARK_TONES) => {
        const { lightness, chroma } = DARK_TONES[key];
        return relativeLuminance(
          oklchToLinearSrgb(lightness, chroma, color.hue),
        );
      };
      const onAccent = relativeLuminance(
        [0x14, 0x17, 0x1e].map((channel) => {
          const encoded = channel / 255;
          return encoded <= 0.04045
            ? encoded / 12.92
            : ((encoded + 0.055) / 1.055) ** 2.4;
        }) as [number, number, number],
      );
      expect(contrastRatio(onAccent, tone('accent'))).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(onAccent, tone('strong'))).toBeGreaterThanOrEqual(
        4.5,
      );
      for (const background of [
        'bubbleOwn',
        'bubbleDone',
        'bubbleForeign',
        'bubbleForeignDone',
        'price',
      ] as const) {
        for (const foreground of ['ink', 'muted', 'creator', 'strong'] as const)
          expect(
            contrastRatio(tone(foreground), tone(background)),
          ).toBeGreaterThanOrEqual(4.5);
        for (const foreground of ['accent', 'checkRing'] as const)
          expect(
            contrastRatio(tone(foreground), tone(background)),
          ).toBeGreaterThanOrEqual(3);
      }
      expect(DARK_TONES.bubbleOwn.lightness).not.toBe(
        DARK_TONES.bubbleForeign.lightness,
      );
      expect(DARK_TONES.bubbleDone.lightness).not.toBe(
        DARK_TONES.bubbleForeignDone.lightness,
      );
    });
  }
});

describe('accent palette (#195)', () => {
  it('offers at least six named colours with Lila as the default', () => {
    expect(ACCENT_COLORS.map((color) => color.id)).toEqual([
      'lila',
      'blau',
      'petrol',
      'gruen',
      'orange',
      'beere',
    ]);
    expect(ACCENT_COLORS.map((color) => color.label)).toEqual([
      'Lila',
      'Blau',
      'Petrol',
      'Grün',
      'Orange',
      'Beere',
    ]);
    expect(DEFAULT_ACCENT).toBe(ACCENT_COLORS[0]);
    expect(DEFAULT_ACCENT).toMatchObject({ hue: 292, chroma: 0.17 });
    expect(new Set(ACCENT_COLORS.map((color) => color.id)).size).toBe(
      ACCENT_COLORS.length,
    );
  });

  it('keeps the default violet equal to the static theme colour and manifest', () => {
    expect(oklchToHex(0.52, 0.17, 292)).toBe('#6E4FC1');
    expect(DEFAULT_ACCENT.themeColor).toBe('#6E4FC1');
  });

  for (const color of ACCENT_COLORS) {
    describe(color.label, () => {
      const { accent, strong } = accentLightness(color);

      it('has a precomputed theme colour equal to its --accent in sRGB', () => {
        expect(color.themeColor).toBe(
          oklchToHex(accent, color.chroma, color.hue),
        );
      });

      it('stays inside the sRGB gamut for --accent', () => {
        for (const channel of oklchToLinearSrgb(
          accent,
          color.chroma,
          color.hue,
        )) {
          expect(channel).toBeGreaterThanOrEqual(-0.0001);
          expect(channel).toBeLessThanOrEqual(1.0001);
        }
      });

      it('has white on --accent and --accent-strong on white of at least 4.5:1', () => {
        const accentY = relativeLuminance(
          oklchToLinearSrgb(accent, color.chroma, color.hue),
        );
        const strongY = relativeLuminance(
          oklchToLinearSrgb(strong, color.chroma, color.hue),
        );
        expect(contrastRatio(WHITE, accentY)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(strongY, WHITE)).toBeGreaterThanOrEqual(4.5);
      });

      // Luminance of a bubble token (BUBBLE_TONES = styles.css) in this hue.
      const tone = (name: keyof typeof BUBBLE_TONES) =>
        relativeLuminance(
          oklchToLinearSrgb(
            BUBBLE_TONES[name].lightness,
            BUBBLE_TONES[name].chroma,
            color.hue,
          ),
        );
      const accentY = relativeLuminance(
        oklchToLinearSrgb(accent, color.chroma, color.hue),
      );
      const strongY = relativeLuminance(
        oklchToLinearSrgb(strong, color.chroma, color.hue),
      );

      // Links in bubbles use --accent-strong: --accent alone is below 4.5:1
      // on --bubble-own for some colours. Link chip and preview card are
      // lighter than the bubble, so they have even more contrast.
      it('has bubble link text (--accent-strong) of at least 4.5:1 on own and done bubbles', () => {
        expect(
          contrastRatio(strongY, tone('bubbleOwn')),
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(strongY, tone('bubbleDone')),
        ).toBeGreaterThanOrEqual(4.5);
      });

      it('has an open check ring (--check-ring) of at least 3:1 on the own bubble', () => {
        expect(
          contrastRatio(tone('checkRing'), tone('bubbleOwn')),
        ).toBeGreaterThanOrEqual(3);
      });

      // #202: price chip. Open: strong accent on the chip; done: muted text on
      // the done bubble. Both must stay readable (≥ 4.5:1) in every accent.
      it('has a price chip of at least 4.5:1, open (on the chip and on the own bubble) and done (muted on the done bubble)', () => {
        const chipOpen = relativeLuminance(
          oklchToLinearSrgb(
            PRICE_CHIP_TONES.chipOpen.lightness,
            PRICE_CHIP_TONES.chipOpen.chroma,
            color.hue,
          ),
        );
        const mutedInk = relativeLuminance(
          oklchToLinearSrgb(
            PRICE_CHIP_TONES.inkDone.lightness,
            PRICE_CHIP_TONES.inkDone.chroma,
            color.hue,
          ),
        );
        expect(contrastRatio(strongY, chipOpen)).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(strongY, tone('bubbleOwn')),
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(mutedInk, tone('bubbleDone')),
        ).toBeGreaterThanOrEqual(4.5);
      });

      it('has a done tick (--accent) of at least 3:1 on the done bubble', () => {
        expect(
          contrastRatio(accentY, tone('bubbleDone')),
        ).toBeGreaterThanOrEqual(3);
      });

      // #232: smaller and a bit lighter than the text, still AA on open and
      // tinted done bubbles.
      it('has a creator name of at least 4.5:1 on open and done bubbles, below the text contrast', () => {
        const name = relativeLuminance(
          oklchToLinearSrgb(
            CREATOR_NAME_TONE.lightness,
            CREATOR_NAME_TONE.chroma,
            color.hue,
          ),
        );
        const ink = relativeLuminance(
          oklchToLinearSrgb(0.24, 0.015, color.hue),
        );
        for (const bubble of ['bubbleOwn', 'bubbleDone'] as const) {
          expect(contrastRatio(name, tone(bubble))).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(name, tone(bubble))).toBeLessThan(
            contrastRatio(ink, tone(bubble)),
          );
        }
      });

      it('has muted done text (--muted) of at least 4.5:1 on the done bubble', () => {
        expect(
          contrastRatio(tone('muted'), tone('bubbleDone')),
        ).toBeGreaterThanOrEqual(4.5);
      });

      // #237: foreign bubbles (open/done) keep every text, name, link and
      // check readable; own bubbles are covered above and here for the text.
      it('has text, names, links and checks readable on own and foreign, open and done bubbles', () => {
        const ink = relativeLuminance(
          oklchToLinearSrgb(0.24, 0.015, color.hue),
        );
        const name = relativeLuminance(
          oklchToLinearSrgb(
            CREATOR_NAME_TONE.lightness,
            CREATOR_NAME_TONE.chroma,
            color.hue,
          ),
        );
        for (const open of ['bubbleOwn', 'bubbleForeign'] as const) {
          expect(contrastRatio(ink, tone(open))).toBeGreaterThanOrEqual(4.5);
          expect(
            contrastRatio(tone('checkRing'), tone(open)),
          ).toBeGreaterThanOrEqual(3);
        }
        for (const done of ['bubbleDone', 'bubbleForeignDone'] as const) {
          expect(
            contrastRatio(tone('muted'), tone(done)),
          ).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(accentY, tone(done))).toBeGreaterThanOrEqual(3);
        }
        for (const bubble of [
          'bubbleOwn',
          'bubbleDone',
          'bubbleForeign',
          'bubbleForeignDone',
        ] as const) {
          expect(contrastRatio(name, tone(bubble))).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(strongY, tone(bubble))).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      });

      it('has foreign bubbles lighter and more neutral than own ones, done still lighter, never white', () => {
        const { bubbleOwn, bubbleDone, bubbleForeign, bubbleForeignDone } =
          BUBBLE_TONES;
        expect(bubbleForeign.lightness).toBeGreaterThan(bubbleOwn.lightness);
        expect(bubbleForeign.chroma).toBeLessThan(bubbleOwn.chroma / 2);
        expect(bubbleForeignDone.lightness).toBeGreaterThan(
          bubbleForeign.lightness,
        );
        expect(bubbleForeignDone.chroma).toBeLessThan(bubbleDone.chroma);
        // Visibly different from each other (OKLab distance).
        const distance = (
          a: { lightness: number; chroma: number },
          b: { lightness: number; chroma: number },
        ) => Math.hypot(a.lightness - b.lightness, a.chroma - b.chroma);
        expect(distance(bubbleForeign, bubbleOwn)).toBeGreaterThan(0.04);
        expect(distance(bubbleForeign, bubbleForeignDone)).toBeGreaterThan(
          0.015,
        );
        for (const tone of [bubbleForeign, bubbleForeignDone])
          expect(oklchToHex(tone.lightness, tone.chroma, color.hue)).not.toBe(
            '#FFFFFF',
          );
      });

      // #199: a lighter tone of the open bubble in the same hue, not white.
      it('has a done bubble that is tinted and lighter than the open bubble', () => {
        const { bubbleDone, bubbleOwn } = BUBBLE_TONES;
        expect(bubbleDone.lightness).toBeGreaterThan(bubbleOwn.lightness);
        expect(bubbleDone.lightness).toBeLessThanOrEqual(0.97);
        expect(bubbleDone.chroma).toBeGreaterThanOrEqual(0.012);
        expect(
          oklchToHex(bubbleDone.lightness, bubbleDone.chroma, color.hue),
        ).not.toBe('#FFFFFF');
      });
    });
  }

  it('computes WCAG contrast like the reference values', () => {
    expect(contrastRatio(1, 0)).toBeCloseTo(21, 5);
    expect(contrastRatio(0.5, 0.5)).toBe(1);
    // #767676 on white is the classic 4.54:1 boundary grey.
    const channel = ((0x76 / 255 + 0.055) / 1.055) ** 2.4;
    const grey = relativeLuminance([channel, channel, channel]);
    expect(contrastRatio(1, grey)).toBeCloseTo(4.54, 2);
  });
});

describe('accent storage (#195)', () => {
  it('uses a versioned key and stores only the colour id', () => {
    const storage = memoryStorage();
    expect(ACCENT_STORAGE_KEY).toBe('dsl.accent.v1');
    expect(storeAccent(storage, ACCENT_COLORS[1]!)).toBe(true);
    expect(storage.data.get('dsl.accent.v1')).toBe('blau');
    expect(readStoredAccent(storage)).toBe(ACCENT_COLORS[1]);
  });

  it('falls back to Lila without a stored value or storage', () => {
    expect(readStoredAccent(memoryStorage())).toBe(DEFAULT_ACCENT);
    expect(readStoredAccent(null)).toBe(DEFAULT_ACCENT);
  });

  for (const corrupt of ['', 'BLAU', 'pink', '{"id":"blau"}', 'blau ', '0']) {
    it(`falls back to Lila for the unknown value ${JSON.stringify(corrupt)}`, () => {
      expect(
        readStoredAccent(memoryStorage({ [ACCENT_STORAGE_KEY]: corrupt })),
      ).toBe(DEFAULT_ACCENT);
    });
  }

  it('parses a raw value with the same fallback', () => {
    expect(parseAccent('beere')).toBe(ACCENT_COLORS[5]);
    expect(parseAccent(null)).toBe(DEFAULT_ACCENT);
    expect(parseAccent(undefined)).toBe(DEFAULT_ACCENT);
    expect(parseAccent('Beere')).toBe(DEFAULT_ACCENT);
  });

  it('ignores values under other (older or newer) keys', () => {
    expect(readStoredAccent(memoryStorage({ 'dsl.accent.v2': 'gruen' }))).toBe(
      DEFAULT_ACCENT,
    );
  });

  it('never throws when localStorage refuses access', () => {
    const storage = memoryStorage({}, true);
    expect(readStoredAccent(storage)).toBe(DEFAULT_ACCENT);
    expect(storeAccent(storage, ACCENT_COLORS[2]!)).toBe(false);
    expect(storeAccent(null, ACCENT_COLORS[2]!)).toBe(false);
  });
});

describe('applying an accent (#195)', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('style');
    document.head
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((meta) => meta.remove());
  });

  it('sets the theme tokens on the root element and the theme colour', () => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = '#6E4FC1';
    document.head.append(meta);
    const orange = ACCENT_COLORS.find((color) => color.id === 'orange')!;
    applyAccent(document, orange);
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--accent-hue')).toBe(String(orange.hue));
    expect(style.getPropertyValue('--accent-chroma')).toBe(
      String(orange.chroma),
    );
    expect(accentLightness(orange)).toEqual({ accent: 0.56, strong: 0.46 });
    expect(style.getPropertyValue('--accent-l')).toBe('56%');
    expect(style.getPropertyValue('--accent-strong-l')).toBe('46%');
    expect(meta.content).toBe(orange.themeColor);
    expect(document.documentElement.dataset['accent']).toBe('orange');
  });

  it('works without a theme-color meta element', () => {
    expect(() => applyAccent(document, DEFAULT_ACCENT)).not.toThrow();
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--accent-hue')).toBe('292');
    expect(style.getPropertyValue('--accent-l')).toBe('52%');
    expect(style.getPropertyValue('--accent-strong-l')).toBe('43%');
  });
});
