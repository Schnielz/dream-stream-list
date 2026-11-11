/**
 * Extracts preview metadata from (the head of) an HTML document. Text only:
 * nothing of the page is executed or passed on as markup.
 */

export interface PageMeta {
  readonly title: string | null;
  readonly description: string | null;
  readonly siteName: string | null;
  /** Large preview images, best first. */
  readonly images: readonly string[];
  /** Site icons, best first. */
  readonly icons: readonly string[];
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  bdquo: '„',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  euro: '€',
  copy: '©',
  reg: '®',
  trade: '™',
  middot: '·',
  bull: '•',
};

export function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/giu,
    (whole, name: string) => {
      if (name[0] === '#') {
        const code =
          name[1] === 'x' || name[1] === 'X'
            ? parseInt(name.slice(2), 16)
            : parseInt(name.slice(1), 10);
        return code > 0 &&
          code <= 0x10ffff &&
          !(code >= 0xd800 && code <= 0xdfff)
          ? String.fromCodePoint(code)
          : '';
      }
      return NAMED[name] ?? whole;
    },
  );
}

/** Plain, single-line, bounded text without control or bidi characters. */
export function cleanText(
  value: string | undefined,
  max: number,
): string | null {
  if (!value) return null;
  // Bounded input keeps the tag-strip regex cheap (review #165).
  const text = decodeEntities(value.slice(0, 4_096))
    .replace(/<[^>]*>/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function attributes(tag: string): Map<string, string> {
  const result = new Map<string, string>();
  const pattern =
    /([a-z_:][-a-z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/giu;
  for (const match of tag.matchAll(pattern)) {
    const name = match[1]!.toLowerCase();
    if (!result.has(name))
      result.set(name, match[2] ?? match[3] ?? match[4] ?? '');
  }
  return result;
}

/** Longest tag or title that is looked at; longer ones are skipped. */
const MAX_TAG = 4_096;

interface Tag {
  readonly name: string;
  /** Text between the tag name and the closing ">", at most MAX_TAG long. */
  readonly attrs: string;
  readonly end: number;
}

/** Raw-text elements whose content is never markup. */
const RAW_TEXT = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'textarea',
]);

/**
 * Linear tag scanner (no backtracking regex over the document): a page that
 * never closes a tag must not stall the Pi (review #165). Every step moves
 * forward and looks at most MAX_TAG characters beyond the current "<".
 */
function* tags(html: string): Generator<Tag> {
  const lower = html.toLowerCase();
  let at = 0;
  // First ">" after the current "<"; reused while later "<" lie before it,
  // so a run of unclosed tags is scanned once, not once per "<".
  let close = -1;
  for (;;) {
    const open = html.indexOf('<', at);
    if (open < 0) return;
    if (lower.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) return;
      at = end + 3;
      continue;
    }
    if (close <= open) close = html.indexOf('>', open + 1);
    if (close < 0) return;
    if (close - open > MAX_TAG) {
      at = open + 1;
      continue;
    }
    let end = close;
    // A quoted ">" (content="a > b") does not end the tag.
    for (let quote = quoteOpenAt(html, open, end); quote;) {
      const closing = html.indexOf(quote.char, end);
      const next = closing < 0 ? -1 : html.indexOf('>', closing + 1);
      if (next < 0 || next - open > MAX_TAG) {
        end = -1;
        break;
      }
      quote = quoteOpenAt(html, closing + 1, next, quote.char);
      end = next;
    }
    if (end < 0 || end - open > MAX_TAG) {
      // Oversized or never-closed tag: skip its whole window.
      at = end < 0 ? open + Math.min(MAX_TAG, html.length - open) : open + 1;
      continue;
    }
    const inner = html.slice(open + 1, end);
    const name = /^\/?[a-z][a-z0-9]*/iu.exec(inner)?.[0].toLowerCase() ?? '';
    yield { name, attrs: inner.slice(name.length), end: end + 1 };
    at = end + 1;
    if (RAW_TEXT.has(name)) {
      // Skip script/style content: "<meta" or "</head>" inside a string
      // there is not markup.
      const endTag = lower.indexOf(`</${name}`, at);
      if (endTag < 0) return;
      at = endTag;
    }
  }
}

/** The quote left open after scanning html[from, to), if any. */
function quoteOpenAt(
  html: string,
  from: number,
  to: number,
  inside?: string,
): { char: string } | null {
  let quote = inside ?? null;
  // Inside a continuation we start right after the closing quote.
  if (inside) quote = null;
  for (let index = from; index < to; index++) {
    const char = html[index]!;
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      // Only quotes that open an attribute value count.
      const before = html.slice(Math.max(from, index - 2), index).trimEnd();
      if (before.endsWith('=')) quote = char;
    }
  }
  return quote ? { char: quote } : null;
}

