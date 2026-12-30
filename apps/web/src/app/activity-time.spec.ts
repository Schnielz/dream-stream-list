import { describe, expect, it } from 'vitest';
import { activityLabel } from './activity-time';

// Local dates on purpose: the label follows the device calendar.
const at = (month: number, day: number, hour = 12, minute = 0, year = 2026) =>
  new Date(year, month - 1, day, hour, minute).toISOString();
const TODAY = '2026-03-18'; // a Wednesday

describe('activityLabel', () => {
  it('shows the time for today', () => {
    expect(activityLabel(at(3, 18, 9, 5), TODAY, 'de')).toBe('09:05');
    expect(activityLabel(at(3, 18, 21, 40), TODAY, 'en')).toBe('21:40');
  });
  it('names yesterday', () => {
    expect(activityLabel(at(3, 17, 23, 59), TODAY, 'de')).toBe('Gestern');
    expect(activityLabel(at(3, 17, 0, 0), TODAY, 'en')).toBe('Yesterday');
  });
  it('shows the short weekday for the six days before', () => {
    expect(activityLabel(at(3, 16), TODAY, 'de')).toBe('Mo');
    expect(activityLabel(at(3, 12), TODAY, 'de')).toBe('Do');
    expect(activityLabel(at(3, 12), TODAY, 'en')).toBe('Thu');
  });
  it('shows the date from a week ago, with the year when it differs', () => {
    expect(activityLabel(at(3, 11), TODAY, 'de')).toBe('11.03.');
    expect(activityLabel(at(3, 11), TODAY, 'en')).toBe('11/03');
    expect(activityLabel(at(12, 24, 12, 0, 2025), TODAY, 'de')).toBe(
      '24.12.25',
    );
    expect(activityLabel(at(12, 24, 12, 0, 2025), TODAY, 'en')).toBe(
      '24/12/25',
    );
  });
  it('counts calendar days across the new year and a clock change', () => {
    expect(activityLabel(at(12, 31, 23, 0, 2026), '2027-01-01', 'de')).toBe(
      'Gestern',
    );
    expect(activityLabel(at(3, 29, 0, 30), '2026-03-30', 'de')).toBe('Gestern');
  });
  it('shows nothing for an unreadable timestamp and a date for the future', () => {
    expect(activityLabel('nonsense', TODAY, 'de')).toBe('');
    expect(activityLabel(at(3, 25), TODAY, 'de')).toBe('25.03.');
  });
});
