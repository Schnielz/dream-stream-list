import { safeStorage, type StorageLike } from './safe-storage.js';
/**
 * Selectable accent colour (#195). The single list of colours lives here;
 * styles.css derives every theme token from `--accent-hue`,
 * `--accent-chroma` and the two lightness values set by `applyAccent`.
 * Per device in localStorage, never per account (cosmetic, also before login).
 */
import { updateBrowserTheme } from './browser-theme.js';
import type { MessageKey } from './i18n/catalog.js';

export interface AccentColor {
  /** Stored id; never rename an existing one (stored values would fall back). */
  readonly id: string;
  /** German name shown as title and accessible name of the swatch. */
  readonly label: string;
  /** #352: catalog key of the swatch name, looked up in the active language. */
  readonly nameKey: MessageKey;
  /** OKLCH hue 0–360. */
  readonly hue: number;
  /** OKLCH chroma of `--accent` and `--accent-strong`. */
  readonly chroma: number;
  /** Lightness of `--accent` (0–1), default 0.52. */
  readonly lightness?: number;
  /** Lightness of `--accent-strong` (0–1), default 0.43. */
  readonly strongLightness?: number;
  /** `--accent` in sRGB hex for `<meta name="theme-color">` (unit-tested). */
  readonly themeColor: string;
}

export const ACCENT_STORAGE_KEY = 'dsl.accent.v1';

/**
 * To add a colour: append an entry, then run the accent unit test. It fails
 * until `themeColor` is the sRGB hex of `--accent` and both contrast checks
 * (white on `--accent`, `--accent-strong` on white, each ≥ 4.5:1) pass;
 * adjust `lightness`/`strongLightness` or `chroma` if needed.
 */
export const ACCENT_COLORS: readonly AccentColor[] = [
  {
    id: 'lila',
    label: 'Lila',
    nameKey: 'settings.accentLila',
    hue: 292,
    chroma: 0.17,
    themeColor: '#6E4FC1',
  },
  {
    id: 'blau',
    label: 'Blau',
    nameKey: 'settings.accentBlau',
    hue: 255,
    chroma: 0.15,
    themeColor: '#1F68BC',
  },
  {
    id: 'petrol',
    label: 'Petrol',
    nameKey: 'settings.accentPetrol',
    hue: 210,
    chroma: 0.09,
    themeColor: '#007785',
  },
  {
    id: 'gruen',
    label: 'Grün',
    nameKey: 'settings.accentGruen',
    hue: 150,
    chroma: 0.13,
    themeColor: '#1D7D3E',
  },
  {
    id: 'orange',
    label: 'Orange',
    nameKey: 'settings.accentOrange',
    hue: 50,
    chroma: 0.14,
    lightness: 0.56,
    strongLightness: 0.46,
    themeColor: '#B35713',
  },
  {
    id: 'beere',
    label: 'Beere',
    nameKey: 'settings.accentBeere',
    hue: 355,
    chroma: 0.17,
    themeColor: '#AE316E',
  },
];

export const DEFAULT_ACCENT: AccentColor = ACCENT_COLORS[0]!;

export function accentLightness(color: AccentColor): {
  readonly accent: number;
  readonly strong: number;
} {
  return {
    accent: color.lightness ?? 0.52,
    strong: color.strongLightness ?? 0.43,
  };
}

/** Lightness (0–1) and chroma of a token in the accent hue. */
export interface ToneOf {
  readonly lightness: number;
  readonly chroma: number;
}

/**
 * Bubble surfaces, the open check ring (#195) and the muted text of done
 * entries, in the accent hue. These are the values of `--bubble-own`,
 * `--bubble-done`, `--check-ring`, `--muted` and the other tokens named
 * below in styles.css; the unit test
 * checks their contrast per colour and the E2E test that the rendered tokens
 * equal them. #199: done bubbles are a lighter tone of the open ones (same
 * hue, some chroma) instead of near white.
 */
export const BUBBLE_TONES = {
  bubbleOwn: { lightness: 0.928, chroma: 0.04 },
  bubbleDone: { lightness: 0.965, chroma: 0.02 },
  /**
   * #237: bubbles another account added (`--bubble-foreign`,
   * `--bubble-foreign-done`): same hue, lighter and more neutral (lower
   * chroma) than own ones; done is lighter still, like own done bubbles.
   */
  bubbleForeign: { lightness: 0.972, chroma: 0.014 },
  bubbleForeignDone: { lightness: 0.993, chroma: 0.003 },
  checkRing: { lightness: 0.58, chroma: 0.09 },
  muted: { lightness: 0.5, chroma: 0.015 },
} as const satisfies Record<string, ToneOf>;

/** Dark counterparts in styles.css; rendered browser tests independently sample
 * CSS via Canvas sRGB, so these are not the only contrast oracle. */