/** Charset declared inside the document, if any. */
export function declaredCharset(head: string): string | null {
  for (const tag of tags(head.slice(0, 4_096))) {
    if (tag.name !== 'meta') continue;
    const attrs = attributes(tag.attrs);
    const charset =
      attrs.get('charset') ??
      /charset\s*=\s*([-a-z0-9_:.]+)/iu.exec(attrs.get('content') ?? '')?.[1];
    if (charset) return charset.toLowerCase();
  }
  return null;
}

export function parseMeta(html: string, pageUrl: string): PageMeta {
  const metas = new Map<string, string>();
  const links: Map<string, string>[] = [];
  let base = pageUrl;
  let title: string | undefined;
  for (const tag of tags(html)) {
    // Metadata lives in the head.
    if (tag.name === '/head' || tag.name === 'body') break;
    if (tag.name === 'meta') {
      const attrs = attributes(tag.attrs);
      const key = (
        attrs.get('property') ??
        attrs.get('name') ??
        attrs.get('itemprop')
      )?.toLowerCase();
      const content = attrs.get('content');
      if (key && content !== undefined && !metas.has(key))
        metas.set(key, content.slice(0, 2_048));
    } else if (tag.name === 'link') links.push(attributes(tag.attrs));
    else if (tag.name === 'base') {
      const href = attributes(tag.attrs).get('href');
      if (href) base = resolve(href, pageUrl) ?? pageUrl;
    } else if (tag.name === 'title' && title === undefined) {
      const lower = html.slice(tag.end, tag.end + MAX_TAG).toLowerCase();
      const close = lower.indexOf('</title');
      title = html.slice(tag.end, tag.end + (close < 0 ? 400 : close));
    }
  }

  const images: string[] = [];
  const add = (list: string[], value: string | undefined) => {
    const url = value ? resolve(decodeEntities(value.trim()), base) : null;
    if (url && !list.includes(url)) list.push(url);
  };
  for (const key of [
    'og:image:secure_url',
    'og:image',
    'og:image:url',
    'twitter:image',
    'twitter:image:src',
    'image',
    'thumbnailurl',
  ])
    add(images, metas.get(key));

  const icons: { url: string; rank: number }[] = [];
  for (const attrs of links) {
    const rel = ` ${(attrs.get('rel') ?? '').toLowerCase()} `;
    const href = attrs.get('href');
    if (!href) continue;
    if (rel.includes(' image_src ')) {
      add(images, href);
      continue;
    }
    if (!/ (apple-touch-icon(-precomposed)?|icon) /u.test(rel)) continue;
    if ((attrs.get('type') ?? '').includes('svg') || /\.svg(\?|$)/iu.test(href))
      continue;
    const size = Math.max(
      0,
      ...(attrs.get('sizes') ?? '')
        .split(/\s+/u)
        .map((value) => parseInt(value, 10) || 0),
    );
    const rank =
      (rel.includes('apple-touch-icon') ? 1_000 : 0) + Math.min(size, 512);
    const url = resolve(decodeEntities(href.trim()), base);
    if (url) icons.push({ url, rank });
  }
  icons.sort((a, b) => b.rank - a.rank);
  const iconList = [...new Set(icons.map((icon) => icon.url))];
  const fallback = resolve('/favicon.ico', pageUrl);
  if (fallback && !iconList.includes(fallback)) iconList.push(fallback);

  return {
    title: cleanText(
      metas.get('og:title') ?? metas.get('twitter:title') ?? title,
      200,
    ),
    description: cleanText(
      metas.get('og:description') ??
        metas.get('twitter:description') ??
        metas.get('description'),
      300,
    ),
    siteName: cleanText(
      metas.get('og:site_name') ?? metas.get('application-name'),
      80,
    ),
    images: images.slice(0, 4),
    icons: iconList.slice(0, 4),
  };
}

function resolve(value: string, base: string): string | null {
  try {
    const url = new URL(value, base);
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
