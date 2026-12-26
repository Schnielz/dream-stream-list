/**
 * #386 (ADR-41): pasted HTML becomes the markdown notation. The HTML is only
 * read through an inert `DOMParser` document, never inserted or loaded.
 * Anything unsupported stays plain text.
 */
import { markdownRuns, stripMarkdown } from '@dream-stream/contracts';
import { replaceRange } from './text-insert';

type Kind = 'link' | 'bold' | 'italic' | 'strike' | 'code';

interface Style {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly strike: boolean;
  readonly code: boolean;
  readonly link: string | null;
  /** Inside headings, tables and quotes: no formats at all. */
  readonly plain: boolean;
  readonly pre: boolean;
}

interface Segment {
  readonly text: string;
  readonly style: Style;
}

interface Line {
  readonly prefix: string;
  readonly segments: Segment[];
}

interface Span {
  readonly kind: Kind;
  readonly start: number;
  readonly end: number;
  readonly url: string;
}

const PLAIN: Style = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  link: null,
  plain: false,
  pre: false,
};
const SKIPPED =
  /^(script|style|head|title|meta|link|template|noscript|iframe|svg|img)$/;
const BLOCKS =
  /^(address|article|aside|blockquote|body|caption|dd|div|dl|dt|fieldset|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|tfoot|thead|tr|ul)$/;
const UNSUPPORTED = /^(h[1-6]|table|blockquote|pre)$/;
/** Longer lines and pastes keep their text, without further formats. */
const LIMIT = 5_000;

function styleOf(element: HTMLElement, parent: Style): Style {
  const tag = element.localName;
  const css = element.getAttribute('style') ?? '';
  let { bold, italic, strike, code, link, plain, pre } = parent;
  if (tag === 'b' || tag === 'strong') bold = true;
  if (tag === 'i' || tag === 'em') italic = true;
  if (tag === 's' || tag === 'del' || tag === 'strike') strike = true;
  if (tag === 'code') code = true;
  if (tag === 'a') {
    const href = (element.getAttribute('href') ?? '').trim();
    link = /^https?:\/\//i.test(href) ? href.replace(/\s/g, '%20') : null;
  }
  // Inline styles win: Google Docs wraps all in `<b style="…normal">`.
  const weight = element.style.fontWeight;
  if (weight) bold = /^bold/.test(weight) || Number(weight) >= 600;
  const slant = element.style.fontStyle;
  if (slant) italic = slant !== 'normal';
  if (/text-decoration[^;]*line-through/i.test(css)) strike = true;
  const space =
    element.style.whiteSpace || /white-space:\s*([\w-]+)/.exec(css)?.[1];
  if (space) pre = /^(pre|pre-wrap|pre-line|break-spaces)$/.test(space);
  if (tag === 'pre') pre = true;
  plain ||= UNSUPPORTED.test(tag);
  return { bold, italic, strike, code, link, plain, pre };
}

/** The text of the document, one entry per output line. */
function lines(root: Node): Line[] {
  const result: Line[] = [];
  let segments: Segment[] = [];
  let prefix = '';
  const flush = (empty = false) => {
    if (!segments.length && !empty) return;
    result.push({ prefix, segments });
    segments = [];
    prefix = '';
  };
  const add = (text: string, style: Style) => {
    if (!style.pre) {
      // Source whitespace collapses; non-breaking spaces stay.
      text = text.replace(/[ \t\r\n\f]+/g, ' ');
      const last = segments.at(-1)?.text;
      if (last === undefined || last.endsWith(' '))
        text = text.replace(/^ /, '');
    }
    text.split(/\r?\n/).forEach((part, index) => {
      if (index) flush(true);
      if (part) segments.push({ text: part, style });
    });
  };
  const walk = (node: Node, style: Style) => {
    if (node.nodeType === Node.TEXT_NODE) {
      add(node.textContent ?? '', style);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.localName;
    const css = node.getAttribute('style') ?? '';
    if (SKIPPED.test(tag) || /display:\s*none/i.test(css)) return;
    // Word writes the list bullet or number as text of its own.
    if (/mso-list:\s*ignore/i.test(css)) {
      const number = /^\s*(\d{1,9})[.)]/.exec(node.textContent ?? '')?.[1];
      prefix = number ? `${number}. ` : '- ';
      return;
    }
    if (tag === 'br') {
      flush(true);
      return;
    }
    const block = BLOCKS.test(tag);
    if (block) flush();
    if ((tag === 'td' || tag === 'th') && segments.length) add(' ', PLAIN);
    if (tag === 'li') prefix = itemPrefix(node);
    const inner = styleOf(node, style);
    for (const child of node.childNodes) walk(child, inner);
    if (block) flush();
    // An item without text leaves no bare marker behind.
    if (tag === 'li') prefix = '';
  };
  walk(root, PLAIN);
  flush();
  return result;
}

function itemPrefix(item: HTMLElement): string {
  const list = item.parentElement;
  if (list?.localName !== 'ol') return '- ';
  const start = Number(list.getAttribute('start') ?? 1);
  const index = [...list.children]
    .filter((child) => child.localName === 'li')
    .indexOf(item);
  return `${start + index}. `;
}

