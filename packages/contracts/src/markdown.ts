/**
 * #386 (ADR-41): markdown as display formatting. Pure functions: the stored
 * text stays raw; every node carries source ranges, so a caller can hide the
 * markers (display) or paint them (live overlay) char for char.
 *
 * Supported: `*x*`/`**x**` bold, `_x_` italic, `~x~`/`~~x~~` strike,
 * `` `x` `` code, `[t](http(s)://…)` links, `- `/`* ` and `1. ` list lines.
 * Nothing matches across lines. No backtracking over the whole text.
 */

export interface SourceRange {
  readonly start: number;
  readonly end: number;
}

export type MarkdownInline =
  | (SourceRange & { readonly type: 'text' })
  | (SourceRange & {
      readonly type: 'bold' | 'italic' | 'strike';
      readonly open: SourceRange;
      readonly close: SourceRange;
      readonly children: readonly MarkdownInline[];
    })
  | (SourceRange & {
      readonly type: 'code';
      readonly open: SourceRange;
      readonly close: SourceRange;
      readonly children: readonly MarkdownInline[];
    })
  | (SourceRange & {
      readonly type: 'link';
      readonly open: SourceRange;
      /** `](url)` */
      readonly close: SourceRange;
      readonly url: string;
      readonly children: readonly MarkdownInline[];
    });

/** One source line; the line breaks lie between the blocks. */
export interface MarkdownBlock extends SourceRange {
  readonly type: 'paragraph' | 'bullet' | 'ordered';
  /** List prefix including its space, else null. */
  readonly marker: SourceRange | null;
  /** The written number of an ordered item. */
  readonly number: number | null;
  readonly inline: readonly MarkdownInline[];
}

export interface MarkdownDocument {
  readonly blocks: readonly MarkdownBlock[];
}

/**
 * Flat, gapless view of the source. `text` and `number` (ordered list
 * prefix) are visible; `marker` and `bullet` are hidden in the display.
 */
export interface MarkdownRun extends SourceRange {
  readonly kind: 'text' | 'marker' | 'bullet' | 'number';
  readonly bold: boolean;
  readonly italic: boolean;
  readonly strike: boolean;
  readonly code: boolean;
  readonly href: string | null;
}

// --- URLs -------------------------------------------------------------------

