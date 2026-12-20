import { Ajv } from 'ajv';
import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  dueSchema,
  duesEqual,
  entrySchema,
  formatDueDateInput,
  formatDueDateLong,
  formatDueDateShort,
  formatDueDateSpoken,
  isValidDue,
  isValidDueDate,
  isValidDueInstant,
  isValidTimeZone,
  canonicalTimeZone,
  timeZoneCacheSize,
  TIME_ZONE_CACHE_LIMIT,
  itemExtrasOf,
  onlineMutationRequestSchema,
  parseDueDateInput,
  parseDueTimeInput,
  utcToZonedLocal,
  weekdayOf,
  zonedLocalToUtc,
} from '@dream-stream/contracts';
import { contractExamples } from '@dream-stream/contracts/examples';

/** #125 / ADR-32 (E1 = B): due date contract and pure due functions. */

const ajv = new Ajv({ allErrors: true, strict: true });
const validDue = ajv.compile(dueSchema);
const validRequest = ajv.compile(onlineMutationRequestSchema);
const validEntry = ajv.compile(entrySchema);

const editWith = (content: Record<string, unknown>, type = 'item') => ({
  operationId: 'op-1',
  precondition: 'version-1',
  command: { kind: 'edit', entryId: 'entry-1', type, content },
});

