import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  entrySchema,
  formatDueForZone,
  formatFireAt,
  formatRemindBefore,
  isValidRemind,
  isValidRemindBefore,
  itemExtrasOf,
  onlineMutationRequestSchema,
  remindSchema,
  reminderFireAt,
  remindsEqual,
  type Due,
  type RemindBefore,
} from '@dream-stream/contracts';

/** #262 / ADR-33: shared reminder contract and the fire-time rule. */

const ajv = new Ajv({ allErrors: true, strict: true });
const validRemind = ajv.compile(remindSchema);
const validRequest = ajv.compile(onlineMutationRequestSchema);
const validEntry = ajv.compile(entrySchema);

const BERLIN = 'Europe/Berlin';
const LA = 'America/Los_Angeles';
const before = (value: number, unit: RemindBefore['unit']): RemindBefore => ({
  value,
  unit,
});
const dated = (date: string): Due => ({ date });
const timed = (at: string, zone = BERLIN): Due => ({ at, zone });

describe('remind schema (ADR-33 §1)', () => {
  it('accepts the three units within their bounds', () => {
    for (const [value, unit] of [
      [0, 'minutes'],
      [999, 'minutes'],
      [1, 'hours'],
      [999, 'hours'],
      [1, 'days'],
      [365, 'days'],
    ] as const)
      expect(
        validRemind({ before: { value, unit }, zone: BERLIN }),
        `${value} ${unit}`,
      ).toBe(true);
  });

  it('rejects out-of-bound, fractional, unknown and incomplete reminders', () => {
    for (const bad of [
      { before: { value: 0, unit: 'hours' }, zone: BERLIN },
      { before: { value: 0, unit: 'days' }, zone: BERLIN },
      { before: { value: 366, unit: 'days' }, zone: BERLIN },
      { before: { value: 1000, unit: 'minutes' }, zone: BERLIN },
      { before: { value: 1000, unit: 'hours' }, zone: BERLIN },
      { before: { value: -1, unit: 'minutes' }, zone: BERLIN },
      { before: { value: 1.5, unit: 'hours' }, zone: BERLIN },
      { before: { value: '1', unit: 'hours' }, zone: BERLIN },
      { before: { value: 1, unit: 'weeks' }, zone: BERLIN },
      { before: { value: 1, unit: 'hours' } },
      { before: { value: 1, unit: 'hours' }, zone: '' },
      { before: { value: 1, unit: 'hours' }, zone: 'Europe/Ber lin' },
      { before: { value: 1, unit: 'hours' }, zone: 'Europe.Berlin' },
      { before: { value: 1, unit: 'hours' }, zone: 'A'.repeat(65) },
      { before: { value: 1, unit: 'hours', extra: 1 }, zone: BERLIN },
      { before: { value: 1, unit: 'hours' }, zone: BERLIN, kind: 'x' },
      { zone: BERLIN },
    ])
      expect(validRemind(bad), JSON.stringify(bad)).toBe(false);
  });

  it('is part of item content only, never of headings', () => {
    const remind = { before: { value: 1, unit: 'days' }, zone: BERLIN };
    const item = {
      operationId: 'op-1',
      precondition: 'p-1',
      command: {
        kind: 'edit',
        entryId: 'entry-1',
        type: 'item',
        content: {
          text: 'Arzt',
          checked: false,
          due: { date: '2026-11-20' },
          remind,
        },
      },
    };
    expect(validRequest(item)).toBe(true);
    const heading = {
      ...item,
      command: {
        kind: 'edit',
        entryId: 'entry-1',
        type: 'heading',
        content: { text: 'Kopf', remind },
      },
    };
    expect(validRequest(heading)).toBe(false);
    expect(
      validEntry({
        entryId: 'entry-1',
        streamId: 'stream-1',
        type: 'item',
        createdAt: '2026-11-19T10:00:00Z',
        content: {
          text: 'x',
          checked: false,
          due: { date: '2026-11-20' },
          remind,
        },
      }),
    ).toBe(true);
  });

  it('validates a known zone in the write-path check', () => {
    expect(isValidRemind({ before: before(1, 'hours'), zone: BERLIN })).toBe(
      true,
    );
    expect(
      isValidRemind({ before: before(1, 'hours'), zone: 'Mars/Base' }),
    ).toBe(false);
    expect(isValidRemind({ before: before(0, 'hours'), zone: BERLIN })).toBe(
      false,
    );
    expect(isValidRemindBefore({ value: 2, unit: 'days', x: 1 })).toBe(false);
  });

  it('compares value, unit and zone (absent equals absent)', () => {
    const a = { before: before(1, 'days'), zone: BERLIN };
    expect(remindsEqual(a, { before: before(1, 'days'), zone: BERLIN })).toBe(
      true,
    );
    expect(remindsEqual(a, { before: before(1, 'days'), zone: LA })).toBe(
      false,
    );
    expect(remindsEqual(a, { before: before(24, 'hours'), zone: BERLIN })).toBe(
      false,
    );
    expect(remindsEqual(a, undefined)).toBe(false);
    expect(remindsEqual(null, undefined)).toBe(true);
  });

  it('itemExtrasOf carries remind with its zone', () => {
    const remind = { before: before(30, 'minutes'), zone: LA };
    expect(itemExtrasOf({ due: dated('2026-11-20'), remind })).toStrictEqual({
      due: dated('2026-11-20'),
      remind,
    });
    expect(itemExtrasOf({})).toStrictEqual({});
  });

  it('itemExtrasOf drops the shared reminder when the due is gone (ADR-33 §1)', () => {
    const remind = { before: before(1, 'days'), zone: BERLIN };
    expect(itemExtrasOf({ remind })).toStrictEqual({});
    expect(
      itemExtrasOf({ price: { amountMinor: 1, currency: 'EUR' }, remind }),
    ).toStrictEqual({ price: { amountMinor: 1, currency: 'EUR' } });
  });
});

