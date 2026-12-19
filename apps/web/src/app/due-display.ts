import {
  addDays,
  canonicalTimeZone,
  formatDueDateLong,
  formatDueDateShort,
  formatDueDateSpoken,
  isTimedDue,
  isValidTimeZone,
  utcToZonedLocal,
  type Due,
  type Language,
} from '@dream-stream/contracts';

/**
 * #125 (ADR-32 §6, E3 = A): what the due badge shows, built only from parts.
 * Stored values never go through `new Date(…)`/`Date.parse`; "today" comes
 * from the device's local getters.
 */

/**
 * Local day of the device (`YYYY-MM-DD`, from local getters) and the current
 * instant rounded down to the minute (epoch ms; overdue compares instants).
 */
export interface DueClockValue {
  readonly today: string;
  readonly nowMinute: number;
}

const MINUTE_MS = 60_000;

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

export function clockAt(now: Date): DueClockValue {
  return {
    today: `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    nowMinute: Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS,
  };
}

export const sameClock = (a: DueClockValue, b: DueClockValue): boolean =>
  a.today === b.today && a.nowMinute === b.nowMinute;

/**
 * Milliseconds until the next relabel: the next local midnight, or the next
 * minute while a timed due of today is visible. Local getters only, so a DST
 * day (23/25 h) still ends at its real midnight.
 */
export function msUntilNextTick(now: Date, minutePrecision: boolean): number {
  const next = new Date(now.getTime());
  if (minutePrecision) next.setSeconds(60, 0);
  else next.setHours(24, 0, 0, 0);
  return Math.max(1, next.getTime() - now.getTime());
}

/**
 * The device zone timed dues are entered and shown in, in the canonical
 * spelling the server accepts ('UTC' if unknown).
 */
export function deviceTimeZone(): string {
  const zone = canonicalTimeZone(
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  return zone !== null && isValidTimeZone(zone) ? zone : 'UTC';
}

/**
 * Readable name of a zone's local time (ADR-32 §6): the last part of the
 * IANA name with `_` as space plus „-Zeit“ (`Berlin-Zeit`,
 * `New York-Zeit`); `UTC` stays `UTC`.
 */
export function zoneTimeLabel(zone: string, language: Language = 'de'): string {
  if (zone === 'UTC') return 'UTC';
  const city = zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ');
  return language === 'en' ? `${city} time` : `${city}-Zeit`;
}

/**
 * Wall day and time of a timed due in the zone it was set in, when that
 * differs from what this device shows; null otherwise.
 */
export function dueOriginal(
  due: Due,
  zone: string,
  language: Language = 'de',
): {
  readonly date: string;
  readonly time: string;
  readonly sameDay: boolean;
  readonly place: string;
} | null {
  if (!isTimedDue(due) || due.zone === zone) return null;
  const here = dueLocal(due, zone);
  const there = dueLocal(due, due.zone);
  if (
    there.time === null ||
    (there.date === here.date && there.time === here.time)
  )
    return null;
  return {
    date: there.date,
    time: there.time,
    sameDay: there.date === here.date,
    place: zoneTimeLabel(due.zone, language),
  };
}

/**
 * Full value of a due on this device (`Dienstag, 17.11.2026, 08:30 Uhr` /
 * `Tuesday, 17/11/2026, 08:30`) and, when it was set in another zone, its
 * original wall time there (`…, 14:30 Uhr Berlin-Zeit` / `…, 14:30 Berlin
 * time`), for the editor preview and the details.
 */
export function dueResolvedText(
  due: Due,
  zone: string,
  language: Language = 'de',
): string {
  const { date, time } = dueLocal(due, zone);
  const here = `${formatDueDateLong(date, language)}${
    time ? (language === 'en' ? `, ${time}` : `, ${time} Uhr`) : ''
  }`;
  const there = dueOriginal(due, zone, language);
  if (!there) return here;
  const elsewhereDate = there.sameDay
    ? ''
    : `${formatDueDateLong(there.date, language)}, `;
  return language === 'en'
    ? `${here}, ${elsewhereDate}${there.time} ${there.place}`
    : `${here}, ${elsewhereDate}${there.time} Uhr ${there.place}`;
}

/** Wall day and time of a due on this device. */
export function dueLocal(
  due: Due,
  zone: string,
): { readonly date: string; readonly time: string | null } {
  if (!isTimedDue(due)) return { date: due.date, time: null };
  const local = utcToZonedLocal(due.at, zone);
  return local
    ? { date: local.date, time: local.time }
    : { date: due.at.slice(0, 10), time: due.at.slice(11, 16) };
}

export interface DueBadge {
  /** Visible text: `Heute`, `Morgen 14:30`, `Di 17.11.`, `Mi 17.11.2027 9:30`. */
  readonly label: string;
  /** Screen reader text including the state (`Überfällig, fällig …`). */
  readonly spoken: string;
  readonly overdue: boolean;
  readonly timed: boolean;
  /**
   * Wall time in the stored zone when it differs from the device's
   * (`14:30 Uhr Berlin-Zeit`, `Mi 18.11. 03:30 Uhr Kiritimati-Zeit`).
   */
  readonly original: string | null;
}

function dayWords(
  date: string,
  clock: DueClockValue,
  language: Language = 'de',
): { readonly short: string; readonly spoken: string } {
  if (date === clock.today)
    return language === 'en'
      ? { short: 'Today', spoken: 'today' }
      : { short: 'Heute', spoken: 'heute' };
  if (date === addDays(clock.today, 1))
    return language === 'en'
      ? { short: 'Tomorrow', spoken: 'tomorrow' }
      : { short: 'Morgen', spoken: 'morgen' };
  const otherYear = date.slice(0, 4) !== clock.today.slice(0, 4);
  return {
    short: formatDueDateShort(date, otherYear, language),
    spoken: formatDueDateSpoken(date, otherYear, language),
  };
}

export function isDueOverdue(
  due: Due,
  checked: boolean,
  clock: DueClockValue,
  zone: string,
): boolean {
  if (checked) return false;
  // Timed: compare instants (a `Z` instant may go through Date.parse), so
  // the repeated hour of a fall-back night is judged correctly. Date-only:
  // local day strings, never Date parsing (ADR-32 §6).
  if (isTimedDue(due)) return Date.parse(due.at) < clock.nowMinute;
  return dueLocal(due, zone).date < clock.today;
}

export function dueBadge(
  due: Due,
  checked: boolean,
  clock: DueClockValue,
  zone: string,
  language: Language = 'de',
): DueBadge {
  const { date, time } = dueLocal(due, zone);
  const words = dayWords(date, clock, language);
  const overdue = isDueOverdue(due, checked, clock, zone);
  const label = time ? `${words.short} ${time}` : words.short;
  let spoken =
    language === 'en'
      ? `due ${words.spoken}${time ? `, ${time}` : ''}`
      : `fällig ${words.spoken}${time ? `, ${time} Uhr` : ''}`;
  spoken = overdue
    ? `${language === 'en' ? 'Overdue' : 'Überfällig'}, ${spoken}`
    : `${spoken[0]!.toUpperCase()}${spoken.slice(1)}`;
  let original: string | null = null;
  const there = dueOriginal(due, zone, language);
  if (there) {
    const otherYear = there.date.slice(0, 4) !== clock.today.slice(0, 4);
    const elsewhereDate = there.sameDay
      ? ''
      : `${formatDueDateShort(there.date, otherYear, language)} `;
    const elsewhereSpoken = there.sameDay
      ? ''
      : `${formatDueDateSpoken(there.date, otherYear, language)}, `;
    original =
      language === 'en'
        ? `${elsewhereDate}${there.time} ${there.place}`
        : `${elsewhereDate}${there.time} Uhr ${there.place}`;
    spoken +=
      language === 'en'
        ? `, ${elsewhereSpoken}${there.time} ${there.place}`
        : `, ${elsewhereSpoken}${there.time} Uhr ${there.place}`;
  }
  return { label, spoken, overdue, timed: time !== null, original };
}

/** Whether a timed due of today needs the label to change at a minute. */
export function needsMinuteTicks(
  dues: readonly { readonly due: Due; readonly checked: boolean }[],
  clock: DueClockValue,
  zone: string,
): boolean {
  return dues.some(({ due, checked }) => {
    if (checked || !isTimedDue(due)) return false;
    return dueLocal(due, zone).date === clock.today;
  });
}
