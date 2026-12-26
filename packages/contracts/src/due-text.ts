/**
 * #247: detection of a due date/time in entry text, like `detectPrice`
 * (#202). German forms: `17.11.`, `17.11.26`, `17.11.2026`, `heute`,
 * `morgen`, `übermorgen`, weekdays (`Montag`/`Mo` … = next occurrence from
 * tomorrow) and times `14:30`, `09:30`, `14:30 Uhr`, `9:30 Uhr`,
 * `14.30 Uhr`, `14 Uhr`, `um 9`, `um 9:30` (a bare one-digit `H:MM` is a
 * ratio such as `1:10`, unless it stands right next to a date:
 * `Montag 9:30`, `Montag, 9:30`). `14.30` without „Uhr“ next to a date is
 * ambiguous: nothing is detected (#249).
 *
 * #353 / ADR-39 §5 Nachtrag: English forms are recognised in the SAME
 * pass, independent of the UI language (a person may type in either
 * language regardless of their display language): `today`, `tomorrow`,
 * `overmorrow`, `tonight` (= today), `the day after tomorrow` (=
 * overmorrow); weekdays `Sunday`…`Saturday` and the calendar short forms
 * `Sun Mon Tue Wed Thu Fri Sat` (optional dot); `on`/`by`/`next` as
 * connectors/modifiers (`on Friday`, `next Friday` = the occurrence in the
 * week after next, i.e. 8–14 days ahead, not the default 1–7); day/month
 * with a month name in either order (`20 Nov`, `Nov 20`, `20 November
 * 2026`, `20 Nov. 2026`), no year → next occurrence like German;
 * `/`-separated numeric dates (`20/11`, `11/20`, `20/11/2026`) read
 * britisch (day first), swapped only when the second number cannot be a
 * month (> 12) – ambiguity decision for #353: `05/06` = 5 June; times
 * `3pm`, `3:30pm`, `at 3:30 pm`, `noon` (12:00), `midnight` (00:00),
 * `12am` = 00:00, `12pm` = 12:00. `on`/`by`/`at` act as connectors like
 * `am`/`um`/`bis`.
 *
 * A time without a date is today, or tomorrow when already past (this
 * also gives `midnight` alone its practical meaning: already past "now",
 * so it resolves to tomorrow 00:00). The connectors right before a match
 * go with it. Pure: "now" and the zone are passed in, "today" is the wall
 * clock of that zone (never the process zone), timed results go through
 * `zonedLocalToUtc`. No DOM, no I/O.
 */