describe('due wire shapes', () => {
  it.each([
    [{ date: '2026-11-17' }],
    [{ date: '2024-02-29' }],
    [{ at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' }],
    [{ at: '2099-12-31T23:59:00Z', zone: 'UTC' }],
    [{ at: '2026-01-01T00:00:00Z', zone: 'America/Port-au-Prince' }],
    [{ at: '2026-01-01T00:00:00Z', zone: 'Etc/GMT+5' }],
  ])('accepts %j in schema and isValidDue', (due) => {
    expect(validDue(due)).toBe(true);
    expect(Value.Check(dueSchema, due)).toBe(true);
    expect(isValidDue(due)).toBe(true);
  });

  it.each([
    ['null', null],
    ['empty object', {}],
    [
      'both shapes',
      { date: '2026-11-17', at: '2026-11-17T13:30:00Z', zone: 'UTC' },
    ],
    ['date plus zone', { date: '2026-11-17', zone: 'UTC' }],
    ['instant without zone', { at: '2026-11-17T13:30:00Z' }],
    ['zone without instant', { zone: 'UTC' }],
    ['extra field', { date: '2026-11-17', time: '14:30' }],
    ['date with time', { date: '2026-11-17T14:30' }],
    ['month 13', { date: '2026-13-01' }],
    ['year 1999', { date: '1999-12-31' }],
    ['year 2100', { date: '2100-01-01' }],
    ['short year', { date: '26-11-17' }],
    ['single digits', { date: '2026-1-7' }],
    ['seconds not 00', { at: '2026-11-17T13:30:15Z', zone: 'UTC' }],
    ['hour 24', { at: '2026-11-17T24:00:00Z', zone: 'UTC' }],
    ['milliseconds', { at: '2026-11-17T13:30:00.000Z', zone: 'UTC' }],
    ['offset instead of Z', { at: '2026-11-17T13:30:00+01:00', zone: 'UTC' }],
    ['no seconds', { at: '2026-11-17T13:30Z', zone: 'UTC' }],
    ['empty zone', { at: '2026-11-17T13:30:00Z', zone: '' }],
    ['zone with space', { at: '2026-11-17T13:30:00Z', zone: 'Europe/Ber lin' }],
    ['zone too long', { at: '2026-11-17T13:30:00Z', zone: 'A'.repeat(65) }],
    ['numeric date', { date: 20261117 }],
  ])('rejects %s in schema and isValidDue', (_name, due) => {
    expect(validDue(due)).toBe(false);
    expect(isValidDue(due)).toBe(false);
  });

  it('lets the schema pass calendar errors that only isValidDue rejects (checked in the write path)', () => {
    for (const due of [
      { date: '2026-02-30' },
      { date: '2025-02-29' },
      { at: '2026-02-30T10:00:00Z', zone: 'UTC' },
      { at: '2026-11-17T10:00:00Z', zone: 'Mars/Base' },
    ]) {
      expect(validDue(due)).toBe(true);
      expect(isValidDue(due)).toBe(false);
    }
  });

  it('puts due on item content only, never on headings', () => {
    const due = { date: '2026-11-17' };
    expect(validRequest(editWith({ text: 'x', checked: false, due }))).toBe(
      true,
    );
    expect(validRequest(editWith({ text: 'x', due }, 'heading'))).toBe(false);
    expect(
      validEntry({
        entryId: 'e',
        streamId: 's',
        type: 'heading',
        createdAt: '2026',
        content: { text: 'x', due },
      }),
    ).toBe(false);
    expect(
      validRequest(editWith({ text: 'x', checked: false, due: null })),
    ).toBe(false);
  });

  it('documents due in the executable route examples', () => {
    const body = JSON.stringify([
      contractExamples['streams.mutate'].validRequest,
      contractExamples['streams.entries'].validResponse,
      contractExamples['agent.mutate'].validRequest,
    ]);
    expect(body).toContain('"due":{"date":"2026-11-17"}');
    expect(body).toContain(
      '"due":{"at":"2026-11-17T13:30:00Z","zone":"Europe/Berlin"}',
    );
  });
});

describe('isValidDueDate / isValidDueInstant / isValidTimeZone', () => {
  it.each([
    ['2024-02-29', true],
    ['2000-02-29', true],
    ['2025-02-29', false],
    ['2026-02-30', false],
    ['2026-04-31', false],
    ['2026-12-31', true],
    ['2026-00-10', false],
    ['1999-12-31', false],
    ['2100-01-01', false],
    ['2026-11-17 ', false],
  ])('date %s → %s', (value, expected) => {
    expect(isValidDueDate(value)).toBe(expected);
  });

  it.each([
    ['2026-11-17T14:30:00Z', true],
    ['2026-11-17T23:59:00Z', true],
    ['2026-11-17T24:00:00Z', false],
    ['2026-11-17T14:60:00Z', false],
    ['2026-11-17T14:30:01Z', false],
    ['2025-02-29T10:00:00Z', false],
    ['1999-12-31T23:00:00Z', false],
    ['2026-11-17T14:30Z', false],
  ])('instant %s → %s', (value, expected) => {
    expect(isValidDueInstant(value)).toBe(expected);
  });

  it('knows real IANA zones and UTC, rejects invented ones', () => {
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Mars/Base')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone('+01:00')).toBe(false);
    expect(isValidTimeZone(42)).toBe(false);
  });

  it.each([
    'europe/berlin',
    'EUROPE/BERLIN',
    'Europe/berlin',
    'utc',
    'asia/kolkata',
    'Asia/KOLKATA',
    'Europe/KYIV',
    'europe/kyiv',
    'Etc/utc',
    '+01',
    '+0100',
    '-05',
    '-05:00',
  ])(
    'accepts only the canonical IANA spelling, never a variant or offset: %s',
    (zone) => {
      expect(isValidTimeZone(zone)).toBe(false);
    },
  );

  it('accepts real IANA names the runtime links elsewhere (browsers differ)', () => {
    // ICU may resolve these to older ids; Firefox and Safari report them.
    for (const zone of [
      'Asia/Kolkata',
      'Europe/Kyiv',
      'America/Port-au-Prince',
      'Antarctica/McMurdo',
      'Etc/UTC',
      'Etc/GMT+1',
    ])
      expect(isValidTimeZone(zone), zone).toBe(true);
  });

  it('gives the runtime spelling of a zone for clients, none for offsets', () => {
    expect(canonicalTimeZone('europe/berlin')).toBe('Europe/Berlin');
    expect(canonicalTimeZone('Europe/Berlin')).toBe('Europe/Berlin');
    expect(canonicalTimeZone('UTC')).toBe('UTC');
    expect(canonicalTimeZone('+01')).toBeNull();
    expect(canonicalTimeZone('-0500')).toBeNull();
    expect(canonicalTimeZone('Mars/Base')).toBeNull();
    expect(canonicalTimeZone(7)).toBeNull();
  });

  it('caches only valid zones, and at most 512', () => {
    const before = timeZoneCacheSize();
    for (let i = 0; i < 2000; i++)
      expect(isValidTimeZone(`Mars/Base_${i}`)).toBe(false);
    expect(timeZoneCacheSize()).toBe(before);
    for (const zone of Intl.supportedValuesOf('timeZone'))
      isValidTimeZone(zone);
    expect(timeZoneCacheSize()).toBeLessThanOrEqual(TIME_ZONE_CACHE_LIMIT);
    // Still correct once the cache is full.
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('europe/berlin')).toBe(false);
  });
});

describe('zone conversion', () => {
  it('converts Berlin winter and summer wall time to UTC', () => {
    expect(zonedLocalToUtc('2026-11-17', '14:30', 'Europe/Berlin')).toBe(
      '2026-11-17T13:30:00Z',
    );
    expect(zonedLocalToUtc('2026-07-01', '09:00', 'Europe/Berlin')).toBe(
      '2026-07-01T07:00:00Z',
    );
    expect(zonedLocalToUtc('2026-11-17', '14:30', 'UTC')).toBe(
      '2026-11-17T14:30:00Z',
    );
    expect(zonedLocalToUtc('2026-11-17', '09:30', 'America/New_York')).toBe(
      '2026-11-17T14:30:00Z',
    );
    expect(zonedLocalToUtc('2026-11-17', '09:30', 'Asia/Kolkata')).toBe(
      '2026-11-17T04:00:00Z',
    );
  });

  it('resolves the nonexistent DST gap time forward like Date (2027-03-28 02:30 Berlin → 03:30 CEST)', () => {
    const at = zonedLocalToUtc('2027-03-28', '02:30', 'Europe/Berlin');
    expect(at).toBe('2027-03-28T01:30:00Z');
    expect(utcToZonedLocal(at!, 'Europe/Berlin')).toEqual({
      date: '2027-03-28',
      time: '03:30',
      weekday: 0,
    });
  });

  it('takes the earlier offset for the ambiguous fall-back time (2026-10-25 02:30 Berlin → +02:00)', () => {
    expect(zonedLocalToUtc('2026-10-25', '02:30', 'Europe/Berlin')).toBe(
      '2026-10-25T00:30:00Z',
    );
    // Both instants show 02:30 locally; the later one is not chosen.
    expect(utcToZonedLocal('2026-10-25T01:30:00Z', 'Europe/Berlin')?.time).toBe(
      '02:30',
    );
  });

  it('crosses the day boundary between zones', () => {
    expect(utcToZonedLocal('2026-11-17T02:30:00Z', 'America/New_York')).toEqual(
      { date: '2026-11-16', time: '21:30', weekday: 1 },
    );
    expect(
      utcToZonedLocal('2026-11-17T23:30:00Z', 'Pacific/Kiritimati'),
    ).toEqual({ date: '2026-11-18', time: '13:30', weekday: 3 });
  });

  it('rejects invalid input and results outside 2000–2099', () => {
    expect(zonedLocalToUtc('2026-02-30', '10:00', 'Europe/Berlin')).toBeNull();
    expect(zonedLocalToUtc('2026-11-17', '24:00', 'Europe/Berlin')).toBeNull();
    expect(zonedLocalToUtc('2026-11-17', '14:30', 'Mars/Base')).toBeNull();
    expect(zonedLocalToUtc('2000-01-01', '00:30', 'Europe/Berlin')).toBeNull();
    expect(utcToZonedLocal('2026-11-17T14:30:01Z', 'UTC')).toBeNull();
  });

  it('round-trips every quarter hour around both Berlin transitions', () => {
    for (const date of ['2027-03-27', '2027-03-28', '2026-10-25', '2026-10-26'])
      for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
        const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
        const at = zonedLocalToUtc(date, time, 'Europe/Berlin')!;
        const back = utcToZonedLocal(at, 'Europe/Berlin')!;
        if (date === '2027-03-28' && time >= '02:00' && time < '03:00')
          expect(back.time > time).toBe(true);
        else expect(back).toMatchObject({ date, time });
      }
  });
});

