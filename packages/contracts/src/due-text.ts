/**
 * #247: detection of a due date/time in entry text, like `detectPrice`
 * (#202). Only common German forms (no English, no ISO): `17.11.`,
 * `17.11.26`, `17.11.2026`, `heute`, `morgen`, `übermorgen`, weekdays
 * (`Montag`/`Mo` … = next occurrence from tomorrow) and times `14:30`,
 * `09:30`, `14:30 Uhr`, `9:30 Uhr`, `14.30 Uhr`, `14 Uhr`, `um 9`, `um 9:30`
 * (a bare one-digit `H:MM` is a ratio such as `1:10`, unless it stands
 * right next to a date: `Montag 9:30`). A time without a
 * date is today, or tomorrow when already past. The connectors `am`/`um`/
 * `bis` right before a match go with it. Pure: "now" and the zone are
 * passed in, "today" is the wall clock of that zone (never the process
 * zone), timed results go through `zonedLocalToUtc`. No DOM, no I/O.
 */
import {
  addDays,
  utcToZonedLocal,
  weekdayOf,
  zonedLocalToUtc,
  parseDueDateInput,
  type Due,
} from './due.js';

export interface DueDetection {
  /** Entry text without the date/time (never blank). */
  readonly text: string;
  readonly due: Due;
  /** The removed phrases as typed, connectors included (`am 24.11.`). */
  readonly phrases: readonly string[];
}

type DatePart =
  | { readonly kind: 'offset'; readonly days: number }
  | { readonly kind: 'weekday'; readonly weekday: number }
  | {
      readonly kind: 'numeric';
      readonly day: string;
      readonly month: string;
      readonly year: string | undefined;
      /** Weekday written before it (`Fr 20.11.`); must match the day. */
      readonly weekday?: number;
    };

interface Span {
  start: number;
  readonly end: number;
}
interface DateMatch extends Span {
  readonly date: DatePart;
  /** Two-letter weekday: needs extra evidence (`So` is also „so“). */
  readonly short: boolean;
  readonly shortDot: boolean;
}
interface TimeMatch extends Span {
  readonly time: string;
}
/**
 * Something that looks like a time. `loose` (one-digit `H:MM`) is a time
 * only right next to a date; `rejected` is never one, and next to a date it
 * makes the whole text ambiguous (no half detection, Re-Review #247).
 */
interface TimeCandidate extends TimeMatch {
  readonly status: 'ok' | 'loose' | 'rejected';
}

const RELATIVE: Readonly<Record<string, number>> = {
  heute: 0,
  morgen: 1,
  übermorgen: 2,
};
// 0 = Sunday … 6 = Saturday, like `weekdayOf`.
const WEEKDAYS: Readonly<Record<string, number>> = {
  sonntag: 0,
  montag: 1,
  dienstag: 2,
  mittwoch: 3,
  donnerstag: 4,
  freitag: 5,
  samstag: 6,
  so: 0,
  mo: 1,
  di: 2,
  mi: 3,
  do: 4,
  fr: 5,
  sa: 6,
};
const CONNECTORS = new Set(['am', 'um', 'bis']);
/**
 * „Guten Morgen“, „am Morgen“: the noun, not tomorrow. („heute Morgen“
 * stays two dates and therefore ambiguous.)
 */
const MORNING_BEFORE = new Set([
  'guten',
  'am',
  'jeden',
  'den',
  'dem',
  'diesen',
  'vom',
  'zum',
]);

/**
 * Review #247: words that make a day phrase ambiguous (`heute Abend`,
 * `morgen früh`): lifting only the day would leave „Abend“ behind.
 */
const DAY_PARTS = new Set([
  'früh',
  'frueh',
  'morgen',
  'morgens',
  'vormittag',
  'vormittags',
  'mittag',
  'mittags',
  'nachmittag',
  'nachmittags',
  'abend',
  'abends',
  'nacht',
  'nachts',
]);
/** `Version 1.2.`, `Kapitel 3.4.`: a numbering, never a date. */
const NUMBER_LABELS = new Set([
  'version',
  'v',
  'kapitel',
  'seite',
  'abschnitt',
  'absatz',
  'nr',
  'nummer',
  'punkt',
  'pkt',
  'aufgabe',
]);
/**
 * Re-Review #247: a bare `um N` (no minutes, no „Uhr“) before one of these
 * is an amount (`Abo um 1 Monat verlängern`, `Rezept um 2 Eier ergänzen`),
 * not a time. Any other word keeps the time (`um 10 Friseur`); quantities
 * missing here (`um 3 Flaschen`) may still read as a time.
 */