describe(`reminderFireAt (ADR-33 §2, TZ=${process.env['TZ'] ?? 'unset'})`, () => {
  it('fires calendar days at 09:00 in the reminder zone', () => {
    expect(
      reminderFireAt(dated('2026-11-17'), before(0, 'minutes'), BERLIN),
    ).toBe('2026-11-17T08:00:00Z');
    // DST start and end days in Berlin.
    expect(
      reminderFireAt(dated('2026-03-29'), before(0, 'minutes'), BERLIN),
    ).toBe('2026-03-29T07:00:00Z');
    expect(
      reminderFireAt(dated('2026-10-25'), before(0, 'minutes'), BERLIN),
    ).toBe('2026-10-25T08:00:00Z');
    // MCP without timeZone stores Europe/Berlin.
    expect(
      reminderFireAt(dated('2026-11-20'), before(0, 'minutes'), BERLIN),
    ).toBe('2026-11-20T08:00:00Z');
  });

  it('uses the device zone of the setter for calendar days (decision 5 b)', () => {
    expect(reminderFireAt(dated('2026-11-20'), before(0, 'minutes'), LA)).toBe(
      '2026-11-20T17:00:00Z',
    );
    expect(reminderFireAt(dated('2026-11-21'), before(1, 'days'), LA)).toBe(
      '2026-11-20T17:00:00Z',
    );
    expect(reminderFireAt(dated('2026-11-20'), before(2, 'hours'), LA)).toBe(
      '2026-11-20T15:00:00Z',
    );
    expect(
      reminderFireAt(dated('2026-11-20'), before(0, 'minutes'), 'Asia/Kolkata'),
    ).toBe('2026-11-20T03:30:00Z');
    // Southern summer time (AEDT, UTC+11).
    expect(
      reminderFireAt(
        dated('2026-01-15'),
        before(0, 'minutes'),
        'Australia/Sydney',
      ),
    ).toBe('2026-01-14T22:00:00Z');
  });

  it('keeps the wall time across DST for days, exact durations for hours', () => {
    // So 29.03.2026 10:00 MESZ = 08:00Z.
    const sunday = timed('2026-03-29T08:00:00Z');
    expect(reminderFireAt(sunday, before(1, 'days'), BERLIN)).toBe(
      '2026-03-28T09:00:00Z',
    );
    expect(reminderFireAt(sunday, before(24, 'hours'), BERLIN)).toBe(
      '2026-03-28T08:00:00Z',
    );
    // 1 hour before 03:30 MESZ on the gap day.
    expect(
      reminderFireAt(timed('2026-03-29T01:30:00Z'), before(1, 'hours'), BERLIN),
    ).toBe('2026-03-29T00:30:00Z');
    expect(reminderFireAt(sunday, before(365, 'days'), BERLIN)).toBe(
      '2025-03-29T09:00:00Z',
    );
    expect(
      reminderFireAt(dated('2027-11-20'), before(365, 'days'), BERLIN),
    ).toBe('2026-11-20T08:00:00Z');
  });

  it('never shifts the repeated autumn hour (at = 2026-10-25T01:30Z)', () => {
    const second = timed('2026-10-25T01:30:00Z');
    expect(reminderFireAt(second, before(0, 'minutes'), BERLIN)).toBe(
      '2026-10-25T01:30:00Z',
    );
    expect(reminderFireAt(second, before(30, 'minutes'), BERLIN)).toBe(
      '2026-10-25T01:00:00Z',
    );
    expect(reminderFireAt(second, before(1, 'hours'), BERLIN)).toBe(
      '2026-10-25T00:30:00Z',
    );
    expect(
      reminderFireAt(
        timed('2026-10-25T00:30:00Z'),
        before(0, 'minutes'),
        BERLIN,
      ),
    ).toBe('2026-10-25T00:30:00Z');
  });

  it('resolves day targets in the gap forward and in the repeated hour earlier', () => {
    // Mo 30.03. 02:30 MESZ → So 29.03. 02:30 does not exist → 03:30 MESZ.
    expect(
      reminderFireAt(timed('2026-03-30T00:30:00Z'), before(1, 'days'), BERLIN),
    ).toBe('2026-03-29T01:30:00Z');
    // Mo 26.10. 02:30 MEZ → So 25.10. 02:30 twice → the earlier (MESZ).
    expect(
      reminderFireAt(timed('2026-10-26T01:30:00Z'), before(1, 'days'), BERLIN),
    ).toBe('2026-10-25T00:30:00Z');
  });

  it('computes timed dues in due.zone; remind.zone is only carried', () => {
    expect(
      reminderFireAt(
        timed('2026-03-29T08:00:00Z', BERLIN),
        before(1, 'days'),
        LA,
      ),
    ).toBe('2026-03-28T09:00:00Z');
    // Southern autumn: Sydney leaves summer time on 05.04.2026.
    expect(
      reminderFireAt(
        timed('2026-04-05T00:00:00Z', 'Australia/Sydney'),
        before(1, 'days'),
        BERLIN,
      ),
    ).toBe('2026-04-03T23:00:00Z');
  });

  it('is null outside 2000–2099 and for invalid input', () => {
    expect(reminderFireAt(dated('2000-01-01'), before(1, 'days'), BERLIN)).toBe(
      null,
    );
    expect(
      reminderFireAt(timed('2000-01-01T00:30:00Z'), before(1, 'hours'), BERLIN),
    ).toBe(null);
    expect(
      reminderFireAt(dated('2026-11-20'), before(1, 'days'), 'Mars/Base'),
    ).toBe(null);
    expect(
      reminderFireAt(dated('2026-11-20'), before(0, 'hours'), BERLIN),
    ).toBe(null);
  });
});