export const DARK_TONES = {
  accent: { lightness: 0.78, chroma: 0.1 },
  strong: { lightness: 0.84, chroma: 0.08 },
  bubbleOwn: { lightness: 0.32, chroma: 0.04 },
  bubbleDone: { lightness: 0.27, chroma: 0.02 },
  bubbleForeign: { lightness: 0.25, chroma: 0.014 },
  bubbleForeignDone: { lightness: 0.21, chroma: 0.003 },
  checkRing: { lightness: 0.73, chroma: 0.07 },
  muted: { lightness: 0.78, chroma: 0.015 },
  ink: { lightness: 0.94, chroma: 0.01 },
  creator: { lightness: 0.75, chroma: 0.02 },
  price: { lightness: 0.24, chroma: 0.016 },
} as const satisfies Record<string, ToneOf>;

type Rgb = readonly [number, number, number];

/** OKLCH (L 0–1) to linear-light sRGB (Björn Ottosson's OKLab matrices). */
export function oklchToLinearSrgb(l: number, c: number, h: number): Rgb {
  const radians = (h * Math.PI) / 180;
  const a = c * Math.cos(radians);
  const b = c * Math.sin(radians);
  const lms = [
    l + 0.3963377774 * a + 0.2158037573 * b,
    l - 0.1055613458 * a - 0.0638541728 * b,
    l - 0.0894841775 * a - 1.291485548 * b,
  ].map((value) => value ** 3) as [number, number, number];
  const [x, y, z] = lms;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ];
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** sRGB hex (`#RRGGBB`, upper case) of an OKLCH colour, clipped to gamut. */
export function oklchToHex(l: number, c: number, h: number): string {
  return `#${oklchToLinearSrgb(l, c, h)
    .map((linear) => {
      const value = clamp01(linear);
      const encoded =
        value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
      return Math.round(encoded * 255)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')
    .toUpperCase()}`;
}

/** WCAG relative luminance of linear-light sRGB channels (clipped to gamut). */
export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * clamp01(r) + 0.7152 * clamp01(g) + 0.0722 * clamp01(b);
}

/** WCAG contrast ratio of two relative luminances (order does not matter). */
export function contrastRatio(first: number, second: number): number {
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** Just the parts of `Storage` the accent needs (easy to fake in tests). */
export type AccentStorage = StorageLike;

/** The device storage; it never throws where `localStorage` is blocked. */
export function browserStorage(): AccentStorage | null {
  return safeStorage;
}

export function findAccent(id: string): AccentColor | undefined {
  return ACCENT_COLORS.find((color) => color.id === id);
}

/** Colour of a stored value; unknown or missing values give Lila. */
export function parseAccent(value: string | null | undefined): AccentColor {
  return (value && findAccent(value)) || DEFAULT_ACCENT;
}

/** Stored colour; unknown, missing or unreadable values give Lila. */
export function readStoredAccent(storage: AccentStorage | null): AccentColor {
  try {
    return parseAccent(storage?.getItem(ACCENT_STORAGE_KEY));
  } catch {
    return DEFAULT_ACCENT;
  }
}

/** Stores the colour id; false (never a throw) when storage refuses. */
export function storeAccent(
  storage: AccentStorage | null,
  color: AccentColor,
): boolean {
  if (!storage) return false;
  try {
    return storage.setItem(ACCENT_STORAGE_KEY, color.id) !== false;
  } catch {
    return false;
  }
}

/** 0.56 → "56%" (no floating-point noise in the CSS value). */
const percent = (value: number) => `${Math.round(value * 1000) / 10}%`;

/** Re-colours the whole app at once and updates the browser theme colour. */
export function applyAccent(doc: Document, color: AccentColor): void {
  const root = doc.documentElement;
  const { accent, strong } = accentLightness(color);
  root.style.setProperty('--accent-hue', String(color.hue));
  root.style.setProperty('--accent-chroma', String(color.chroma));
  root.style.setProperty('--accent-l', percent(accent));
  root.style.setProperty('--accent-strong-l', percent(strong));
  root.dataset['accent'] = color.id;
  root.dataset['accentThemeColor'] = color.themeColor;
  updateBrowserTheme(doc);
}

/**
 * Price chip (#202), the values of `--price-bg` (open) and `--muted` (done)
 * in stream-editor-price.css / styles.css. Open: `--accent-strong` text on
 * `chipOpen`; done: `--muted` text on the done bubble. Unit-tested per colour
 * for at least 4.5:1.
 */
export const PRICE_CHIP_TONES = {
  chipOpen: { lightness: 0.975, chroma: 0.016 },
  inkDone: { lightness: 0.5, chroma: 0.015 },
} as const satisfies Record<string, ToneOf>;

/**
 * #232: username of the creator in foreign bubbles, the colour of
 * `.creator-name` in stream-editor-foreign.css. Lower contrast than the
 * entry text (`--ink`), unit-tested per colour for at least 4.5:1 on open
 * and done bubbles.
 */
export const CREATOR_NAME_TONE = {
  lightness: 0.47,
  chroma: 0.02,
} as const satisfies ToneOf;
