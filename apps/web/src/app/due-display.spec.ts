import { describe, expect, it } from 'vitest';
import { zonedLocalToUtc, type Due } from '@dream-stream/contracts';
import { contrastRatio, oklchToLinearSrgb, relativeLuminance } from './accent';
import {
  clockAt,
  dueBadge,
  dueOriginal,
  dueResolvedText,
  isDueOverdue,
  msUntilNextTick,
  needsMinuteTicks,
  zoneTimeLabel,
  type DueClockValue,
} from './due-display';

/** #125 (ADR-32 §6, E3 = A): badge labels, overdue and relabel timing. */

const BERLIN = 'Europe/Berlin';
/** A device clock showing `today` `time` in `zone` (Berlin by default). */
const clock = (
  today: string,
  time = '10:00',
  zone = BERLIN,
): DueClockValue => ({
  today,
  nowMinute: Date.parse(zonedLocalToUtc(today, time, zone)!),
});
const NEW_YORK = 'America/New_York';
const day = (date: string): Due => ({ date });

describe('clock from local getters', () => {
  it('builds today and the current minute from local parts, zero padded', () => {
    expect(clockAt(new Date(2026, 0, 5, 7, 3, 59, 999))).toEqual({
      today: '2026-01-05',
      nowMinute: new Date(2026, 0, 5, 7, 3).getTime(),
    });
  });

  it('waits until the next local midnight, or the next minute when asked', () => {
    const now = new Date(2026, 10, 16, 23, 59, 30, 500);
    expect(msUntilNextTick(now, false)).toBe(29_500);
    expect(msUntilNextTick(now, true)).toBe(29_500);
    const morning = new Date(2026, 10, 16, 8, 0, 0, 0);
    expect(msUntilNextTick(morning, true)).toBe(60_000);
    expect(msUntilNextTick(morning, false)).toBe(16 * 3_600_000);
  });
});

describe('badge labels', () => {
  const today = clock('2026-11-16');
  it.each([
    ['2026-11-16', 'Heute', 'Fällig heute'],
    ['2026-11-17', 'Morgen', 'Fällig morgen'],
    ['2026-11-18', 'Mi 18.11.', 'Fällig Mittwoch, 18. November'],
    ['2026-11-15', 'So 15.11.', 'Überfällig, fällig Sonntag, 15. November'],
    ['2027-11-17', 'Mi 17.11.2027', 'Fällig Mittwoch, 17. November 2027'],
    ['2026-12-31', 'Do 31.12.', 'Fällig Donnerstag, 31. Dezember'],
  ])('date-only %s → %s', (date, label, spoken) => {
    const badge = dueBadge(day(date), false, today, BERLIN);
    expect(badge.label).toBe(label);
    expect(badge.spoken).toBe(spoken);
    expect(badge.timed).toBe(false);
    expect(badge.original).toBeNull();
  });

  it('shows the local time of a timed due, with Heute/Morgen', () => {
    const at = (iso: string): Due => ({ at: iso, zone: BERLIN });
    expect(dueBadge(at('2026-11-16T13:30:00Z'), false, today, BERLIN)).toEqual({
      label: 'Heute 14:30',
      spoken: 'Fällig heute, 14:30 Uhr',
      overdue: false,
      timed: true,
      original: null,
    });
    expect(
      dueBadge(at('2026-11-17T08:05:00Z'), false, today, BERLIN).label,
    ).toBe('Morgen 09:05');
    expect(
      dueBadge(at('2026-11-24T13:30:00Z'), false, today, BERLIN).label,
    ).toBe('Di 24.11. 14:30');
  });

  it('switches Morgen to Heute when the local day rolls over', () => {
    const due = day('2026-11-17');
    expect(
      dueBadge(due, false, clock('2026-11-16', '23:59'), BERLIN).label,
    ).toBe('Morgen');
    expect(
      dueBadge(due, false, clock('2026-11-17', '00:00'), BERLIN).label,
    ).toBe('Heute');
    expect(
      dueBadge(due, false, clock('2026-11-18', '00:00'), BERLIN).overdue,
    ).toBe(true);
  });
});

describe('overdue', () => {
  it('date-only: from the next local day on, never for checked items', () => {
    expect(
      isDueOverdue(
        day('2026-11-16'),
        false,
        clock('2026-11-16', '23:59'),
        BERLIN,
      ),
    ).toBe(false);
    expect(
      isDueOverdue(
        day('2026-11-16'),
        false,
        clock('2026-11-17', '00:00'),
        BERLIN,
      ),
    ).toBe(true);
    expect(
      isDueOverdue(
        day('2026-11-16'),
        true,
        clock('2026-11-17', '00:00'),
        BERLIN,
      ),
    ).toBe(false);
  });

  it('timed: not at its minute, overdue one minute later', () => {
    const due: Due = { at: '2026-11-16T13:30:00Z', zone: BERLIN };
    expect(isDueOverdue(due, false, clock('2026-11-16', '14:30'), BERLIN)).toBe(
      false,
    );
    expect(isDueOverdue(due, false, clock('2026-11-16', '14:31'), BERLIN)).toBe(
      true,
    );
    const badge = dueBadge(due, false, clock('2026-11-16', '14:31'), BERLIN);
    expect(badge.spoken).toBe('Überfällig, fällig heute, 14:30 Uhr');
  });
});