const UNIT_WORDS = new Set([
  'monat',
  'monate',
  'monaten',
  'woche',
  'wochen',
  'jahr',
  'jahre',
  'jahren',
  'tag',
  'tage',
  'tagen',
  'stunde',
  'stunden',
  'std',
  'h',
  'minute',
  'minuten',
  'min',
  'sekunde',
  'sekunden',
  'sek',
  'leuten',
  'mann',
  'prozent',
  'prozentpunkte',
  'punkte',
  'euro',
  'cent',
  'grad',
  'stück',
  'stk',
  'kilo',
  'kg',
  'g',
  'gramm',
  'liter',
  'l',
  'ml',
  'meter',
  'm',
  'cm',
  'km',
  'mal',
  'seiten',
  'eier',
  'plätze',
  'personen',
  'leute',
]);
const UNIT_SIGNS = '%€°';
/** `von 9 bis 17 Uhr`, `9 - 17 Uhr`: a range, not one time. */
const RANGE_WORDS = new Set(['bis', 'und']);

const isLetter = (char: string | undefined): boolean =>
  char !== undefined && /\p{L}/u.test(char);
const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}\p{M}_]/u.test(char);
const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char >= '0' && char <= '9';
const isSpace = (char: string | undefined): boolean =>
  char !== undefined && /\s/u.test(char);
const isInlineSpace = (char: string | undefined): boolean =>
  char !== undefined && char !== '\n' && char !== '\r' && /\s/u.test(char);

/** Only whitespace or an opening bracket/quote before a match (no URL, no word). */
function startsCleanly(text: string, index: number): boolean {
  const before = text[index - 1];
  return (
    before === undefined || isSpace(before) || '([{"\'„“‚‘'.includes(before)
  );
}
/** Whitespace, end or closing punctuation not followed by a digit/word. */
function endsCleanly(text: string, end: number): boolean {
  const next = text[end];
  if (next === undefined || isSpace(next)) return true;
  if (')]}"\'“”‘’!?;'.includes(next)) return true;
  if ('.,:'.includes(next)) return !isWordChar(text[end + 1]);
  return false;
}