describe('day arithmetic', () => {
  it('adds days across months, years and leap days', () => {
    expect(addDays('2026-11-16', 1)).toBe('2026-11-17');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('computes weekdays without Date parsing', () => {
    expect(weekdayOf('2026-11-17')).toBe(2); // Tuesday
    expect(weekdayOf('2000-01-01')).toBe(6); // Saturday
    expect(weekdayOf('2027-03-28')).toBe(0); // Sunday
  });
});

describe('parsing what a person types', () => {
  const today = '2026-11-16';
  it.each([
    ['17.11.2026', '2026-11-17', true],
    ['17.11.26', '2026-11-17', true],
    ['17.11.', '2026-11-17', false],
    ['17.11', '2026-11-17', false],
    ['1711', '2026-11-17', false],
    ['171126', '2026-11-17', true],
    ['17112026', '2026-11-17', true],
    ['2026-11-17', '2026-11-17', true],
    ['17/11/2026', '2026-11-17', true],
    ['17,11,26', '2026-11-17', true],
    ['17-11-2026', '2026-11-17', true],
    ['1.2.', '2027-02-01', false],
    ['16.11.', '2026-11-16', false],
    ['15.11.', '2027-11-15', false],
    [' 17.11.2026 ', '2026-11-17', true],
  ])('%s → %s', (raw, date, explicitYear) => {
    expect(parseDueDateInput(raw, today)).toEqual({
      ok: true,
      date,
      explicitYear,
    });
  });

  it('finds the next 29.02. that exists', () => {
    expect(parseDueDateInput('29.02.', today)).toEqual({
      ok: true,
      date: '2028-02-29',
      explicitYear: false,
    });
  });

  it.each([
    ['', 'empty'],
    ['31.02.2026', 'invalid'],
    ['29.02.2025', 'invalid'],
    ['30.02.', 'invalid'],
    ['32.01.2026', 'invalid'],
    ['17.13.2026', 'invalid'],
    ['17.11.1999', 'range'],
    ['17.11.2100', 'range'],
    ['morgen', 'format'],
    ['171', 'format'],
    ['17112', 'format'],
    ['17.11.202', 'format'],
  ])('%j → %s', (raw, error) => {
    expect(parseDueDateInput(raw, today)).toEqual({ ok: false, error });
  });

  it.each([
    ['14:30', '14:30'],
    ['14.30', '14:30'],
    ['14,30', '14:30'],
    ['1430', '14:30'],
    ['14', '14:00'],
    ['9', '09:00'],
    ['930', '09:30'],
    ['9:30', '09:30'],
    ['9.30', '09:30'],
    ['0', '00:00'],
    ['23:59', '23:59'],
    ['14 Uhr', '14:00'],
  ])('time %s → %s', (raw, time) => {
    expect(parseDueTimeInput(raw)).toEqual({ ok: true, time });
  });

  it.each([
    ['', 'empty'],
    ['24:00', 'invalid'],
    ['24', 'invalid'],
    ['25:61', 'invalid'],
    ['14:60', 'invalid'],
    ['14:3', 'format'],
    ['abc', 'format'],
    ['14:30:00', 'format'],
    ['12345', 'format'],
  ])('time %j → %s', (raw, error) => {
    expect(parseDueTimeInput(raw)).toEqual({ ok: false, error });
  });

  // #353 / ADR-39 §5 Nachtrag: English date/time field input, britisch.
  describe('English field input (#353)', () => {
    it.each([
      ['20/11', '2026-11-20', false],
      ['20/11/2026', '2026-11-20', true],
      ['20.11', '2026-11-20', false],
      ['20.11.2026', '2026-11-20', true],
      ['2026-11-20', '2026-11-20', true],
    ])('date %s → %s', (raw, date, explicitYear) => {
      expect(parseDueDateInput(raw, today, 'en')).toEqual({
        ok: true,
        date,
        explicitYear,
      });
    });

    it('never swaps day/month, unlike the free-text detection', () => {
      // Month 20 does not exist – britisch field input is always day-first.
      expect(parseDueDateInput('11/20', today, 'en')).toEqual({
        ok: false,
        error: 'invalid',
      });
    });

    it.each(['20,11,2026', '20-11-2026'])(
      'rejects the German separators %j',
      (raw) => {
        expect(parseDueDateInput(raw, today, 'en')).toEqual({
          ok: false,
          error: 'format',
        });
      },
    );

    it.each([
      ['3pm', '15:00'],
      ['3 pm', '15:00'],
      ['3:30pm', '15:30'],
      ['3:30 pm', '15:30'],
      ['at 3:30 pm', '15:30'],
      ['noon', '12:00'],
      ['NOON', '12:00'],
      ['midnight', '00:00'],
      ['12am', '00:00'],
      ['12pm', '12:00'],
      ['9am', '09:00'],
      ['15:00', '15:00'],
      ['14 Uhr', '14:00'],
    ])('time %s → %s', (raw, time) => {
      expect(parseDueTimeInput(raw, 'en')).toEqual({ ok: true, time });
    });

    it.each([
      ['13pm', 'invalid'],
      ['0am', 'invalid'],
      ['3:60pm', 'invalid'],
      ['abc', 'format'],
    ])('time %j → %s', (raw, error) => {
      expect(parseDueTimeInput(raw, 'en')).toEqual({ ok: false, error });
    });

    it('keeps German field parsing unchanged (default language)', () => {
      expect(parseDueDateInput('17.11.2026', today)).toMatchObject({
        ok: true,
        date: '2026-11-17',
      });
      expect(parseDueTimeInput('14:30')).toEqual({ ok: true, time: '14:30' });
    });
  });
});

describe('display and helpers', () => {
  it('formats from parts in German', () => {
    expect(formatDueDateInput('2026-11-17')).toBe('17.11.2026');
    expect(formatDueDateLong('2027-11-17')).toBe('Mittwoch, 17.11.2027');
    expect(formatDueDateShort('2026-11-17', false)).toBe('Di 17.11.');
    expect(formatDueDateShort('2027-11-17', true)).toBe('Mi 17.11.2027');
    expect(formatDueDateSpoken('2026-11-17', false)).toBe(
      'Dienstag, 17. November',
    );
    expect(formatDueDateSpoken('2027-03-01', true)).toBe(
      'Montag, 1. März 2027',
    );
  });

  it('formats from parts in English (ADR-39 §5, en-GB order, #352)', () => {
    expect(formatDueDateInput('2026-11-17', 'en')).toBe('17/11/2026');
    expect(formatDueDateShort('2026-11-20', false, 'en')).toBe('Fri 20 Nov');
    expect(formatDueDateShort('2027-11-20', true, 'en')).toBe(
      'Sat 20 Nov 2027',
    );
    expect(formatDueDateLong('2027-11-20', 'en')).toBe(
      'Saturday, 20 November 2027',
    );
    expect(formatDueDateSpoken('2026-11-20', false, 'en')).toBe(
      'Friday, 20 November',
    );
    expect(formatDueDateSpoken('2027-11-20', true, 'en')).toBe(
      'Saturday, 20 November 2027',
    );
  });

  it('compares dues by value and copies item extras', () => {
    const timed = { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' };
    expect(duesEqual(undefined, null)).toBe(true);
    expect(duesEqual({ date: '2026-11-17' }, { date: '2026-11-17' })).toBe(
      true,
    );
    expect(duesEqual({ date: '2026-11-17' }, undefined)).toBe(false);
    expect(duesEqual(timed, { ...timed })).toBe(true);
    expect(duesEqual(timed, { ...timed, zone: 'UTC' })).toBe(false);
    expect(duesEqual(timed, { date: '2026-11-17' })).toBe(false);
    const price = { amountMinor: 199, currency: 'EUR' } as const;
    expect(
      itemExtrasOf({ price, due: timed, text: 'x', checked: true } as never),
    ).toEqual({ price, due: timed });
    expect(itemExtrasOf({})).toEqual({});
  });
});
