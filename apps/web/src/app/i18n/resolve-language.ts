import {
  DEFAULT_LANGUAGE,
  pickLanguage,
  type Language,
} from '@dream-stream/contracts';

/**
 * #352 (ADR-39 §1): effective language, in order — account ?? device ??
 * first supported browser language ?? the fallback. Pure; the caller
 * supplies each source (account preference, device cache,
 * `navigator.languages`).
 */
export interface ResolveLanguageInput {
  readonly account: Language | null;
  readonly device: Language | null;
  readonly browser: readonly string[];
}

export function resolveLanguage(input: ResolveLanguageInput): Language {
  return (
    input.account ??
    input.device ??
    pickLanguage(input.browser) ??
    DEFAULT_LANGUAGE
  );
}
