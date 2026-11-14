/**
 * Compact link display (#126, LATER-10 part 1). Display only: the stored
 * entry text is never changed, and only http(s) targets become links.
 */

export interface EntryLink {
  /** Absolute http(s) target, exactly as written (plus https:// for www.). */
  href: string;
  /** Host without "www.", for the link chip. */
  host: string;
  /** Short readable form shown in place of the URL in the entry text. */
  compact: string;
}

export interface TextSegment {
  text: string;
  link: EntryLink | null;
}

/** Longest compact form; longer paths are cut with an ellipsis. */
const MAX_COMPACT = 32;
/** Characters that end a sentence rather than a URL. */
const TRAILING_CHAR = /[.,;:!?'"»“”’)\]}>]/u;

// `www.` only as a word start: never the domain part of an e-mail address.
const URL_PATTERN = /\b(?:https?:\/\/|(?<![@.\w])www\.)[^\s<>"]+/giu;
/** Control and format characters (newlines, bidi overrides) never shown. */
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;

export function trimTrailing(raw: string): string {
  let url = raw;
  for (
    let last = url.at(-1);
    last && TRAILING_CHAR.test(last);
    last = url.at(-1)
  ) {
    const open = last === ')' ? '(' : last === ']' ? '[' : null;
    // Keep a closing bracket that belongs to the URL, e.g. Wikipedia "(Film)".
    if (open && count(url, open) >= count(url, last)) break;
    url = url.slice(0, -1);
  }
  return url;
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

/** Parses one candidate; null for anything that is not a usable http(s) link. */
export function toLink(raw: string): EntryLink | null {
  const absolute = /^www\./iu.test(raw) ? `https://${raw}` : raw;
  let url: URL;
  try {
    url = new URL(absolute);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname || url.username || url.password) return null;
  const host = url.hostname.replace(/^www\./iu, '');
  let path = decodeSafe(url.pathname.replace(/\/+$/u, ''));
  const more = url.search || url.hash;
  let compact = host + path;
  if (compact.length > MAX_COMPACT) {
    // Keep the host whole and the end of the path, which is usually the
    // most telling part (article slug, product id).
    const tail = path.split('/').filter(Boolean).pop() ?? '';
    const room = MAX_COMPACT - host.length - 3;
    path =
      room > 4
        ? `/…/${tail.length > room ? `${tail.slice(0, room - 1)}…` : tail}`
        : '/…';
    compact = host + path;
  } else if (more) compact += path ? '…' : '/…';
  return { href: absolute, host, compact };
}

function decodeSafe(path: string): string {
  try {
    const decoded = decodeURIComponent(path);
    // Encoded bidi overrides or line breaks must not disguise the path.
    return INVISIBLE.test(decoded) ? path : decoded;
  } catch {
    return path;
  } finally {
    INVISIBLE.lastIndex = 0;
  }
}

/** Splits text into plain and link segments, in order. */
export function linkSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let at = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = trimTrailing(match[0]);
    const link = toLink(raw);
    if (!link) continue;
    if (match.index > at)
      segments.push({ text: text.slice(at, match.index), link: null });
    segments.push({ text: link.compact, link });
    at = match.index + raw.length;
  }
  if (at < text.length || !segments.length)
    segments.push({ text: text.slice(at), link: null });
  return segments;
}

/** All distinct links of an entry text, in order of appearance. */
export function entryLinks(text: string): EntryLink[] {
  const seen = new Set<string>();
  return linkSegments(text)
    .flatMap((segment) => (segment.link ? [segment.link] : []))
    .filter((link) => !seen.has(link.href) && seen.add(link.href));
}
