/**
 * Entry due date (#125, ADR-32 with decision E1 = B): either a pure calendar
 * day `{ date: 'YYYY-MM-DD' }` or a UTC instant plus the IANA zone it was
 * entered in `{ at: 'YYYY-MM-DDTHH:MM:00Z', zone }`. No DOM, no I/O; server,
 * web app and MCP server import exactly these functions.
 *
 * Calendar strings are never handed to `new Date(…)`/`Date.parse` (a bare
 * `YYYY-MM-DD` is read as UTC midnight and shifts by a day in some zones):
 * days use integer arithmetic, instants are built with `Date.UTC` from parts,
 * and zone offsets come from `Intl.DateTimeFormat`.
 */
import type { Language } from './language.js';

export const DUE_YEAR_MIN = 2000;
export const DUE_YEAR_MAX = 2099;
export const DUE_ZONE_MAX_LENGTH = 64;
/** MCP default when an agent names no zone (family use, ADR-32). */
export const DUE_DEFAULT_TIME_ZONE = 'Europe/Berlin';

/** Wire patterns; the calendar check itself is `isValidDueDate`. */
export const DUE_DATE_PATTERN =
  '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';
export const DUE_INSTANT_PATTERN =
  '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:00Z$';
/** Same character set as the schema 7 CHECK (`GLOB`), 1…64 characters. */
export const DUE_ZONE_PATTERN = '^[A-Za-z0-9_+/-]+$';

export interface DateDue {
  readonly date: string;
}
export interface TimedDue {
  readonly at: string;
  readonly zone: string;
}
export type Due = DateDue | TimedDue;

export interface ZonedLocal {
  readonly date: string;
  readonly time: string;
  /** 0 = Sunday … 6 = Saturday. */
  readonly weekday: number;
}

// --- Calendar arithmetic (integers only) ----------------------------------

const pad = (value: number, length = 2): string =>
  String(value).padStart(length, '0');

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