const DATE_NUMBER = /(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?/y;
const TIME_WITH_UHR = /(\d{1,2})(?:([:.])(\d{2}))?[^\S\r\n]*uhr/iy;
// Without „um“/„Uhr“ a one-digit hour is `loose`: `1:10` is a ratio.
const TIME_COLON = /(\d{1,2}):(\d{2})/y;
const TIME_UM = /um[^\S\r\n]+(\d{1,2})(?:([:.])(\d{2}))?(?:[^\S\r\n]*(uhr))?/iy;
const WORD = /\p{L}+/uy;

function clock(hour: string, minute: string | undefined): string | null {
  const h = Number(hour);
  const m = minute === undefined ? 0 : Number(minute);
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function sticky(pattern: RegExp, text: string, index: number) {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

function candidate(
  start: number,
  end: number,
  time: string | null,
  loose = false,
): TimeCandidate {
  if (time === null) return { start, end, time: '', status: 'rejected' };
  return { start, end, time, status: loose ? 'loose' : 'ok' };
}

function readTime(text: string, index: number): TimeCandidate | null {
  const um = sticky(TIME_UM, text, index);
  if (um) {
    const end = index + um[0].length;
    const time = clock(um[1]!, um[3]);
    const ok =
      endsCleanly(text, end) &&
      // `um 14.30` without „Uhr“ could be an amount: never a time.
      !(um[2] === '.' && !um[4]) &&
      // `um 1 Monat`, `um 5 Prozent`: bare `um N` before a unit is an amount.
      !(!um[2] && !um[4] && unitFollows(text, end));
    return candidate(index, end, ok ? time : null);
  }
  if (!isDigit(text[index])) return null;
  const withUhr = sticky(TIME_WITH_UHR, text, index);
  if (withUhr) {
    const end = index + withUhr[0].length;
    const time = clock(withUhr[1]!, withUhr[3]);
    const ok = !isWordChar(text[end]) && endsCleanly(text, end);
    return candidate(index, end, ok ? time : null);
  }
  const colon = sticky(TIME_COLON, text, index);
  if (colon) {
    const end = index + colon[0].length;
    const time = clock(colon[1]!, colon[2]);
    const ok = endsCleanly(text, end);
    return candidate(index, end, ok ? time : null, colon[1]!.length === 1);
  }
  return null;
}

/** A unit word or sign (`Monat`, `kg`, `%`) right after `end`, inline spaces only. */
function unitFollows(text: string, end: number): boolean {
  let start = end;
  while (start < text.length && isInlineSpace(text[start])) start += 1;
  if (start === end) return false;
  if (UNIT_SIGNS.includes(text[start] ?? 'x')) return true;
  const found = sticky(WORD, text, start);
  return found !== null && UNIT_WORDS.has(found[0].toLowerCase());
}

/** The word before `index` (lower case) across inline spaces and one dot. */
function labelBefore(text: string, index: number): string {
  let end = index;
  while (end > 0 && isInlineSpace(text[end - 1])) end -= 1;
  if (text[end - 1] === '.') end -= 1;
  let start = end;
  while (start > 0 && isLetter(text[start - 1])) start -= 1;
  return text.slice(start, end).toLowerCase();
}

function readDate(text: string, index: number): DateMatch | null {
  if (isDigit(text[index])) {
    const found = sticky(DATE_NUMBER, text, index);
    if (!found) return null;
    const end = index + found[0].length;
    if (!endsCleanly(text, end)) return null;
    if (NUMBER_LABELS.has(labelBefore(text, index))) return null;
    return {
      start: index,
      end,
      date: {
        kind: 'numeric',
        day: found[1]!,
        month: found[2]!,
        year: found[3],
      },
      short: false,
      shortDot: false,
    };
  }
  const found = sticky(WORD, text, index);
  if (!found) return null;
  const word = found[0].toLowerCase();
  let end = index + found[0].length;
  if (word in RELATIVE) {
    if (!endsCleanly(text, end)) return null;
    if (word === 'morgen' && MORNING_BEFORE.has(previousWord(text, index)))
      return null;
    return {
      start: index,
      end,
      date: { kind: 'offset', days: RELATIVE[word]! },
      short: false,
      shortDot: false,
    };
  }
  if (!(word in WEEKDAYS)) return null;
  const short = word.length === 2;
  // Short forms only as written in calendars: capital first letter.
  if (short && text[index] !== text[index]!.toUpperCase()) return null;
  const shortDot = short && text[end] === '.' && !isWordChar(text[end + 1]);
  if (shortDot) end += 1;
  if (!endsCleanly(text, end)) return null;
  return {
    start: index,
    end,
    date: { kind: 'weekday', weekday: WEEKDAYS[word]! },
    short,
    shortDot,
  };
}

/** The word right before `index` (lower case), across inline spaces. */
function previousWord(text: string, index: number): string {
  let end = index;
  while (end > 0 && isInlineSpace(text[end - 1])) end -= 1;
  let start = end;
  while (start > 0 && isLetter(text[start - 1])) start -= 1;
  return text.slice(start, end).toLowerCase();
}

/** The word right after `end` (lower case), across inline spaces. */
function nextWord(text: string, end: number): string {
  let start = end;
  while (start < text.length && isInlineSpace(text[start])) start += 1;
  return sticky(WORD, text, start)?.[0].toLowerCase() ?? '';
}

/** `9 bis 17 Uhr`, `9 - 17 Uhr`, `8 und 12 Uhr`: the end of a range. */
function isRangeEnd(text: string, start: number): boolean {
  let index = start;
  while (index > 0 && isInlineSpace(text[index - 1])) index -= 1;
  const word = previousWord(text, index);
  if (word && RANGE_WORDS.has(word)) index -= word.length;
  else if ('-–—'.includes(text[index - 1] ?? 'x')) index -= 1;
  else return false;
  while (index > 0 && isInlineSpace(text[index - 1])) index -= 1;
  return isDigit(text[index - 1]);
}

/** Extend a match over a connector (`am`, `um`, `bis`) right before it. */
function withConnector(text: string, span: Span): boolean {
  let end = span.start;
  while (end > 0 && isInlineSpace(text[end - 1])) end -= 1;
  if (end === span.start) return false;
  let start = end;
  while (start > 0 && isLetter(text[start - 1])) start -= 1;
  if (!CONNECTORS.has(text.slice(start, end).toLowerCase())) return false;
  if (!startsCleanly(text, start)) return false;
  span.start = start;
  return true;
}

/** Only inline spaces between a and b (b after a). */
const adjacent = (text: string, a: Span, b: Span): boolean =>
  a.end <= b.start && /^[^\S\r\n]*$/u.test(text.slice(a.end, b.start));

function scan(text: string): {
  dates: DateMatch[];
  times: TimeCandidate[];
} {
  const dates: DateMatch[] = [];
  const times: TimeCandidate[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if ((!isDigit(char) && !isLetter(char)) || !startsCleanly(text, index)) {
      index += 1;
      continue;
    }
    const time = readTime(text, index);
    if (time) times.push(time);
    if (time?.status === 'ok') {
      index = time.end;
      continue;
    }
    const date = readDate(text, index);
    if (date) {
      dates.push(date);
      index = date.end;
      continue;
    }
    // Skip the rest of this word/number: a match never starts inside one.
    index += 1;
    while (index < text.length && isWordChar(text[index])) index += 1;
  }
  return { dates: labelledDates(text, dates), times };
}

/** `Fr 20.11.`, `Freitag, 20.11.2026`: one date, the weekday as its label. */
function labelledDates(text: string, dates: readonly DateMatch[]): DateMatch[] {
  const result: DateMatch[] = [];
  for (const date of dates) {
    const last = result.at(-1);
    if (
      last?.date.kind === 'weekday' &&
      date.date.kind === 'numeric' &&
      /^,?[^\S\r\n]+$/u.test(text.slice(last.end, date.start))
    )
      result[result.length - 1] = {
        ...date,
        start: last.start,
        date: { ...date.date, weekday: last.date.weekday },
      };
    else result.push(date);
  }
  return result;
}

const isClosingPunctuation = (char: string | undefined): boolean =>
  char !== undefined && ',;:.!?)'.includes(char);
const isSeparator = (char: string | undefined): boolean =>
  char !== undefined && '-–—:,;'.includes(char);

const PAIRS: Readonly<Record<string, string>> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '"': '"',
  "'": "'",
  '„': '“”',
  '“': '”',
  '‚': '‘’',
  '‘': '’',
};

/** Cut the spans, join the rest with single spaces, keep line structure. */
function removeSpans(text: string, spans: readonly Span[]): string {
  let result = '';
  let from = 0;
  for (const span of spans) {
    let left = span.start;
    let right = span.end;
    // `(morgen)` → the emptied brackets/quotes go as well.
    const pair = PAIRS[text[left - 1] ?? ''];
    if (
      pair !== undefined &&
      left - 1 >= from &&
      pair.includes(text[right] ?? '')
    ) {
      left -= 1;
      right += 1;
    }
    while (left > from && isInlineSpace(text[left - 1])) left -= 1;
    while (right < text.length && isInlineSpace(text[right])) right += 1;
    const head = text.slice(from, left);
    result += head;
    const lineStart = left === 0 || text[left - 1] === '\n';
    const lineEnd = right === text.length || text[right] === '\n';
    if (lineStart && lineEnd) {
      // The whole line was the date: drop the line, not just its text.
      if (text[right] === '\n') right += 1;
      else if (result.endsWith('\n')) result = result.slice(0, -1);
    } else if (!lineStart && !lineEnd && !isClosingPunctuation(text[right]))
      result += ' ';
    from = right;
  }
  result += text.slice(from);
  return trimEdges(result.replace(/[^\S\r\n]{2,}/gu, ' '));
}

function trimEdges(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && (isSpace(text[from]) || isSeparator(text[from])))
    from += 1;
  while (to > from && (isSpace(text[to - 1]) || isSeparator(text[to - 1])))
    to -= 1;
  return text.slice(from, to);
}

function nowInZone(
  now: Date,
  zone: string,
): { today: string; time: string } | null {
  const minute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const at = `${minute.toISOString().slice(0, 16)}:00Z`;
  const local = utcToZonedLocal(at, zone);
  return local ? { today: local.date, time: local.time } : null;
}

function resolveDate(part: DatePart, today: string): string | null {
  switch (part.kind) {
    case 'offset':
      return addDays(today, part.days);
    case 'weekday': {
      // Next occurrence from tomorrow: today's weekday means in a week.
      const ahead = (part.weekday - weekdayOf(today) + 7) % 7 || 7;
      return addDays(today, ahead);
    }
    case 'numeric': {
      const parsed = parseDueDateInput(
        `${part.day}.${part.month}.${part.year ?? ''}`,
        today,
      );
      if (!parsed.ok) return null;
      // `Mo 20.11.` when the 20th is a Friday: contradictory, keep the text.
      if (part.weekday !== undefined && weekdayOf(parsed.date) !== part.weekday)
        return null;
      return parsed.date;
    }
  }
}

/**
 * #247 AC 1–3: exactly one date and/or exactly one time is lifted out of
 * the text, connectors included. Several dates or several times, an invalid
 * date, or a result that would leave no text keep everything (`null`).
 * Linear scan with sticky patterns, no backtracking over the whole text.
 */
export function extractDue(
  text: string,
  now: Date,
  zone: string,
): DueDetection | null {
  const { dates, times: candidates } = scan(text);
  const nextTo = (date: Span, span: Span): boolean => {
    const withWord = { start: date.start, end: date.end };
    withConnector(text, withWord);
    return adjacent(text, date, span) || adjacent(text, span, withWord);
  };
  // `Montag 9:30`, `9:30 am Montag`: a one-digit H:MM next to a date.
  const times = candidates.filter(
    (time) =>
      time.status === 'ok' ||
      (time.status === 'loose' && dates.some((date) => nextTo(date, time))),
  );
  const valid = dates.filter(
    (date) =>
      !date.short ||
      date.shortDot ||
      CONNECTORS.has(previousWord(text, date.start)) ||
      // „Ist gut So“: a bare `So` at the end is the word „so“.
      (date.date.kind === 'weekday' &&
        date.date.weekday !== 0 &&
        /^[\s.!?]*$/u.test(text.slice(date.end))) ||
      times.some(
        (time) => adjacent(text, date, time) || adjacent(text, time, date),
      ),
  );
  if (valid.length > 1 || times.length > 1) return null;
  // Re-Review #247: a time-like word next to the date that is not a time
  // (`morgen um 2 Eier`, `morgen 25 Uhr`) – lifting only the date would
  // leave half of it behind, so nothing is detected.
  if (
    candidates.some(
      (time) =>
        !times.includes(time) && valid.some((date) => nextTo(date, time)),
    )
  )
    return null;
  // `heute Abend`, `morgen früh`: no clear time, and „Abend“ would remain.
  if (valid.some((date) => DAY_PARTS.has(nextWord(text, date.end))))
    return null;
  if (times.some((time) => isRangeEnd(text, time.start))) return null;
  const [date] = valid;
  const [time] = times;
  if (!date && !time) return null;
  const local = nowInZone(now, zone);
  if (!local) return null;
  let day: string | null;
  if (date) day = resolveDate(date.date, local.today);
  else day = time!.time < local.time ? addDays(local.today, 1) : local.today;
  if (!day) return null;
  let due: Due;
  if (time) {
    const at = zonedLocalToUtc(day, time.time, zone);
    if (!at) return null;
    due = { at, zone };
  } else {
    if (!parseDueDateInput(day, local.today).ok) return null;
    due = { date: day };
  }
  const spans: Span[] = [date, time]
    .filter((span): span is DateMatch | TimeCandidate => span !== undefined)
    .map((span) => ({ start: span.start, end: span.end }));
  for (const span of spans) withConnector(text, span);
  spans.sort((a, b) => a.start - b.start);
  const remaining = removeSpans(text, mergeAdjacent(text, spans));
  // „Bis morgen!“ would leave only „!“: keep the text as it is.
  if (/^[\s\p{P}]*$/u.test(remaining)) return null;
  return {
    text: remaining,
    due,
    phrases: spans.map((span) => text.slice(span.start, span.end)),
  };
}

/** `morgen 14 Uhr`: date and time next to each other are cut as one span. */
function mergeAdjacent(text: string, spans: readonly Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && adjacent(text, last, span))
      merged[merged.length - 1] = { start: last.start, end: span.end };
    else merged.push({ ...span });
  }
  return merged;
}
