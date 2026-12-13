import type { StreamIconColor } from '@dream-stream/contracts';

/**
 * ADR-38 §4: the 8-colour palette as literal sRGB hex pairs (background +
 * letter/emoji colour) for light and dark mode, kept in sync by hand with
 * the `[data-color]` rules in `stream-avatar.css` (mirrors how
 * `styles.css`'s accent tokens are the single source and other files
 * quote them). Hex, not `oklch()`, so `stream-avatar.spec.ts` can compute
 * WCAG contrast on the literal values without a browser.
 */
export const STREAM_ICON_PALETTE: Record<
  StreamIconColor,
  {
    readonly lightBg: string;
    readonly lightInk: string;
    readonly darkBg: string;
    readonly darkInk: string;
  }
> = {
  gray: {
    lightBg: '#E4E7EB',
    lightInk: '#3A4350',
    darkBg: '#3A4350',
    darkInk: '#DDE2E8',
  },
  red: {
    lightBg: '#FBE1E1',
    lightInk: '#8A1F1F',
    darkBg: '#5A2323',
    darkInk: '#F3C6C6',
  },
  orange: {
    lightBg: '#FCE3CB',
    lightInk: '#7A3B08',
    darkBg: '#5A3317',
    darkInk: '#F6CBA0',
  },
  yellow: {
    lightBg: '#FBEFC0',
    lightInk: '#6B5300',
    darkBg: '#52461A',
    darkInk: '#F0E19C',
  },
  green: {
    lightBg: '#DCEFD8',
    lightInk: '#1F5C22',
    darkBg: '#24402A',
    darkInk: '#BFE3BC',
  },
  teal: {
    lightBg: '#D4EEEC',
    lightInk: '#0B5A54',
    darkBg: '#1E4341',
    darkInk: '#A9E3DD',
  },
  blue: {
    lightBg: '#DCE6FB',
    lightInk: '#1F3E8A',
    darkBg: '#263355',
    darkInk: '#B9CBF5',
  },
  purple: {
    lightBg: '#ECE0FA',
    lightInk: '#5A2C94',
    darkBg: '#3A2A52',
    darkInk: '#D9C4F2',
  },
};

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

/** WCAG 2 contrast ratio between two sRGB hex colours (1:1 .. 21:1). */
export function contrastRatio(hexA: string, hexB: string): number {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}
