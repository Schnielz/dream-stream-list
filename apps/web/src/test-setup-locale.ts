import { vi } from 'vitest';
import { safeStorage } from './app/safe-storage';

/**
 * #352 (ADR-39 §5): jsdom reports `en-US` by default; pin German so the
 * whole web spec suite keeps its existing German assertions without
 * editing every spec. Specs that test English switch `I18n` or override
 * `navigator.language(s)` locally. Runs once per test file, before the
 * Angular TestBed is initialized (`angular.json` `test.setupFiles`).
 */
const GERMAN = { language: 'de-DE', languages: ['de-DE'] } as const;
Object.defineProperty(window.navigator, 'language', {
  value: GERMAN.language,
  configurable: true,
});
Object.defineProperty(window.navigator, 'languages', {
  value: GERMAN.languages,
  configurable: true,
});
safeStorage.removeItem('dream-stream-language');

/**
 * Many specs replace the whole navigator (`vi.stubGlobal('navigator',
 * { onLine: true })`); such a stub has no languages and would resolve to
 * the English fallback. Give stubs without their own languages the German
 * defaults, so only a spec that sets them on purpose gets another language.
 */
const stubGlobal = vi.stubGlobal.bind(vi);
vi.stubGlobal = (name: string | symbol | number, value: unknown) => {
  if (
    name === 'navigator' &&
    value !== null &&
    typeof value === 'object' &&
    !('languages' in value)
  ) {
    // Added on the stub itself, so its getters (e.g. `onLine`) stay live.
    for (const [key, german] of Object.entries(GERMAN))
      if (!(key in value))
        Object.defineProperty(value, key, {
          value: german,
          configurable: true,
        });
  }
  return stubGlobal(name, value);
};
