/**
 * Supported UI/notification languages (#352, ADR-39 §1). Pure constants and
 * the primary-subtag matching rule live here (no DOM, no I/O); server, web
 * app and contract display functions import exactly these.
 */

export const SUPPORTED_LANGUAGES = ['de', 'en'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

export function isLanguage(value: unknown): value is Language {
  return (
    typeof value === 'string' &&
    (SUPPORTED_LANGUAGES as readonly string[]).includes(value)
  );
}

/**
 * ADR-39 §1: the first supported language among `candidates` (e.g.
 * `navigator.languages`), matched by primary subtag only, case-insensitive
 * (`de-AT` → `de`, `EN_us` → `en`). `null` when none of the candidates'
 * primary subtags is supported (e.g. `fr`).
 */
export function pickLanguage(candidates: readonly string[]): Language | null {
  for (const candidate of candidates) {
    const primary = candidate.split(/[-_]/u)[0]?.toLowerCase();
    if (primary && isLanguage(primary)) return primary;
  }
  return null;
}
