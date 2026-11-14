/**
 * Web Share Target, phase 1 (#216): pure interpretation of the `title`,
 * `text` and `url` parameters the Android share sheet puts on `/share`.
 *
 * Everything here is linear in the input (no regular expression that can
 * backtrack) because the parameters come from other apps and web pages.
 */
import { CONTRACT_LIMITS } from '@dream-stream/contracts';
import { toLink, trimTrailing } from './links';

/** Longest entry text the server accepts; the share text is cut to it. */
export const SHARE_TEXT_LIMIT = CONTRACT_LIMITS.itemText.maxLength;
/** Only this much of each parameter is looked at (a URL bar holds MBs). */
const SCAN_LIMIT = 10_000;

export interface SharedParams {
  title?: string;
  text?: string;
  url?: string;
}

export interface SharedUrl {
  /** The http(s) URL exactly as written, or null. */
  url: string | null;
  /** The field that held it, minus the URL; empty when there is no URL. */
  rest: string;
}

export interface SharedContent {
  url: string | null;
  /** Suggested entry text, at most `SHARE_TEXT_LIMIT` characters. */
  text: string;
  /** Input was cut (too long for an entry); the view says so. */
  truncated: boolean;
}

const KEYS = ['title', 'text', 'url'] as const;

/** Reads the three share parameters from a location search string. */
export function shareParamsFromSearch(search: string): SharedParams {
  const query = new URLSearchParams(search);
  const params: SharedParams = {};
  for (const key of KEYS) {
    const value = query.get(key);
    if (value !== null) params[key] = value;
  }
  return params;
}

/** Control and format characters (newlines kept): never part of an entry. */
const UNWANTED = /[\p{Cc}\p{Cf}]/gu;

function clean(value: string | undefined): { text: string; cut: boolean } {
  const cut = (value?.length ?? 0) > SCAN_LIMIT;
  const text = (value ?? '')
    .slice(0, SCAN_LIMIT)
    .replace(/\r\n?/gu, '\n')
    .replace(UNWANTED, (character) => (character === '\n' ? character : ''));
  return { text, cut };
}

/** Separators left behind when the URL is taken out of "Titel: URL". */
const LOOSE_END = new Set([' ', '\n', '\t', ':', '-', '–', '—', '|', ',']);

function trimLoose(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && LOOSE_END.has(text.charAt(start))) start++;
  while (end > start && LOOSE_END.has(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

interface Found {
  url: string;
  start: number;
  end: number;
}

function findUrl(text: string): Found | null {
  // `\S+` has no alternation or nesting: one linear pass over the text.
  for (const token of text.matchAll(/\S+/gu)) {
    const lower = token[0].toLowerCase();
    const plain = lower.indexOf('http://');
    const secure = lower.indexOf('https://');
    const offset =
      plain < 0 ? secure : secure < 0 ? plain : Math.min(plain, secure);
    if (offset < 0) continue;
    const candidate = trimTrailing(token[0].slice(offset));
    // toLink: valid host, http(s) only, no credentials.
    if (!toLink(candidate)) continue;
    const start = token.index + offset;
    return { url: candidate, start, end: start + candidate.length };
  }
  return null;
}

function without(text: string, found: Found | null): string {
  const joined = found
    ? `${text.slice(0, found.start)}${text.slice(found.end)}`
    : text;
  // Empty brackets and doubled blanks left behind by the removed URL.
  const tidy = joined
    .replaceAll('()', '')
    .replaceAll('<>', '')
    .replaceAll('[]', '');
  return trimLoose(
    tidy
      .split('\n')
      .map((line) => line.split(' ').filter(Boolean).join(' '))
      .join('\n'),
  );
}

/** Prefers the `url` field, then `text`, then `title` (first URL wins). */
export function extractSharedUrl(params: SharedParams): SharedUrl {
  for (const key of ['url', 'text', 'title'] as const) {
    const { text } = clean(params[key]);
    const found = findUrl(text);
    if (found) return { url: found.url, rest: without(text, found) };
  }
  return { url: null, rest: '' };
}

/** Cuts to `limit` UTF-16 units without splitting a surrogate pair. */
function cut(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const end = /[\uD800-\uDBFF]/u.test(text.charAt(limit - 1))
    ? limit - 1
    : limit;
  return text.slice(0, end);
}

/**
 * The entry text to suggest, or null when nothing usable was shared.
 * With a URL: page title (else the text without the URL) and the URL on its
 * own line, so the link survives; without: title and text.
 */
export function interpretShare(params: SharedParams): SharedContent | null {
  const title = clean(params.title);
  const text = clean(params.text);
  const field = clean(params.url);
  const truncatedInput = title.cut || text.cut || field.cut;
  const { url } = extractSharedUrl(params);
  let suggestion: string;
  if (url) {
    const remainders = [title.text, text.text, field.text].map((value) =>
      without(value, findUrl(value)),
    );
    const rest = remainders.find((value) => value.length > 0) ?? '';
    const room = SHARE_TEXT_LIMIT - url.length - 1;
    const kept = rest && room > 0 ? cut(rest, room) : '';
    const overflow = !!rest && kept.length < rest.length;
    suggestion = kept ? `${kept}\n${url}` : url;
    return finish(url, suggestion, truncatedInput || overflow);
  }
  const parts = [trimLoose(title.text), trimLoose(text.text)].filter(Boolean);
  if (parts.length === 2 && parts[1]?.includes(parts[0] ?? '')) parts.shift();
  if (!parts.length) return null;
  return finish(null, parts.join('\n'), truncatedInput);
}

function finish(
  url: string | null,
  suggestion: string,
  truncated: boolean,
): SharedContent {
  const text = cut(suggestion, SHARE_TEXT_LIMIT);
  return { url, text, truncated: truncated || text.length < suggestion.length };
}
