import { safeStorage } from './app/safe-storage';

/**
 * #352 (ADR-39 §5): jsdom reports `en-US` by default; pin German so the
 * whole web spec suite keeps its existing German assertions without
 * editing every spec. Specs that test English override `navigator.language`
 * / `navigator.languages` locally. Runs once per test file, before the
 * Angular TestBed is initialized (`angular.json` `test.setupFiles`).
 */
Object.defineProperty(window.navigator, 'language', {
  value: 'de-DE',
  configurable: true,
});
Object.defineProperty(window.navigator, 'languages', {
  value: ['de-DE'],
  configurable: true,
});
safeStorage.removeItem('dream-stream-language');