describe('reminder display', () => {
  it('names the span in German', () => {
    expect(formatRemindBefore(before(0, 'minutes'))).toBe('zur Fälligkeit');
    expect(formatRemindBefore(before(1, 'minutes'))).toBe('1 Minute vorher');
    expect(formatRemindBefore(before(1, 'hours'))).toBe('1 Stunde vorher');
    expect(formatRemindBefore(before(2, 'days'))).toBe('2 Tage vorher');
  });

  it('names the span in English (#352)', () => {
    expect(formatRemindBefore(before(0, 'minutes'), 'en')).toBe('at due time');
    expect(formatRemindBefore(before(1, 'hours'), 'en')).toBe('1 hour before');
    expect(formatRemindBefore(before(30, 'minutes'), 'en')).toBe(
      '30 minutes before',
    );
    expect(formatRemindBefore(before(2, 'days'), 'en')).toBe('2 days before');
  });

  it('formats instants and dues in a given zone', () => {
    expect(formatFireAt('2026-03-28T09:00:00Z', BERLIN)).toBe(
      'Sa 28.03., 10:00 Uhr',
    );
    expect(formatDueForZone(dated('2026-11-20'), LA)).toBe('Fr 20.11.');
    expect(formatDueForZone(timed('2026-11-20T13:30:00Z'), BERLIN)).toBe(
      'Fr 20.11., 14:30 Uhr',
    );
  });

  it('formats instants and dues in English (#352)', () => {
    expect(formatFireAt('2026-03-28T09:00:00Z', BERLIN, 'en')).toBe(
      'Sat 28 Mar, 10:00',
    );
    expect(formatDueForZone(dated('2026-11-20'), LA, 'en')).toBe('Fri 20 Nov');
    expect(formatDueForZone(timed('2026-11-20T13:30:00Z'), BERLIN, 'en')).toBe(
      'Fri 20 Nov, 14:30',
    );
  });
});