describe('overdue across the fall-back hour (Europe/Berlin, 25.10.2026)', () => {
  // 02:00–02:59 happens twice: first in CEST (00:xxZ), then in CET (01:xxZ).
  const second: Due = { at: '2026-10-25T01:30:00Z', zone: BERLIN };
  const at = (iso: string): DueClockValue => ({
    today: '2026-10-25',
    nowMinute: Date.parse(iso),
  });
  it('is not overdue during the first 02:45, before its own second 02:30', () => {
    expect(
      isDueOverdue(second, false, at('2026-10-25T00:45:00Z'), BERLIN),
    ).toBe(false);
  });
  it('is overdue from the minute after its instant on', () => {
    expect(
      isDueOverdue(second, false, at('2026-10-25T01:30:00Z'), BERLIN),
    ).toBe(false);
    expect(
      isDueOverdue(second, false, at('2026-10-25T01:31:00Z'), BERLIN),
    ).toBe(true);
  });
});

describe('two zones (E1 = B)', () => {
  const due: Due = { at: '2026-11-17T13:30:00Z', zone: BERLIN };
  it('shows the device time and names the original local time in human form', () => {
    const badge = dueBadge(due, false, clock('2026-11-10'), NEW_YORK);
    expect(badge.label).toBe('Di 17.11. 08:30');
    expect(badge.original).toBe('14:30 Uhr Berlin-Zeit');
    expect(badge.spoken).toBe(
      'Fällig Dienstag, 17. November, 08:30 Uhr, 14:30 Uhr Berlin-Zeit',
    );
  });

  it('names the other day too when the original zone is on another day', () => {
    const kiritimati: Due = {
      at: '2026-11-17T13:30:00Z',
      zone: 'Pacific/Kiritimati',
    };
    const badge = dueBadge(kiritimati, false, clock('2026-11-10'), BERLIN);
    expect(badge.original).toBe('Mi 18.11. 03:30 Uhr Kiritimati-Zeit');
    expect(badge.spoken).toBe(
      'Fällig Dienstag, 17. November, 14:30 Uhr, Mittwoch, 18. November, 03:30 Uhr Kiritimati-Zeit',
    );
  });

  it('adds nothing in the stored zone itself', () => {
    expect(
      dueBadge(due, false, clock('2026-11-16'), BERLIN).original,
    ).toBeNull();
  });

  it('can move the day: 02:30 UTC is the previous evening in New York', () => {
    const late: Due = { at: '2026-11-17T02:30:00Z', zone: 'UTC' };
    expect(dueBadge(late, false, clock('2026-11-16'), NEW_YORK).label).toBe(
      'Heute 21:30',
    );
    expect(dueBadge(late, false, clock('2026-11-16'), NEW_YORK).original).toBe(
      'Di 17.11. 02:30 Uhr UTC',
    );
  });

  it('builds the zone name from the last IANA segment, `_` as space', () => {
    expect(zoneTimeLabel('Europe/Berlin')).toBe('Berlin-Zeit');
    expect(zoneTimeLabel('America/New_York')).toBe('New York-Zeit');
    expect(zoneTimeLabel('America/Argentina/Buenos_Aires')).toBe(
      'Buenos Aires-Zeit',
    );
    expect(zoneTimeLabel('UTC')).toBe('UTC');
  });

  it('gives editor preview and details the full value plus the original zone', () => {
    expect(dueResolvedText(due, NEW_YORK)).toBe(
      'Dienstag, 17.11.2026, 08:30 Uhr, 14:30 Uhr Berlin-Zeit',
    );
    expect(dueResolvedText(due, BERLIN)).toBe(
      'Dienstag, 17.11.2026, 14:30 Uhr',
    );
    expect(dueResolvedText(day('2026-11-17'), NEW_YORK)).toBe(
      'Dienstag, 17.11.2026',
    );
    expect(dueOriginal(due, BERLIN)).toBeNull();
  });
});

describe('minute ticks', () => {
  it('only for an open timed due of today', () => {
    const today = clock('2026-11-16');
    const timedToday: Due = { at: '2026-11-16T13:30:00Z', zone: BERLIN };
    const timedTomorrow: Due = { at: '2026-11-17T13:30:00Z', zone: BERLIN };
    expect(
      needsMinuteTicks([{ due: timedToday, checked: false }], today, BERLIN),
    ).toBe(true);
    expect(
      needsMinuteTicks([{ due: timedToday, checked: true }], today, BERLIN),
    ).toBe(false);
    expect(
      needsMinuteTicks([{ due: timedTomorrow, checked: false }], today, BERLIN),
    ).toBe(false);
    expect(
      needsMinuteTicks(
        [{ due: day('2026-11-16'), checked: false }],
        today,
        BERLIN,
      ),
    ).toBe(false);
  });
});

it('keeps the overdue badge (danger on danger-soft) at 4.5:1 or more', () => {
  // --danger: oklch(50% 0.17 25), --danger-soft: oklch(96% 0.025 25).
  const ink = relativeLuminance(oklchToLinearSrgb(0.5, 0.17, 25));
  const background = relativeLuminance(oklchToLinearSrgb(0.96, 0.025, 25));
  expect(contrastRatio(ink, background)).toBeGreaterThanOrEqual(4.5);
});