/** Characters that end a sentence rather than a URL. */
const TRAILING_CHAR = /[.,;:!?'"»“”’)\]}>]/u;

const count = (text: string, char: string): number =>
  text.split(char).length - 1;

/** Cuts sentence punctuation from the end of a bare URL (#126). */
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

/** Bare URLs are atomic: no marker inside them counts. */
const BARE_URL = /(?:https?:\/\/|(?<![@.\p{L}\p{N}])www\.)[^\s<>"]+/giu;
/** http(s) with a host and without credentials. */
const LINK_TARGET = /^https?:\/\/[^\s/?#@\\]+(?:[/?#]|$)/iu;

// --- Inline -----------------------------------------------------------------

const WORD = /[\p{L}\p{N}\p{M}]/u;
const SPACE = /\s/u;
const MARKER_CHARS = '*_~`';

function before(line: string, index: number): string {
  if (index <= 0) return '';
  const last = line.charCodeAt(index - 1);
  return last >= 0xdc00 && last <= 0xdfff
    ? line.slice(Math.max(0, index - 2), index)
    : line[index - 1]!;
}
function after(line: string, index: number): string {
  const point = line.codePointAt(index);
  return point === undefined ? '' : String.fromCodePoint(point);
}

interface Delimiter {
  readonly at: number;
  readonly length: number;
  readonly char: string;
  readonly opens: boolean;
  readonly closes: boolean;
}

/** All usable delimiter runs: `*`/`~` single or double, `_`/`` ` `` single. */
function delimiters(line: string): Delimiter[] {
  const found: Delimiter[] = [];
  for (let at = 0; at < line.length;) {
    const char = line[at]!;
    let end = at + 1;
    if (MARKER_CHARS.includes(char)) {
      while (line[end] === char) end += 1;
      const length = end - at;
      if (length === 1 || (length === 2 && (char === '*' || char === '~'))) {
        const previous = before(line, at);
        const next = after(line, end);
        found.push({
          at,
          length,
          char,
          opens: !WORD.test(previous) && next !== '' && !SPACE.test(next),
          closes: previous !== '' && !SPACE.test(previous) && !WORD.test(next),
        });
      }
    }
    at = end;
  }
  return found;
}

/** Start → end of every bare URL in the line. */
function urlRanges(
  line: string,
  runs: readonly Delimiter[],
): Map<number, number> {
  const firstOpener = new Map<string, number>();
  for (const run of runs)
    if (run.opens && !firstOpener.has(run.char))
      firstOpener.set(run.char, run.at);
  const ranges = new Map<number, number>();
  for (const match of line.matchAll(BARE_URL)) {
    let url = trimTrailing(match[0]);
    // `*https://x*`: the closing marker of an open format is not the URL's.
    for (;;) {
      const opener = firstOpener.get(url.at(-1) ?? '');
      if (opener === undefined || opener >= match.index) break;
      url = trimTrailing(url.slice(0, -1));
    }
    ranges.set(match.index, match.index + url.length);
  }
  return ranges;
}

interface Atom {
  readonly end: number;
  readonly node: () => MarkdownInline;
}

const LINK_LABEL = /\[([^[\]]*)\]\(/y;

function parseLine(line: string, offset: number): MarkdownInline[] {
  const runs = delimiters(line);
  const urls = urlRanges(line, runs);
  const range = (start: number, end: number): SourceRange => ({
    start: offset + start,
    end: offset + end,
  });

  function parse(from: number, to: number): MarkdownInline[] {
    const inside = runs.filter(
      (run) => run.at >= from && run.at + run.length <= to,
    );
    const backticks = inside.filter((run) => run.char === '`');
    const atoms = new Map<number, Atom>();
    /** Ranges whose characters are no delimiters. */
    const opaque: SourceRange[] = [];
    let tick = 0;
    for (let at = from; at < to;) {
      const url = urls.get(at);
      if (url !== undefined) {
        opaque.push({ start: at, end: url });
        at = Math.max(url, at + 1);
        continue;
      }
      let atom: Atom | null = null;
      if (line[at] === '`') atom = codeAt(at);
      else if (line[at] === '[' && line[at - 1] !== '!') atom = linkAt(at, to);
      if (atom) {
        atoms.set(at, atom);
        opaque.push({ start: at, end: atom.end });
        at = atom.end;
      } else at += 1;
    }

    function codeAt(at: number): Atom | null {
      while (tick < backticks.length && backticks[tick]!.at < at) tick += 1;
      const open = backticks[tick];
      if (!open || open.at !== at || !open.opens) return null;
      let next = tick + 1;
      while (next < backticks.length && !backticks[next]!.closes) next += 1;
      const close = backticks[next];
      if (!close) return null;
      return {
        end: close.at + 1,
        node: () => ({
          type: 'code',
          ...range(at, close.at + 1),
          open: range(at, at + 1),
          close: range(close.at, close.at + 1),
          children: [{ type: 'text', ...range(at + 1, close.at) }],
        }),
      };
    }

    // Delimiters outside code, links and bare URLs, by kind.
    const free: Delimiter[] = [];
    let cover = 0;
    for (const run of inside) {
      if (run.char === '`') continue;
      while (cover < opaque.length && opaque[cover]!.end <= run.at) cover += 1;
      const block = opaque[cover];
      if (!block || run.at < block.start) free.push(run);
    }
    const openers = new Map(free.map((run) => [run.at, run]));
    const closers = new Map<string, number[]>();
    for (const run of free) {
      if (!run.closes) continue;
      const key = run.char + run.length;
      const list = closers.get(key);
      if (list) list.push(run.at);
      else closers.set(key, [run.at]);
    }

    /** First closer of this kind after `min` (binary search). */
    function closerAfter(key: string, min: number): number | undefined {
      const list = closers.get(key) ?? [];
      let low = 0;
      let high = list.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (list[middle]! > min) high = middle;
        else low = middle + 1;
      }
      return list[low];
    }

    function build(start: number, end: number): MarkdownInline[] {
      const nodes: MarkdownInline[] = [];
      let text = start;
      const push = (at: number, node: MarkdownInline, next: number) => {
        if (at > text) nodes.push({ type: 'text', ...range(text, at) });
        nodes.push(node);
        text = next;
      };
      for (let at = start; at < end;) {
        const atom = atoms.get(at);
        if (atom && atom.end <= end) {
          push(at, atom.node(), atom.end);
          at = atom.end;
          continue;
        }
        const open = openers.get(at);
        if (open?.opens) {
          const content = at + open.length;
          const close = closerAfter(open.char + open.length, content);
          if (close !== undefined && close + open.length <= end) {
            const next = close + open.length;
            push(
              at,
              {
                type:
                  open.char === '*'
                    ? 'bold'
                    : open.char === '_'
                      ? 'italic'
                      : 'strike',
                ...range(at, next),
                open: range(at, content),
                close: range(close, next),
                children: build(content, close),
              },
              next,
            );
            at = next;
            continue;
          }
        }
        at += 1;
      }
      if (end > text) nodes.push({ type: 'text', ...range(text, end) });
      return nodes;
    }

    return build(from, to);

    function linkAt(at: number, limit: number): Atom | null {
      LINK_LABEL.lastIndex = at;
      const label = LINK_LABEL.exec(line)?.[1];
      if (label === undefined || !label.trim()) return null;
      const urlStart = at + label.length + 3;
      let end = urlStart;
      for (let depth = 0; end < limit; end += 1) {
        const char = line[end]!;
        if (SPACE.test(char)) return null;
        if (char === '(') depth += 1;
        else if (char === ')') {
          if (depth === 0) break;
          depth -= 1;
        }
      }
      if (line[end] !== ')' || end >= limit) return null;
      const url = line.slice(urlStart, end);
      if (!LINK_TARGET.test(url)) return null;
      return {
        end: end + 1,
        node: () => ({
          type: 'link',
          ...range(at, end + 1),
          open: range(at, at + 1),
          close: range(urlStart - 2, end + 1),
          url,
          children: parse(at + 1, urlStart - 2),
        }),
      };
    }
  }

  return parse(0, line.length);
}

// --- Blocks -----------------------------------------------------------------

const LIST_PREFIX = /^(?:[-*] +|(\d{1,9})\. +)(?=\S)/u;

export function parseMarkdown(text: string): MarkdownDocument {
  const blocks: MarkdownBlock[] = [];
  let start = 0;
  for (const part of text.split(/(\r?\n)/u)) {
    if (part === '\n' || part === '\r\n') {
      start += part.length;
      continue;
    }
    const prefix = LIST_PREFIX.exec(part);
    const skip = prefix?.[0].length ?? 0;
    blocks.push({
      type: !prefix ? 'paragraph' : prefix[1] ? 'ordered' : 'bullet',
      start,
      end: start + part.length,
      marker: prefix ? { start, end: start + skip } : null,
      number: prefix?.[1] ? Number(prefix[1]) : null,
      inline: parseLine(part.slice(skip), start + skip),
    });
    start += part.length;
  }
  return { blocks };
}

type Style = Omit<MarkdownRun, 'kind' | 'start' | 'end'>;
const PLAIN: Style = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  href: null,
};

export function markdownRuns(text: string): MarkdownRun[] {
  const runs: MarkdownRun[] = [];
  let at = 0;
  const push = (
    kind: MarkdownRun['kind'],
    { start, end }: SourceRange,
    style: Style,
  ) => {
    // The gap before is the line break between two blocks.
    if (start > at)
      runs.push({ kind: 'text', start: at, end: start, ...PLAIN });
    if (end > start) runs.push({ kind, start, end, ...style });
    at = Math.max(at, end);
  };
  const walk = (nodes: readonly MarkdownInline[], style: Style) => {
    for (const node of nodes) {
      if (node.type === 'text') {
        push('text', node, style);
        continue;
      }
      const inner: Style =
        node.type === 'link'
          ? { ...style, href: node.url }
          : { ...style, [node.type]: true };
      push('marker', node.open, style);
      walk(node.children, inner);
      push('marker', node.close, style);
    }
  };
  for (const block of parseMarkdown(text).blocks) {
    if (block.marker)
      push(block.type === 'ordered' ? 'number' : 'bullet', block.marker, PLAIN);
    walk(block.inline, PLAIN);
  }
  push('text', { start: text.length, end: text.length }, PLAIN);
  return runs;
}

/** The text as it is read: without markers, link targets and bullets. */
export function stripMarkdown(text: string): string {
  return markdownRuns(text)
    .filter((run) => run.kind === 'text' || run.kind === 'number')
    .map((run) => text.slice(run.start, run.end))
    .join('');
}

/** A marker the list continuation left without text. */
const EMPTY_ITEM = /^(?:[-*]|\d{1,9}\.) +$/;
const ITEM = /^(?:[-*]|\d{1,9}\.) +/;

/** Drops trailing empty list items; they are input help, not content. */
export function trimEmptyListItems(text: string): string {
  const lines = text.split('\n');
  let end = lines.length;
  while (end > 0) {
    const line = lines[end - 1]!;
    const afterList =
      !line.trim() && ITEM.test(lines[end - 2] ?? '') && end > 1;
    if (!EMPTY_ITEM.test(line) && !afterList) break;
    end -= 1;
  }
  return lines.slice(0, end).join('\n');
}

// --- Removing detected phrases (price, due) ---------------------------------

/**
 * The text with every marker blanked, same length: detection sees the words,
 * and its spans still point into the source.
 */
export function maskMarkers(text: string): string {
  return markdownRuns(text)
    .map((run) =>
      run.kind === 'marker'
        ? ' '.repeat(run.end - run.start)
        : text.slice(run.start, run.end),
    )
    .join('');
}

type Formatted = Exclude<MarkdownInline, { readonly type: 'text' }>;

/** Formatted nodes, inner ones first. */
function formatted(nodes: readonly MarkdownInline[]): Formatted[] {
  return nodes.flatMap((node) =>
    node.type === 'text' ? [] : [...formatted(node.children), node],
  );
}

/**
 * Moves or widens so that cutting `spans` leaves no empty or broken marker
 * pair: an emptied format goes completely, a marker next to the cut moves to
 * the remaining text. Null when a link would be emptied or its target cut.
 */
function guardMarkers(
  text: string,
  spans: readonly SourceRange[],
): { text: string; spans: SourceRange[] } | null {
  const removed: boolean[] = new Array<boolean>(text.length).fill(false);
  for (const span of spans) removed.fill(true, span.start, span.end);
  const touched = (start: number, end: number) =>
    removed.slice(start, end).includes(true);
  /** Marker text to insert before a source position. */
  const inserts = new Map<number, string>();
  const moved: boolean[] = new Array<boolean>(text.length).fill(false);
  const nodes = parseMarkdown(text).blocks.flatMap((block) =>
    formatted(block.inline),
  );
  for (const node of nodes) {
    const { open, close } = node;
    if (!touched(node.start, node.end)) continue;
    const kept: number[] = [];
    for (let at = open.end; at < close.start; at += 1)
      if (!removed[at] && !moved[at] && !SPACE.test(text[at]!)) kept.push(at);
    const [first] = kept;
    const last = kept.at(-1);
    if (first === undefined || last === undefined) {
      if (node.type === 'link') return null;
      removed.fill(true, node.start, node.end);
      continue;
    }
    if (node.type === 'link' && touched(close.start, close.end)) return null;
    const relocate = (marker: SourceRange, to: number) => {
      removed.fill(false, marker.start, marker.end);
      moved.fill(true, marker.start, marker.end);
      const value = text.slice(marker.start, marker.end);
      // Inner nodes come first: an outer opener goes before, a closer after.
      const present = inserts.get(to) ?? '';
      inserts.set(to, marker === open ? value + present : present + value);
    };
    if (touched(open.end, first)) relocate(open, first);
    else removed.fill(false, open.start, open.end);
    if (touched(last + 1, close.start)) relocate(close, last + 1);
    else removed.fill(false, close.start, close.end);
  }
  let result = '';
  const cut: SourceRange[] = [];
  let from: number | null = null;
  const flush = () => {
    if (from !== null) cut.push({ start: from, end: result.length });
    from = null;
  };
  for (let at = 0; at <= text.length; at += 1) {
    const insert = inserts.get(at);
    if (insert) {
      flush();
      result += insert;
    }
    if (at === text.length || moved[at]) continue;
    if (removed[at]) from ??= result.length;
    else flush();
    result += text[at];
  }
  flush();
  return { text: result, spans: cut };
}

/**
 * Cuts detected spans (no line break inside a span) with the caller's
 * `remove`, keeping markup valid. In a text with list lines every line is
 * cut on its own, so prefixes and line breaks survive and an emptied line
 * is dropped. Null when nothing should be detected.
 */
export function removeFromMarkdown(
  source: string,
  spans: readonly SourceRange[],
  remove: (text: string, spans: readonly SourceRange[]) => string,
): string | null {
  const guarded = guardMarkers(source, spans);
  if (!guarded) return null;
  const { text, spans: cut } = guarded;
  const { blocks } = parseMarkdown(text);
  // A single line starting with the phrase (`- 7,49 € Kaffee`): the dash is a
  // separator there and goes with it (#202).
  const leading =
    blocks.length === 1 &&
    cut.some((span) => span.start <= (blocks[0]?.marker?.end ?? -1));
  if (leading || !blocks.some((block) => block.marker))
    return remove(text, cut);
  const lines = blocks.flatMap((block) => {
    const local = cut.filter(
      (span) => span.start >= block.start && span.end <= block.end,
    );
    if (!local.length) return [text.slice(block.start, block.end)];
    const from = block.marker?.end ?? block.start;
    const rest = remove(
      text.slice(from, block.end),
      local.map((span) => ({
        start: Math.max(0, span.start - from),
        end: span.end - from,
      })),
    );
    return rest ? [text.slice(block.start, from) + rest] : [];
  });
  return lines.join('\n');
}
