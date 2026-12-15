/**
 * Stream icons (#282, ADR-38): emoji + colour, shared by every member of a
 * stream; the owner sets it. Pure constants and the emoji normalisation
 * rule live here (no DOM, no I/O); server and web import exactly this.
 */

/** ADR-38 §1: the fixed eight-colour palette, also the schema CHECK values. */
export const STREAM_ICON_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
] as const;
export type StreamIconColor = (typeof STREAM_ICON_COLORS)[number];

export function isStreamIconColor(value: unknown): value is StreamIconColor {
  return (
    typeof value === 'string' &&
    (STREAM_ICON_COLORS as readonly string[]).includes(value)
  );
}

/**
 * ADR-38 §5 (Nachtrag #327): the start colour every avatar shows without a
 * saved icon, derived from the stream id alone so every member/device
 * agrees without a migration. FNV-1a 32-bit over the UTF-16 code units of
 * `streamId`, then `hash % 8` indexes `STREAM_ICON_COLORS`.
 */
export function defaultStreamIconColor(streamId: string): StreamIconColor {
  let hash = 0x811c9dc5;
  for (let i = 0; i < streamId.length; i++) {
    hash ^= streamId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash = hash >>> 0;
  return STREAM_ICON_COLORS[hash % STREAM_ICON_COLORS.length]!;
}

/** Wire length bound; the JSON schema checks only this (ADR-38 §2). */
export const STREAM_ICON_EMOJI_MAX_LENGTH = 32;

/** Combining enclosing keycap, e.g. `1️⃣` (digit + VS16 + this). */
const KEYCAP = '\u20e3';
const PICTOGRAPHIC_OR_FLAG =
  /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
/** Variation Selector-16: forces emoji presentation on an otherwise
 * text-presentation symbol (e.g. `©️` = U+00A9 + VS16). */
const VS16 = '\uFE0F';
/** #325 Nachtrag: exactly one code point, `\p{Emoji}` but not
 * `\p{Emoji_Presentation}` and no VS16 → text-presentation symbol like
 * `©`, `®`, `™`, `‼`, `☺`, `↔`. Measured: this is deliberately NOT
 * "Extended_Pictographic without Emoji_Presentation" — on this Node
 * runtime several newer emoji (🫫 🫹 🫺 🫌 🫝 🛙 🪋 🪌 🪍) lack the
 * `Emoji_Presentation` property but are also not `\p{Emoji}` here, so the
 * rule above leaves them accepted. */
const TEXT_PRESENTATION_SYMBOL = /^\p{Emoji}$/u;
const EMOJI_PRESENTATION = /^\p{Emoji_Presentation}$/u;

function isEmojiGrapheme(grapheme: string): boolean {
  return grapheme.includes(KEYCAP) || PICTOGRAPHIC_OR_FLAG.test(grapheme);
}

function isTextPresentationSymbol(grapheme: string): boolean {
  if (grapheme.includes(VS16)) return false;
  const codePoints = [...grapheme];
  if (codePoints.length !== 1) return false;
  const codePoint = codePoints[0]!;
  return (
    TEXT_PRESENTATION_SYMBOL.test(codePoint) &&
    !EMOJI_PRESENTATION.test(codePoint)
  );
}

/**
 * ADR-38 §2: `input.trim()` must be exactly one grapheme cluster
 * (`Intl.Segmenter`, `granularity: 'grapheme'`), at most
 * `STREAM_ICON_EMOJI_MAX_LENGTH` UTF-16 code units, containing an extended
 * pictographic character, a regional indicator (flags) or the keycap
 * combiner (`1️⃣`). Everything else — empty/blank, plain letters or
 * digits, text, several emoji, an emoji plus text, or control characters —
 * normalises to `null`. ZWJ sequences (families), skin-tone modifiers and
 * tag-sequence flags survive because `Intl.Segmenter` already joins them
 * into one grapheme cluster.
 */
export function normalizeStreamIconEmoji(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > STREAM_ICON_EMOJI_MAX_LENGTH)
    return null;
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const segments = [...segmenter.segment(trimmed)];
  if (segments.length !== 1) return null;
  const grapheme = segments[0]!.segment;
  if (
    grapheme !== trimmed ||
    !isEmojiGrapheme(grapheme) ||
    isTextPresentationSymbol(grapheme)
  )
    return null;
  return grapheme;
}