import { maskMarkers, removeFromMarkdown, stripMarkdown } from './markdown.js';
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
  | {
      readonly kind: 'weekday';
      readonly weekday: number;
      /** #353: `next Friday` = the week after next, not the default. */
      readonly next: boolean;
    }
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
  // #353: English relative days (case-insensitive like the German ones).
  today: 0,
  tomorrow: 1,
  overmorrow: 2,
  tonight: 0,
};
// 0 = Sunday … 6 = Saturday, like `weekdayOf` (same numbering in English).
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
  // #353: English weekdays and their calendar short forms.
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};
/** Short forms that need extra evidence (`So` is also „so“, `Sat` a verb). */
const SHORT_WEEKDAY_WORDS = new Set([
  'so',
  'mo',
  'di',
  'mi',
  'do',
  'fr',
  'sa',
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
]);
/** #353: common English month abbreviations and full names → 1–12. */
const MONTHS_EN: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
/** #353: `noon`/`midnight` resolve to a fixed time, like `WORD_TIMES`. */
const WORD_TIMES: Readonly<Record<string, string>> = {
  noon: '12:00',
  midnight: '00:00',
};
/** #353: `the day after tomorrow` = `overmorrow`. */
const PHRASE_OVERMORROW = ['the', 'day', 'after', 'tomorrow'];
const CONNECTORS = new Set(['am', 'um', 'bis', 'on', 'by', 'at']);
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
  // #353: English day parts (not `tonight`, which is its own token).
  'morning',
  'afternoon',
  'evening',
  'night',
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
// #353: britisch `/`-separated numeric date (day/month, swapped only when
// the second number cannot be a month); unlike `DATE_NUMBER`, no trailing
// separator is required.
const DATE_SLASH = /(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?/y;
// #353: day + month name, optional dot after an abbreviation, optional
// four-digit year (`20 Nov`, `20 Nov. 2026`, `20 November 2026`).
const DAY_MONTHNAME = /(\d{1,2})[^\S\r\n]+(\p{L}+)\.?(?:[^\S\r\n]+(\d{4}))?/uy;
// #353: month name + day, optional four-digit year (`Nov 20`, `Nov 20 2026`).
const MONTHNAME_DAY = /(\p{L}+)\.?[^\S\r\n]+(\d{1,2})(?:[^\S\r\n]+(\d{4}))?/uy;
const TIME_WITH_UHR = /(\d{1,2})(?:([:.])(\d{2}))?[^\S\r\n]*uhr/iy;
// #353: `3pm`, `3:30pm`, `3 pm`, `3:30 pm` (12-hour clock).
const TIME_AMPM = /(\d{1,2})(?:[:.](\d{2}))?[^\S\r\n]*([ap])\.?m\.?/iy;
// Without „um“/„Uhr“ a one-digit hour is `loose`: `1:10` is a ratio.
const TIME_COLON = /(\d{1,2}):(\d{2})/y;
// #249: `14.30` without „Uhr“ – never a time, but it looks like one.
const TIME_DOT = /(\d{1,2})\.(\d{2})(?!\.)/y;
const TIME_UM = /um[^\S\r\n]+(\d{1,2})(?:([:.])(\d{2}))?(?:[^\S\r\n]*(uhr))?/iy;
const WORD = /\p{L}+/uy;

function clock(hour: string, minute: string | undefined): string | null {
  const h = Number(hour);
  const m = minute === undefined ? 0 : Number(minute);
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** #353: 12-hour clock → 24-hour (`12am` = 00:00, `12pm` = 12:00). */
function clock12(
  hour: string,
  minute: string | undefined,
  meridiem: string,
): string | null {
  const h = Number(hour);
  const m = minute === undefined ? 0 : Number(minute);
  if (h < 1 || h > 12 || m > 59) return null;
  const isPm = meridiem.toLowerCase() === 'p';
  const h24 = h === 12 ? (isPm ? 12 : 0) : isPm ? h + 12 : h;
  return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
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
  if (isDigit(text[index])) {
    const withUhr = sticky(TIME_WITH_UHR, text, index);
    if (withUhr) {
      const end = index + withUhr[0].length;
      const time = clock(withUhr[1]!, withUhr[3]);
      const ok = !isWordChar(text[end]) && endsCleanly(text, end);
      return candidate(index, end, ok ? time : null);
    }
    // #353: `3pm`, `3:30 pm` – tried before the bare colon so `3:30pm`
    // does not get cut short at `3:30`.
    const ampm = sticky(TIME_AMPM, text, index);
    if (ampm) {
      const end = index + ampm[0].length;
      const time = clock12(ampm[1]!, ampm[2], ampm[3]!);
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
    const dot = sticky(TIME_DOT, text, index);
    if (dot) {
      const end = index + dot[0].length;
      const looksLikeTime =
        clock(dot[1]!, dot[2]) !== null &&
        endsCleanly(text, end) &&
        !unitFollows(text, end) &&
        !NUMBER_LABELS.has(labelBefore(text, index));
      if (looksLikeTime) return candidate(index, end, null);
    }
    return null;
  }
  // #353: `noon`, `midnight` – a fixed time, no digits involved.
  const word = sticky(WORD, text, index);
  if (word) {
    const fixed = WORD_TIMES[word[0].toLowerCase()];
    if (fixed !== undefined) {
      const end = index + word[0].length;
      return endsCleanly(text, end) ? candidate(index, end, fixed) : null;
    }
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
  if (isDigit(text[index]))
    return (
      readDotDate(text, index) ??
      readSlashDate(text, index) ??
      readDayMonthName(text, index)
    );
  const found = sticky(WORD, text, index);
  if (!found) return null;
  const word = found[0].toLowerCase();
  let end = index + found[0].length;
  // #353: `the day after tomorrow` = overmorrow, checked before the
  // single-word lookups below (`the` itself is in none of them).
  if (word === 'the') {
    const phraseEnd = readPhrase(text, index, PHRASE_OVERMORROW);
    if (phraseEnd === null || !endsCleanly(text, phraseEnd)) return null;
    return {
      start: index,
      end: phraseEnd,
      date: { kind: 'offset', days: 2 },
      short: false,
      shortDot: false,
    };
  }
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
  if (word in WEEKDAYS) {
    const short = SHORT_WEEKDAY_WORDS.has(word);
    // Short forms only as written in calendars: capital first letter.
    if (short && text[index] !== text[index]!.toUpperCase()) return null;
    const shortDot = short && text[end] === '.' && !isWordChar(text[end + 1]);
    if (shortDot) end += 1;
    if (!endsCleanly(text, end)) return null;
    // #353: `next Friday` = the occurrence in the week after next.
    let start = index;
    let next = false;
    const prevStart = previousWordStart(text, index);
    if (
      prevStart !== null &&
      previousWord(text, index) === 'next' &&
      startsCleanly(text, prevStart)
    ) {
      start = prevStart;
      next = true;
    }
    return {
      start,
      end,
      date: { kind: 'weekday', weekday: WEEKDAYS[word]!, next },
      short,
      shortDot,
    };
  }
  return readMonthNameDay(text, index);
}

/** German dot-separated numeric date (`17.11.`, `17.11.2026`). */
function readDotDate(text: string, index: number): DateMatch | null {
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

/**
 * #353: britisch `/`-separated numeric date. Day first; swapped to
 * month/day only when the second number cannot be a month (> 12) and the
 * first can (`11/20` → 20 Nov); neither fitting as a month (both > 12) is
 * not a date. Ambiguity decision: `05/06` = 5 June (day first, no swap).
 */
function readSlashDate(text: string, index: number): DateMatch | null {
  const found = sticky(DATE_SLASH, text, index);
  if (!found) return null;
  const end = index + found[0].length;
  if (!endsCleanly(text, end)) return null;
  const [a, b] = [found[1]!, found[2]!];
  const swap = Number(b) > 12 && Number(a) <= 12;
  if (Number(b) > 12 && !swap) return null;
  return {
    start: index,
    end,
    date: {
      kind: 'numeric',
      day: swap ? b : a,
      month: swap ? a : b,
      year: found[3],
    },
    short: false,
    shortDot: false,
  };
}

/** #353: `20 Nov`, `20 Nov. 2026`, `20 November 2026`. */
function readDayMonthName(text: string, index: number): DateMatch | null {
  const found = sticky(DAY_MONTHNAME, text, index);
  if (!found) return null;
  const month = MONTHS_EN[found[2]!.toLowerCase()];
  if (month === undefined) return null;
  const end = index + found[0].length;
  if (!endsCleanly(text, end)) return null;
  return {
    start: index,
    end,
    date: {
      kind: 'numeric',
      day: found[1]!,
      month: String(month),
      year: found[3],
    },
    short: false,
    shortDot: false,
  };
}

/** #353: `Nov 20`, `Nov 20 2026`, `November 20 2026`. */
function readMonthNameDay(text: string, index: number): DateMatch | null {
  const found = sticky(MONTHNAME_DAY, text, index);
  if (!found) return null;
  const month = MONTHS_EN[found[1]!.toLowerCase()];
  if (month === undefined) return null;
  const end = index + found[0].length;
  if (!endsCleanly(text, end)) return null;
  return {
    start: index,
    end,
    date: {
      kind: 'numeric',
      day: found[2]!,
      month: String(month),
      year: found[3],
    },
    short: false,
    shortDot: false,
  };
}

/**
 * Matches `words` one by one from `index`, separated by at least one
 * inline space; returns the end index, or null without consuming
 * anything. Used for `the day after tomorrow` (#353).
 */
function readPhrase(
  text: string,
  index: number,
  words: readonly string[],
): number | null {
  let pos = index;
  for (const [i, expected] of words.entries()) {
    const found = sticky(WORD, text, pos);
    if (!found || found[0].toLowerCase() !== expected) return null;
    pos += found[0].length;
    if (i < words.length - 1) {
      const gapStart = pos;
      while (pos < text.length && isInlineSpace(text[pos])) pos += 1;
      if (pos === gapStart) return null;
    }
  }
  return pos;
}

/** The word right before `index` (lower case), across inline spaces. */
function previousWord(text: string, index: number): string {
  let end = index;
  while (end > 0 && isInlineSpace(text[end - 1])) end -= 1;
  let start = end;
  while (start > 0 && isLetter(text[start - 1])) start -= 1;
  return text.slice(start, end).toLowerCase();
}

/**
 * Start index of the word right before `index` (across inline spaces), or
 * null when there is none. Lets a match extend over it (#353 `next`).
 */
function previousWordStart(text: string, index: number): number | null {
  let end = index;
  while (end > 0 && isInlineSpace(text[end - 1])) end -= 1;
  let start = end;
  while (start > 0 && isLetter(text[start - 1])) start -= 1;
  return start === end ? null : start;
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

/** The same with at most one comma in between (`Montag, 9:30`, #249). */
const adjacentOrComma = (text: string, a: Span, b: Span): boolean =>
  a.end <= b.start && /^,?[^\S\r\n]*$/u.test(text.slice(a.end, b.start));

/** `Montag 9:30`, `Montag, 9:30`, `Monday at 9:30`: the time after its date. */
function timeFollows(text: string, date: DateMatch, time: Span): boolean {
  if (adjacent(text, date, time)) return true;
  // „So, 14:30 ist Schluss“: with a comma it is the word „so“, not Sunday.
  const bareSo =
    date.short &&
    !date.shortDot &&
    text.slice(date.start, date.end).toLowerCase() === 'so';
  if (bareSo) return false;
  if (adjacentOrComma(text, date, time)) return true;
  // Short forms are also words („Do by 14:30“): no connector for them.
  if (date.short) return false;
  const withWord = { start: time.start, end: time.end };
  return withConnector(text, withWord) && adjacentOrComma(text, date, withWord);
}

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
      // #353: `next Friday` = the week after next (8–14 days ahead).
      return addDays(today, part.next ? ahead + 7 : ahead);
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
  source: string,
  now: Date,
  zone: string,
): DueDetection | null {
  // Markers are blanked for reading; the cut happens in the source (#386).
  const text = maskMarkers(source);
  const { dates, times: candidates } = scan(text);
  const nextTo = (date: DateMatch, span: Span): boolean => {
    const withWord = { start: date.start, end: date.end };
    withConnector(text, withWord);
    return timeFollows(text, date, span) || adjacent(text, span, withWord);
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
      // #353: `next Friday`/`next Fri` – „next“ itself is evidence enough.
      (date.date.kind === 'weekday' && date.date.next) ||
      // „Ist gut So“: a bare `So` at the end is the word „so“.
      (date.date.kind === 'weekday' &&
        date.date.weekday !== 0 &&
        /^[\s.!?]*$/u.test(text.slice(date.end))) ||
      times.some(
        (time) => timeFollows(text, date, time) || adjacent(text, time, date),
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
  const remaining = removeFromMarkdown(
    source,
    mergeAdjacent(text, spans),
    removeSpans,
  );
  // „Bis morgen!“ would leave only „!“: keep the text as it is.
  if (remaining === null || /^[\s\p{P}]*$/u.test(stripMarkdown(remaining)))
    return null;
  return {
    text: remaining,
    due,
    phrases: spans.map((span) => source.slice(span.start, span.end)),
  };
}

/** `morgen 14 Uhr`: date and time next to each other are cut as one span. */
function mergeAdjacent(text: string, spans: readonly Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && adjacentOrComma(text, last, span))
      merged[merged.length - 1] = { start: last.start, end: span.end };
    else merged.push({ ...span });
  }
  return merged;
}