interface Ymd {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const INSTANT_SHAPE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/u;

function splitDate(value: string): Ymd | null {
  const match = DATE_SHAPE.exec(value);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function isValidYmd({ year, month, day }: Ymd): boolean {
  return (
    year >= DUE_YEAR_MIN &&
    year <= DUE_YEAR_MAX &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  );
}

const formatYmd = ({ year, month, day }: Ymd): string =>
  `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

/** Days since 1970-01-01 (proleptic Gregorian, H. Hinnant's algorithm). */
function daysFromCivil({ year, month, day }: Ymd): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

function civilFromDays(days: number): Ymd {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor(
    (doe -
      Math.floor(doe / 1460) +
      Math.floor(doe / 36_524) -
      Math.floor(doe / 146_096)) /
      365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

// --- Validation ------------------------------------------------------------

/** A real calendar day `YYYY-MM-DD` in 2000–2099 (no `Date` parsing). */
export function isValidDueDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = splitDate(value);
  return parts !== null && isValidYmd(parts);
}

/** `YYYY-MM-DDTHH:MM:00Z`: real day in 2000–2099, 00–23 h, seconds 00. */
export function isValidDueInstant(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = INSTANT_SHAPE.exec(value);
  if (!match) return false;
  const [hour, minute, second] = [match[4], match[5], match[6]].map(Number);
  return (
    isValidYmd({
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3]),
    }) &&
    hour! <= 23 &&
    minute! <= 59 &&
    second === 0
  );
}

const OFFSET_ZONE = /^[+-]/u;
/** Upper bound of the zone cache; there are only ~600 IANA names. */
export const TIME_ZONE_CACHE_LIMIT = 512;
/** Valid zones only: invalid client input never grows this cache. */
const knownZones = new Set<string>();
/** Number of cached valid zones (for tests of the bound). */
export const timeZoneCacheSize = (): number => knownZones.size;

/**
 * The runtime's own spelling of a named zone (`europe/berlin` →
 * `Europe/Berlin`), or null for unknown zones and pure UTC offsets
 * (`+01`, `-0500`). Clients send this, so the server sees canonical names.
 */
export function canonicalTimeZone(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > DUE_ZONE_MAX_LENGTH ||
    OFFSET_ZONE.test(value) ||
    !new RegExp(DUE_ZONE_PATTERN, 'u').test(value)
  )
    return null;
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat('en', {
      timeZone: value,
    }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  return OFFSET_ZONE.test(resolved) ||
    resolved.length > DUE_ZONE_MAX_LENGTH ||
    !new RegExp(DUE_ZONE_PATTERN, 'u').test(resolved)
    ? null
    : resolved;
}

/**
 * IANA spelling of a name: every segment starts with a capitalised word
 * (`Kolkata`, `McMurdo`) or an upper-case abbreviation IANA uses (`UTC`,
 * `GMT`), further words joined by `_`/`-` may be lower-case connectors
 * (`Port-au-Prince`). `KOLKATA`, `kyiv` or `europe/…` are not IANA names.
 */
const IANA_HEAD = '(?:[A-Z][a-z]+(?:[A-Z][a-z]+)*|UTC|UCT|GMT)';
const IANA_SEGMENT = `${IANA_HEAD}(?:[_-](?:${IANA_HEAD}|[a-z]+))*`;
const IANA_SPELLING = new RegExp(`^${IANA_SEGMENT}(?:/${IANA_SEGMENT})*$`, 'u');

/**
 * A named IANA zone this runtime knows (`UTC` included), in a canonical
 * spelling: exactly the name `Intl` resolves it to (`resolvedOptions()`),
 * or a real IANA name in IANA spelling that this runtime links to another
 * id (`Asia/Kolkata` → ICU's `Asia/Calcutta`, `Europe/Kyiv`; Firefox and
 * Safari report the former, Chrome the latter). Case variants
 * (`europe/berlin`, `Asia/KOLKATA`, `utc`) and offsets (`+01`, `-0500`)
 * are invalid. Only valid zones are cached, at most
 * `TIME_ZONE_CACHE_LIMIT`, so client input never grows the cache.
 */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (knownZones.has(value)) return true;
  const resolved = canonicalTimeZone(value);
  const valid =
    resolved !== null &&
    (resolved === value ||
      (resolved.toLowerCase() !== value.toLowerCase() &&
        IANA_SPELLING.test(value)));
  if (valid && knownZones.size < TIME_ZONE_CACHE_LIMIT) knownZones.add(value);
  return valid;
}

/** Exactly one of the two wire shapes, every part valid. */
export function isValidDue(value: unknown): value is Due {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const keys = Object.keys(value).sort().join(',');
  const record = value as Record<string, unknown>;
  if (keys === 'date') return isValidDueDate(record['date']);
  if (keys === 'at,zone')
    return isValidDueInstant(record['at']) && isValidTimeZone(record['zone']);
  return false;
}

export function isTimedDue(due: Due): due is TimedDue {
  return 'at' in due;
}

/** Null-safe value comparison (absent equals absent), like `pricesEqual`. */
export function duesEqual(
  a: Due | null | undefined,
  b: Due | null | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  if (isTimedDue(a) || isTimedDue(b))
    return isTimedDue(a) && isTimedDue(b) && a.at === b.at && a.zone === b.zone;
  return a.date === b.date;
}

// --- Day arithmetic ---------------------------------------------------------

/** `YYYY-MM-DD` plus whole days (integer arithmetic, any sign). */
export function addDays(date: string, days: number): string {
  const parts = splitDate(date);
  if (!parts) throw new RangeError('Invalid date');
  return formatYmd(civilFromDays(daysFromCivil(parts) + days));
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(date: string): number {
  const parts = splitDate(date);
  if (!parts) throw new RangeError('Invalid date');
  return (((daysFromCivil(parts) + 4) % 7) + 7) % 7;
}

// --- Zone conversion ----------------------------------------------------------

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// Keyed by zones that passed `isValidTimeZone` only, so it stays bounded.
const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
function zoneFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = zoneFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zoneFormatters.set(zone, formatter);
  }
  return formatter;
}

/** The zone's wall clock at `epochMs`, as if it were a UTC timestamp. */
function wallClock(epochMs: number, zone: string): number {
  const values: Record<string, number> = {};
  for (const part of zoneFormatter(zone).formatToParts(epochMs))
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  // Every part is present for this formatter; NaN would surface loudly.
  const part = (type: string): number => values[type] ?? Number.NaN;
  return Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour') % 24,
    part('minute'),
    part('second'),
  );
}
const offsetAt = (epochMs: number, zone: string): number =>
  wallClock(epochMs, zone) - epochMs;

function formatInstant(epochMs: number): string {
  const days = Math.floor(epochMs / DAY);
  const minutes = Math.floor((epochMs - days * DAY) / MINUTE);
  return `${formatYmd(civilFromDays(days))}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00Z`;
}

const TIME_SHAPE = /^([01][0-9]|2[0-3]):([0-5][0-9])$/u;

/**
 * Local wall time `date` + `time` (`HH:MM`) in `zone` → UTC instant
 * `YYYY-MM-DDTHH:MM:00Z`. A time that does not exist (spring-forward gap)
 * resolves forward like `Date` does (02:30 → 03:30); an ambiguous time
 * (fall-back) takes the earlier offset, i.e. the earlier instant. Null for
 * invalid input or a result outside 2000–2099 UTC.
 */
export function zonedLocalToUtc(
  date: string,
  time: string,
  zone: string,
): string | null {
  const parts = splitDate(date);
  const clock = TIME_SHAPE.exec(time);
  if (!parts || !isValidYmd(parts) || !clock || !isValidTimeZone(zone))
    return null;
  const local =
    daysFromCivil(parts) * DAY +
    (Number(clock[1]) * 60 + Number(clock[2])) * MINUTE;
  // Offsets a day before and after cover any single transition nearby.
  const before = offsetAt(local - DAY, zone);
  const after = offsetAt(local + DAY, zone);
  const matches = [before, after]
    .map((offset) => local - offset)
    .filter((epochMs) => wallClock(epochMs, zone) === local)
    .sort((a, b) => a - b);
  // Gap: the pre-transition offset moves the wall time forward.
  const epochMs = matches[0] ?? local - before;
  const at = formatInstant(epochMs);
  return isValidDueInstant(at) ? at : null;
}

/** UTC instant → wall date, time and weekday in `zone`. */
export function utcToZonedLocal(at: string, zone: string): ZonedLocal | null {
  if (!isValidDueInstant(at) || !isValidTimeZone(zone)) return null;
  const match = INSTANT_SHAPE.exec(at)!;
  const epochMs = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
  const wall = wallClock(epochMs, zone);
  const days = Math.floor(wall / DAY);
  const minutes = Math.floor((wall - days * DAY) / MINUTE);
  const date = formatYmd(civilFromDays(days));
  return {
    date,
    time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
    weekday: weekdayOf(date),
  };
}

// --- Parsing what a person types (web editor) ---------------------------

export type DueInputError = 'format' | 'invalid' | 'range';
export type DueDateParseResult =
  | {
      readonly ok: true;
      readonly date: string;
      /** False when the year was left out (next occurrence chosen). */
      readonly explicitYear: boolean;
    }
  | { readonly ok: false; readonly error: DueInputError | 'empty' };
export type DueTimeParseResult =
  | { readonly ok: true; readonly time: string }
  | { readonly ok: false; readonly error: DueInputError | 'empty' };

const SEPARATED_DATE_DE =
  /^(\d{1,2})[.,/-](\d{1,2})(?:[.,/-](\d{2}|\d{4})?)?$/u;
// #353 / ADR-39 §5 Nachtrag: English field input is britisch (day first,
// never swapped) and only accepts `/` and `.` as separators (no `,`/`-`,
// which read as decimal/thousands marks in English).
const SEPARATED_DATE_EN = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{2}|\d{4})?)?$/u;
const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u;

function dateResult(ymd: Ymd, explicitYear: boolean): DueDateParseResult {
  if (ymd.month < 1 || ymd.month > 12 || ymd.day < 1 || ymd.day > 31)
    return { ok: false, error: 'invalid' };
  if (ymd.year < DUE_YEAR_MIN || ymd.year > DUE_YEAR_MAX)
    return { ok: false, error: 'range' };
  if (ymd.day > daysInMonth(ymd.year, ymd.month))
    return { ok: false, error: 'invalid' };
  return { ok: true, date: formatYmd(ymd), explicitYear };
}

/** Year-less day/month: the next occurrence on or after `today`. */
function nextOccurrence(
  day: number,
  month: number,
  today: string,
): DueDateParseResult {
  if (month < 1 || month > 12 || day < 1 || day > 31)
    return { ok: false, error: 'invalid' };
  const start = splitDate(today);
  if (!start) return { ok: false, error: 'format' };
  // 29.02. may need up to eight years (century rule); others one.
  for (let year = start.year; year <= start.year + 8; year++) {
    const candidate = { year, month, day };
    if (day > daysInMonth(year, month)) continue;
    if (formatYmd(candidate) >= today) return dateResult(candidate, false);
  }
  return { ok: false, error: 'invalid' };
}

/**
 * `17.11.2026`, `17.11.26`, `17.11.` / `17.11` (next occurrence from
 * `today`), separators `.`, `,`, `/`, `-`; digits only `1711` (DDMM),
 * `171126` (DDMMYY), `17112026` (DDMMYYYY); ISO `2026-11-17`. Two-digit
 * years are 20YY. Day/month order is always day-first, both languages
 * (`language: 'en'` is britisch, ADR-39 §5 Nachtrag #353): the only
 * difference is that English only accepts `/` and `.` as separators
 * (`,`/`-` stay rejected, `11/20` is a format error since month 20 does
 * not exist – never swapped, unlike the free-text detection in
 * `due-text.ts`).
 */
export function parseDueDateInput(
  raw: string,
  today: string,
  language: Language = 'de',
): DueDateParseResult {
  const text = raw.trim();
  if (text === '') return { ok: false, error: 'empty' };
  const iso = ISO_DATE.exec(text);
  if (iso)
    return dateResult(
      { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) },
      true,
    );
  let day: number;
  let month: number;
  let year: string | undefined;
  const separated = (
    language === 'en' ? SEPARATED_DATE_EN : SEPARATED_DATE_DE
  ).exec(text);
  if (separated) {
    day = Number(separated[1]);
    month = Number(separated[2]);
    year = separated[3];
  } else if (/^\d+$/u.test(text) && [4, 6, 8].includes(text.length)) {
    day = Number(text.slice(0, 2));
    month = Number(text.slice(2, 4));
    year = text.length > 4 ? text.slice(4) : undefined;
  } else return { ok: false, error: 'format' };
  if (year === undefined) return nextOccurrence(day, month, today);
  const fullYear = year.length === 2 ? 2000 + Number(year) : Number(year);
  return dateResult({ year: fullYear, month, day }, true);
}

/**
 * `14:30`, `14.30`, `14,30`, `1430`, `14` (14:00), `9` (09:00), `930`
 * (09:30), `9:30`, `9.30`; an optional trailing `Uhr` is ignored.
 * `language: 'en'` (#353) additionally accepts `3pm`, `3 pm`, `3:30pm`,
 * `3:30 pm`, a leading `at ` connector (`at 3:30 pm`), `noon` (12:00) and
 * `midnight` (00:00); `12am` = 00:00, `12pm` = 12:00 (standard 12-hour
 * clock quirk). Plain 24-hour input (`15:00`) still works in English.
 */
export function parseDueTimeInput(
  raw: string,
  language: Language = 'de',
): DueTimeParseResult {
  let text = raw
    .trim()
    .replace(/\s*uhr$/iu, '')
    .trim();
  if (language === 'en') {
    text = text.replace(/^at\s+/iu, '').trim();
    const lower = text.toLowerCase();
    if (lower === 'noon') return { ok: true, time: '12:00' };
    if (lower === 'midnight') return { ok: true, time: '00:00' };
    const ampm = /^(\d{1,2})(?:[:.](\d{2}))?[^\S\r\n]*([ap])\.?m\.?$/iu.exec(
      text,
    );
    if (ampm) {
      const minute = ampm[2] === undefined ? 0 : Number(ampm[2]);
      const rawHour = Number(ampm[1]);
      if (rawHour < 1 || rawHour > 12 || minute > 59)
        return { ok: false, error: 'invalid' };
      const isPm = ampm[3]!.toLowerCase() === 'p';
      const hour =
        rawHour === 12 ? (isPm ? 12 : 0) : isPm ? rawHour + 12 : rawHour;
      return { ok: true, time: `${pad(hour)}:${pad(minute)}` };
    }
  }
  if (text === '') return { ok: false, error: 'empty' };
  let hour: number;
  let minute: number;
  const separated = /^(\d{1,2})[:.,](\d{2})$/u.exec(text);
  if (separated) {
    hour = Number(separated[1]);
    minute = Number(separated[2]);
  } else if (/^\d{1,4}$/u.test(text)) {
    const split = text.length <= 2 ? text.length : text.length - 2;
    hour = Number(text.slice(0, split));
    minute = split === text.length ? 0 : Number(text.slice(split));
  } else return { ok: false, error: 'format' };
  if (hour > 23 || minute > 59) return { ok: false, error: 'invalid' };
  return { ok: true, time: `${pad(hour)}:${pad(minute)}` };
}

// --- Display (de-DE default, en-GB when `language` is 'en') --------------

export const WEEKDAYS_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
export const WEEKDAYS_LONG = [
  'Sonntag',
  'Montag',
  'Dienstag',
  'Mittwoch',
  'Donnerstag',
  'Freitag',
  'Samstag',
];
export const MONTHS_LONG = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

/** #352 / ADR-39 §5: English weekday/month names (en-GB conventions). */
export const WEEKDAYS_SHORT_EN = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
];
export const WEEKDAYS_LONG_EN = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
export const MONTHS_LONG_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** `17.11.2026` (de) / `17/11/2026` (en, en-GB day/month/year order). */
export function formatDueDateInput(
  date: string,
  language: Language = 'de',
): string {
  const parts = splitDate(date);
  if (!parts) return '';
  return language === 'en'
    ? `${pad(parts.day)}/${pad(parts.month)}/${pad(parts.year, 4)}`
    : `${pad(parts.day)}.${pad(parts.month)}.${pad(parts.year, 4)}`;
}

/** `Mittwoch, 17.11.2027` / `Friday, 20 November 2027`. */
export function formatDueDateLong(
  date: string,
  language: Language = 'de',
): string {
  if (language === 'en') {
    const parts = splitDate(date);
    if (!parts) return '';
    return `${WEEKDAYS_LONG_EN[weekdayOf(date)]}, ${parts.day} ${MONTHS_LONG_EN[parts.month - 1]} ${parts.year}`;
  }
  return `${WEEKDAYS_LONG[weekdayOf(date)]}, ${formatDueDateInput(date)}`;
}

/**
 * `Dienstag, 17. November` (+ ` 2027` when `withYear`) / `Tuesday, 17
 * November` (+ ` 2027`) for screen readers.
 */
export function formatDueDateSpoken(
  date: string,
  withYear: boolean,
  language: Language = 'de',
): string {
  const parts = splitDate(date);
  if (!parts) return '';
  if (language === 'en')
    return `${WEEKDAYS_LONG_EN[weekdayOf(date)]}, ${parts.day} ${MONTHS_LONG_EN[parts.month - 1]}${withYear ? ` ${parts.year}` : ''}`;
  return `${WEEKDAYS_LONG[weekdayOf(date)]}, ${parts.day}. ${MONTHS_LONG[parts.month - 1]}${withYear ? ` ${parts.year}` : ''}`;
}

/** `Di 17.11.` (+ year) / `Fri 20 Nov` (+ year, no trailing dot). */
export function formatDueDateShort(
  date: string,
  withYear: boolean,
  language: Language = 'de',
): string {
  const parts = splitDate(date);
  if (!parts) return '';
  if (language === 'en')
    return `${WEEKDAYS_SHORT_EN[weekdayOf(date)]} ${parts.day} ${MONTHS_LONG_EN[parts.month - 1]!.slice(0, 3)}${withYear ? ` ${parts.year}` : ''}`;
  return `${WEEKDAYS_SHORT[weekdayOf(date)]} ${pad(parts.day)}.${pad(parts.month)}.${withYear ? parts.year : ''}`;
}