/** Character ranges per format, outer kinds first, never crossing. */
function spansOf(segments: readonly Segment[], text: string): Span[] {
  const kinds: Kind[] = ['link', 'bold', 'italic', 'strike', 'code'];
  const accepted: Span[] = [];
  for (const kind of kinds) {
    const ranges: Span[] = [];
    let at = 0;
    for (const { text: part, style } of segments) {
      const end = at + part.length;
      const url = kind === 'link' ? (style.link ?? '') : '';
      if (!style.plain && (kind === 'link' ? url : style[kind])) {
        const last = ranges.at(-1);
        if (last && last.end === at && last.url === url)
          ranges[ranges.length - 1] = { ...last, end };
        else ranges.push({ kind, start: at, end, url });
      }
      at = end;
    }
    const outer = [...accepted];
    for (const range of ranges) {
      // Cut where an outer format begins or ends inside.
      const cuts = outer
        .flatMap((other) => {
          const crosses =
            (other.start < range.start && other.end < range.end) ||
            (other.start > range.start && other.end > range.end);
          return crosses ? [other.start, other.end] : [];
        })
        .filter((cut) => cut > range.start && cut < range.end)
        .sort((a, b) => a - b);
      let from = range.start;
      for (const to of [...cuts, range.end]) {
        const part = text.slice(from, to);
        const start = from + part.length - part.trimStart().length;
        const end = to - (part.length - part.trimEnd().length);
        if (end > start) accepted.push({ ...range, start, end });
        from = to;
      }
    }
  }
  return accepted;
}

const MARKS = { bold: '*', italic: '_', strike: '~', code: '`' } as const;

/** `spans` are in nesting order: an earlier one encloses a later one. */
function render(text: string, spans: readonly Span[]): string {
  let result = '';
  for (let at = 0; at <= text.length; at++) {
    const closing = spans.filter((span) => span.end === at).reverse();
    closing.sort((a, b) => b.start - a.start);
    for (const span of closing)
      result += span.kind === 'link' ? `](${span.url})` : MARKS[span.kind];
    const opening = spans.filter((span) => span.start === at);
    opening.sort((a, b) => b.end - a.end);
    for (const span of opening)
      result += span.kind === 'link' ? '[' : MARKS[span.kind];
    result += text[at] ?? '';
  }
  return result;
}

const markers = (text: string): number =>
  markdownRuns(text).filter((run) => run.kind === 'marker').length;

/** A link whose label is its own address stays a bare URL. */
const selfNamed = (label: string, url: string): boolean => {
  const bare = (value: string) =>
    value.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  return bare(label) === bare(url);
};

/** Only formats the parser reads back as written are kept. */
function format(segments: readonly Segment[]): {
  text: string;
  formatted: boolean;
} {
  const raw = segments.map((segment) => segment.text).join('');
  const text = raw.replace(/\u00a0/g, ' ').trimEnd();
  const plain = segments.every((segment) => segment.style.pre)
    ? text
    : text.trimStart();
  const shift = text.length - plain.length;
  if (plain.length > LIMIT) return { text: plain, formatted: false };
  const visible = stripMarkdown(plain);
  const base = markers(plain);
  const kept: Span[] = [];
  let result = plain;
  for (const span of spansOf(segments, raw.replace(/\u00a0/g, ' '))) {
    const moved = {
      ...span,
      start: Math.max(0, span.start - shift),
      end: Math.min(plain.length, span.end - shift),
    };
    if (moved.end <= moved.start) continue;
    if (
      moved.kind === 'link' &&
      selfNamed(plain.slice(moved.start, moved.end), moved.url)
    )
      continue;
    const candidate = render(plain, [...kept, moved]);
    if (
      stripMarkdown(candidate) !== visible ||
      markers(candidate) !== base + 2 * (kept.length + 1)
    )
      continue;
    kept.push(moved);
    result = candidate;
  }
  return { text: result, formatted: kept.length > 0 };
}

/**
 * Null when the HTML holds nothing to convert (the plain paste then stays).
 * `singleLine` for headings: no list prefixes, joined with spaces.
 */
export function htmlToMarkdown(
  html: string,
  { singleLine = false } = {},
): string | null {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  let converted = false;
  let length = 0;
  const output = lines(body).map(({ prefix, segments }) => {
    const line = format(
      length > LIMIT
        ? segments.map((segment) => ({ ...segment, style: PLAIN }))
        : segments,
    );
    const marker = line.text && !singleLine ? prefix : '';
    converted ||= line.formatted || !!marker;
    length += line.text.length;
    return marker + line.text;
  });
  if (!converted) return null;
  if (singleLine) return output.filter(Boolean).join(' ');
  return output
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}

/** Takes over a paste only when there is something to convert. */
export function pasteMarkdown(
  event: ClipboardEvent,
  singleLine: boolean,
): void {
  const field = event.target;
  if (!(field instanceof HTMLTextAreaElement) || event.defaultPrevented) return;
  if (field.disabled || field.readOnly) return;
  const html = event.clipboardData?.getData('text/html');
  const markdown = html ? htmlToMarkdown(html, { singleLine }) : null;
  if (markdown === null) return;
  event.preventDefault();
  // The HTML loses the spaces around a copied fragment; the plain text has
  // them.
  const plain = event.clipboardData?.getData('text/plain') ?? '';
  const before = /^[ \t]*/.exec(plain)![0];
  const after = plain.trim() ? /[ \t]*$/.exec(plain)![0] : '';
  replaceRange(
    field,
    field.selectionStart,
    field.selectionEnd,
    before + markdown + after,
  );
}
