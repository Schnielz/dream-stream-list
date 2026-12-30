import type { Language } from '@dream-stream/contracts';

const DAY_MS = 86_400_000;

/** Calendar day number of a local date: unaffected by clock changes. */
const dayNumber = (year: number, month: number, day: number) =>
  Date.UTC(year, month - 1, day) / DAY_MS;

/**
 * #420: last activity of a stream in the overview – today the time,
 * yesterday the word, this week the weekday, older the date. `today` is the
 * device's local date (`YYYY-MM-DD`, DueClock), so a day change relabels.
 */
export function activityLabel(
  iso: string,
  today: string,
  language: Language,
): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const [year, month, day] = today.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const age =
    dayNumber(year, month, day) -
    dayNumber(then.getFullYear(), then.getMonth() + 1, then.getDate());
  const locale = language === 'de' ? 'de-DE' : 'en-GB';
  if (age === 0)
    return then.toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
    });
  if (age === 1) return language === 'de' ? 'Gestern' : 'Yesterday';
  if (age > 1 && age < 7)
    return then.toLocaleDateString(locale, { weekday: 'short' });
  const label = then.toLocaleDateString(locale, {
    day: '2-digit',
    month: '2-digit',
    ...(then.getFullYear() === year ? {} : { year: '2-digit' }),
  });
  return label;
}
