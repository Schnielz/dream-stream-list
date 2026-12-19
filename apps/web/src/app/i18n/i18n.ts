import {
  DOCUMENT,
  Injectable,
  effect,
  inject,
  signal,
  type Signal,
} from '@angular/core';
import { isLanguage, type Language } from '@dream-stream/contracts';
import { safeStorage } from '../safe-storage';
import { de, en, type MessageKey } from './catalog';
import { resolveLanguage } from './resolve-language';

/** Device cache key: the last effective language on this device. */
export const DEVICE_LANGUAGE_KEY = 'dream-stream-language';

const CATALOGS: Record<Language, Record<string, string>> = { de, en };

function interpolate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/gu, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/**
 * #352 (ADR-39 §4): runtime language service. `language` is a signal so
 * OnPush templates reading `i18n.t(...)` re-render on a switch; an effect
 * keeps `document.documentElement.lang` and the device cache in sync.
 * Account sync (`language-preference.ts`) calls `setLanguage` — this
 * service itself never talks to the network.
 */
@Injectable({ providedIn: 'root' })
export class I18n {
  private readonly document = inject(DOCUMENT);
  /**
   * Starts with the pre-login resolution (device cache, then browser, then
   * English) so every consumer – also one created before `App` – sees the
   * right language from the first render; the account value follows.
   */
  private readonly languageSignal = signal<Language>(
    resolveLanguage({
      account: null,
      device: readDeviceLanguage(),
      browser: globalThis.navigator?.languages ?? [],
    }),
  );
  readonly language: Signal<Language> = this.languageSignal.asReadonly();

  constructor() {
    effect(() => {
      const language = this.languageSignal();
      this.document.documentElement.lang = language;
      safeStorage.setItem(DEVICE_LANGUAGE_KEY, language);
    });
  }

  setLanguage(language: Language): void {
    this.languageSignal.set(language);
  }

  t(key: MessageKey, params?: Record<string, string | number>): string {
    const catalog = CATALOGS[this.languageSignal()];
    return interpolate(catalog[key] ?? key, params);
  }

  locale(): 'de-DE' | 'en-GB' {
    return this.languageSignal() === 'de' ? 'de-DE' : 'en-GB';
  }
}

/** The device's cached language, if any was saved (ADR-39 §1). */
export function readDeviceLanguage(): Language | null {
  const value = safeStorage.getItem(DEVICE_LANGUAGE_KEY);
  return value !== null && isLanguage(value) ? value : null;
}
