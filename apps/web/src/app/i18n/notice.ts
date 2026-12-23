import { linkedSignal, type WritableSignal } from '@angular/core';
import type { Language } from '@dream-stream/contracts';
import { de, en } from './catalog';
import type { I18n } from './i18n';

const CATALOGS: Record<Language, Record<string, string>> = { de, en };
/** Parameters that carry another notice, not user content such as names. */
const NESTED = new Set(['error', 'fallback', 'next', 'reason']);

interface Template {
  readonly key: string;
  readonly pattern: RegExp;
  readonly names: readonly string[];
}
interface Index {
  readonly exact: ReadonlyMap<string, string>;
  readonly templates: readonly Template[];
}
const indexes = new Map<Language, Index>();

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&');

/** Built on the first language switch only. */
function indexOf(language: Language): Index {
  const known = indexes.get(language);
  if (known) return known;
  const exact = new Map<string, string>();
  const templates: (Template & { literal: number })[] = [];
  for (const [key, text] of Object.entries(CATALOGS[language])) {
    const parts = text.split(/\{(\w+)\}/u);
    if (parts.length === 1) {
      if (!exact.has(text)) exact.set(text, key);
      continue;
    }
    const literals = parts.filter((_, index) => index % 2 === 0);
    templates.push({
      key,
      names: parts.filter((_, index) => index % 2 === 1),
      pattern: new RegExp(`^${literals.map(escape).join('(.*)')}$`, 'su'),
      literal: literals.join('').length,
    });
  }
  // The most specific template wins.
  templates.sort((a, b) => b.literal - a.literal);
  const index = { exact, templates };
  indexes.set(language, index);
  return index;
}

/**
 * #355: the same notice in another language. Text that is not from the
 * catalog (for example a server message) stays as it is.
 */
export function translateNotice(
  text: string,
  from: Language,
  to: Language,
): string {
  if (!text || from === to) return text;
  const { exact, templates } = indexOf(from);
  const key = exact.get(text);
  if (key !== undefined) return CATALOGS[to][key] ?? text;
  for (const { key, pattern, names } of templates) {
    const match = pattern.exec(text);
    if (!match) continue;
    const params = new Map(
      names.map((name, index) => {
        const value = match[index + 1] ?? '';
        return [
          name,
          NESTED.has(name) ? translateNotice(value, from, to) : value,
        ];
      }),
    );
    return (CATALOGS[to][key] ?? text).replace(
      /\{(\w+)\}/gu,
      (raw, name: string) => params.get(name) ?? raw,
    );
  }
  return text;
}

/** For stored notices: from whichever language they were written in. */
export function localizeNotice(text: string, to: Language): string {
  const { exact, templates } = indexOf(to);
  if (exact.has(text) || templates.some((t) => t.pattern.test(text)))
    return text;
  return translateNotice(text, to === 'de' ? 'en' : 'de', to);
}

/**
 * #355: a writable signal for a notice already written as text. On a language
 * switch its current text follows; callers keep using `set(i18n.t(...))`, and
 * comparisons with `i18n.t(...)` hold in both languages. Never use it for user
 * content.
 */
export function noticeSignal(i18n: I18n): WritableSignal<string>;
export function noticeSignal<T extends string | null>(
  i18n: I18n,
  initial: T,
): WritableSignal<string | T>;
export function noticeSignal(
  i18n: I18n,
  initial: string | null = '',
): WritableSignal<string | null> {
  return linkedSignal<Language, string | null>({
    source: i18n.language,
    computation: (language, previous) =>
      !previous
        ? initial
        : previous.value === null
          ? null
          : translateNotice(previous.value, previous.source, language),
  });
}
