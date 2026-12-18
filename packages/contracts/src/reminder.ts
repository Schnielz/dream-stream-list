/**
 * Entry reminders (#262, ADR-33): a span before an item's due date, either
 * shared (`content.remind`, part of the content like `due`) or personal (own
 * route, visible to its owner only). No DOM, no I/O; server, web app and MCP
 * server import exactly these functions.
 */
import type { Language } from './language.js';
import {
  addDays,
  formatDueDateShort,
  isTimedDue,
  isValidDueInstant,
  isValidTimeZone,
  utcToZonedLocal,
  zonedLocalToUtc,
  type Due,
} from './due.js';

export const REMINDER_UNITS = ['minutes', 'hours', 'days'] as const;
export type ReminderUnit = (typeof REMINDER_UNITS)[number];

/**
 * ADR-33 §1: minutes 0–999 (0 = at the due time, the only spelling of it),
 * hours 1–999, days 1–365, whole numbers. Mirrored by the schema 9 CHECKs.
 */
export const REMINDER_BOUNDS: Readonly<
  Record<ReminderUnit, { readonly min: number; readonly max: number }>
> = {
  minutes: { min: 0, max: 999 },
  hours: { min: 1, max: 999 },
  days: { min: 1, max: 365 },
};

/** Calendar-day dues fire at this wall time in the reminder's zone. */
export const REMINDER_DATE_ONLY_TIME = '09:00';
/** ADR-33 §3: at most this many personal reminders per account. */
export const PERSONAL_REMINDER_LIMIT = 1000;

export interface RemindBefore {
  readonly value: number;
  readonly unit: ReminderUnit;
}
/** Wire shape of `content.remind` and of a personal reminder's value. */
export interface Remind {
  readonly before: RemindBefore;
  /** IANA zone of the device that set it (reference zone of a `{ date }`). */
  readonly zone: string;
}

export function isReminderUnit(value: unknown): value is ReminderUnit {
  return (
    typeof value === 'string' &&
    (REMINDER_UNITS as readonly string[]).includes(value)
  );
}

export function isValidRemindBefore(value: unknown): value is RemindBefore {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'unit,value') return false;
  const { unit, value: amount } = record;
  if (!isReminderUnit(unit)) return false;
  const bounds = REMINDER_BOUNDS[unit];
  return (
    typeof amount === 'number' &&
    Number.isInteger(amount) &&
    amount >= bounds.min &&
    amount <= bounds.max
  );
}

/** Schema shape plus a zone this runtime knows (unknown zone → 400). */
export function isValidRemind(value: unknown): value is Remind {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(',') !== 'before,zone') return false;
  return (
    isValidRemindBefore(record['before']) && isValidTimeZone(record['zone'])
  );
}

/** Null-safe value comparison incl. zone (absent equals absent). */
export function remindsEqual(
  a: Remind | null | undefined,
  b: Remind | null | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.before.value === b.before.value &&
    a.before.unit === b.before.unit &&
    a.zone === b.zone
  );
}

const MINUTE_MS = 60_000;
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):00Z$/u;

function instantToMs(at: string): number {
  const match = INSTANT.exec(at);
  if (!match) return Number.NaN;
  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
  );
}

function msToInstant(epochMs: number): string | null {
  if (!Number.isFinite(epochMs)) return null;
  const iso = new Date(epochMs).toISOString();
  // `YYYY-MM-DDTHH:MM:00.000Z` → `YYYY-MM-DDTHH:MM:00Z`; outside 2000–2099
  // (or a non-zero second, impossible here) is no instant of the contract.
  const at = `${iso.slice(0, 16)}:00Z`;
  return iso.slice(16, 23) === ':00.000' && isValidDueInstant(at) ? at : null;
}

