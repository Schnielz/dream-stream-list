import {
  REMINDER_BOUNDS,
  formatFireAt,
  formatRemindBefore,
  isTimedDue,
  reminderFireAt,
  utcToZonedLocal,
  type Due,
  type Remind,
  type RemindBefore,
  type ReminderUnit,
} from '@dream-stream/contracts';

/**
 * #262 (ADR-33 §7): the editor's reminder rows. A row holds what was typed
 * (number) and chosen (unit or „Keine“); only a valid span reaches the
 * draft or the personal reminder request.
 */
export type ReminderChoice = 'none' | ReminderUnit;
export interface ReminderField {
  readonly valueText: string;
  readonly unit: ReminderChoice;
  readonly error: string | null;
}
export const EMPTY_REMINDER_FIELD: ReminderField = {
  valueText: '',
  unit: 'none',
  error: null,
};
export const REMINDER_CHOICES: readonly {
  readonly value: ReminderChoice;
  readonly label: string;
}[] = [
  { value: 'none', label: 'Keine' },
  { value: 'minutes', label: 'Minuten vorher' },
  { value: 'hours', label: 'Stunden vorher' },
  { value: 'days', label: 'Tage vorher' },
];
const UNIT_RANGE: Record<ReminderUnit, string> = {
  minutes: 'Minuten: 0 bis 999 (0 = zur Fälligkeit).',
  hours: 'Stunden: 1 bis 999.',
  days: 'Tage: 1 bis 365.',
};

export function reminderFieldOf(before?: RemindBefore | null): ReminderField {
  return before
    ? { valueText: String(before.value), unit: before.unit, error: null }
    : EMPTY_REMINDER_FIELD;
}

/** Defaults belong to an explicit unit change, never to loading a row. */
export function reminderFieldWithUnit(
  field: ReminderField,
  unit: ReminderChoice,
): ReminderField {
  if (unit === field.unit) return field;
  const valueText =
    unit === 'none' ? field.valueText : unit === 'minutes' ? '15' : '1';
  return { ...field, unit, valueText };
}

/** `null` = „Keine“; a string is the message under the field. */
export function parseReminderField(
  field: Pick<ReminderField, 'valueText' | 'unit'>,
): { ok: true; before: RemindBefore | null } | { ok: false; error: string } {
  if (field.unit === 'none') return { ok: true, before: null };
  const text = field.valueText.trim();
  if (!/^\d{1,3}$/u.test(text))
    return {
      ok: false,
      error: `Erinnerung: eine ganze Zahl eingeben. ${UNIT_RANGE[field.unit]}`,
    };
  const value = Number(text);
  const bounds = REMINDER_BOUNDS[field.unit];
  if (value < bounds.min || value > bounds.max)
    return {
      ok: false,
      error: `Erinnerung außerhalb des Bereichs. ${UNIT_RANGE[field.unit]}`,
    };
  return { ok: true, before: { value, unit: field.unit } };
}

/**
 * The shared reminder for the draft: an unchanged span keeps the stored
 * reminder with its zone; a new span takes this device's zone (ADR-33,
 * Entscheidung 5 b).
 */
export function remindFromField(
  before: RemindBefore | null,
  stored: Remind | undefined,
  deviceZone: string,
): Remind | undefined {
  if (!before) return undefined;
  if (
    stored &&
    stored.before.value === before.value &&
    stored.before.unit === before.unit
  )
    return stored;
  return { before, zone: deviceZone };
}

export interface ReminderPreview {
  readonly text: string;
  readonly past: boolean;
}

/**
 * „Erinnerung Sa 28.03., 10:00 Uhr“ in the device zone; a calendar-day due
 * whose reminder zone differs also names its 09:00 there. Past fire times
 * are said plainly: nothing is sent afterwards (ADR-33 §4).
 */
export function reminderPreview(
  due: Due,
  before: RemindBefore,
  zone: string,
  deviceZone: string,
  nowMs: number,
): ReminderPreview | null {
  const fireAt = reminderFireAt(due, before, zone);
  if (!fireAt) return null;
  const shown = formatFireAt(fireAt, deviceZone);
  if (!shown) return null;
  let text = `Erinnerung ${shown}`;
  if (!isTimedDue(due) && zone !== deviceZone) {
    const there = utcToZonedLocal(fireAt, zone);
    if (there) text += ` (${there.time} Uhr ${zone})`;
  }
  const past = Date.parse(fireAt) <= nowMs;
  if (past)
    text +=
      ' – liegt in der Vergangenheit, es wird keine Benachrichtigung gesendet.';
  return { text, past };
}

/**
 * Screen reader text of the bell on the due chip: „Erinnerung 1 Stunde
 * vorher“ or „Erinnerungen: für alle 1 Tag vorher, für dich 1 Stunde
 * vorher“ (ADR-33 §7).
 */
export function reminderBellLabel(
  shared: RemindBefore | undefined,
  personal: RemindBefore | undefined,
): string | null {
  if (shared && personal)
    return `Erinnerungen: für alle ${formatRemindBefore(shared)}, für dich ${formatRemindBefore(personal)}`;
  const one = shared ?? personal;
  return one ? `Erinnerung ${formatRemindBefore(one)}` : null;
}