/**
 * ADR-33 §2: when a reminder `before` the due fires, as a UTC instant
 * `YYYY-MM-DDTHH:MM:00Z`, or null (invalid input, unknown zone, result
 * outside 2000–2099).
 *
 * - `{ at, zone }`: the reference is exactly the UTC instant `at`, its zone
 *   `due.zone` (`zone` is carried along only).
 * - `{ date }`: the reference is 09:00 on that day in `zone` (the zone of
 *   the device that set the reminder; no silent default here).
 * - Minutes and hours are absolute durations subtracted on the UTC instant;
 *   days are calendar days in the reference zone at the same wall time.
 */
export function reminderFireAt(
  due: Due,
  before: RemindBefore,
  zone: string,
): string | null {
  if (!isValidRemindBefore(before)) return null;
  const timed = isTimedDue(due);
  const referenceZone = timed ? due.zone : zone;
  if (!isValidTimeZone(referenceZone)) return null;
  if (before.unit === 'days') {
    if (timed) {
      const local = utcToZonedLocal(due.at, referenceZone);
      if (!local) return null;
      return zonedLocalToUtc(
        addDays(local.date, -before.value),
        local.time,
        referenceZone,
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(due.date)) return null;
    return zonedLocalToUtc(
      addDays(due.date, -before.value),
      REMINDER_DATE_ONLY_TIME,
      referenceZone,
    );
  }
  const base = timed
    ? due.at
    : zonedLocalToUtc(due.date, REMINDER_DATE_ONLY_TIME, referenceZone);
  if (base === null || !isValidDueInstant(base)) return null;
  const minutes = before.unit === 'hours' ? before.value * 60 : before.value;
  return msToInstant(instantToMs(base) - minutes * MINUTE_MS);
}

// --- Display (de-DE default, en when `language` is 'en') -------------------

const UNIT_WORDS: Record<ReminderUnit, readonly [string, string]> = {
  minutes: ['Minute', 'Minuten'],
  hours: ['Stunde', 'Stunden'],
  days: ['Tag', 'Tage'],
};
const UNIT_WORDS_EN: Record<ReminderUnit, readonly [string, string]> = {
  minutes: ['minute', 'minutes'],
  hours: ['hour', 'hours'],
  days: ['day', 'days'],
};

/** `1 Stunde`, `30 Minuten`, `2 Tage` / `1 hour`, `30 minutes`, `2 days`. */
export function formatRemindSpan(
  before: RemindBefore,
  language: Language = 'de',
): string {
  const [one, many] =
    language === 'en' ? UNIT_WORDS_EN[before.unit] : UNIT_WORDS[before.unit];
  return `${before.value} ${before.value === 1 ? one : many}`;
}

/** `1 Stunde vorher`, `zur Fälligkeit` (0 min) / `1 hour before`, `at due time`. */
export function formatRemindBefore(
  before: RemindBefore,
  language: Language = 'de',
): string {
  if (before.unit === 'minutes' && before.value === 0)
    return language === 'en' ? 'at due time' : 'zur Fälligkeit';
  return language === 'en'
    ? `${formatRemindSpan(before, language)} before`
    : `${formatRemindSpan(before)} vorher`;
}

/** `Sa 28.03., 10:00 Uhr` / `Fri 20 Nov, 14:30` – an instant's wall time. */
export function formatFireAt(
  at: string,
  zone: string,
  language: Language = 'de',
): string | null {
  const local = utcToZonedLocal(at, zone);
  if (!local) return null;
  return language === 'en'
    ? `${formatDueDateShort(local.date, false, 'en')}, ${local.time}`
    : `${formatDueDateShort(local.date, false)}, ${local.time} Uhr`;
}

/**
 * `Fr 20.11.` or `Fr 20.11., 14:30 Uhr` / `Fri 20 Nov` or `Fri 20 Nov, 14:30`
 * – a due as shown in a notification on a device in `zone` (calendar days
 * carry no zone).
 */
export function formatDueForZone(
  due: Due,
  zone: string,
  language: Language = 'de',
): string {
  if (!isTimedDue(due)) return formatDueDateShort(due.date, false, language);
  return (
    formatFireAt(due.at, zone, language) ??
    formatFireAt(due.at, due.zone, language) ??
    ''
  );
}
