import { describe, expect, it } from 'vitest';
import { extractDue, type Due } from '@dream-stream/contracts';

/**
 * #247: due date/time detected in entry text (like the price, #202). The
 * reference "now" and zone are injected, so the table holds in any process
 * time zone (CI runs in Europe/Berlin, containers often in UTC).
 */

const BERLIN = 'Europe/Berlin';
// Tuesday 17.11.2026, 10:00 in Berlin.
const NOW = new Date('2026-11-17T09:00:00Z');

const date = (value: string): Due => ({ date: value });
const at = (value: string, zone = BERLIN): Due => ({ at: value, zone });

describe('extractDue – recognised (AC 1)', () => {
  it.each<[string, string, Due]>([
    // Dates with and without year.
    ['Arzt 17.11.', 'Arzt', date('2026-11-17')],
    ['Arzt am 18.11.', 'Arzt', date('2026-11-18')],
    ['Arzt 16.11.', 'Arzt', date('2027-11-16')],
    ['Arzt 1.2.', 'Arzt', date('2027-02-01')],
    ['Arzt 17.11.26', 'Arzt', date('2026-11-17')],
    ['Arzt 16.11.2026', 'Arzt', date('2026-11-16')],
    ['Arzt bis 03.12.2027 anrufen', 'Arzt anrufen', date('2027-12-03')],
    // Relative days, case-insensitive.
    ['Müll heute', 'Müll', date('2026-11-17')],
    ['Müll morgen', 'Müll', date('2026-11-18')],
    ['Morgen Müll rausbringen', 'Müll rausbringen', date('2026-11-18')],
    ['Müll übermorgen', 'Müll', date('2026-11-19')],
    ['Müll ÜBERMORGEN', 'Müll', date('2026-11-19')],
    ['bis morgen Steuer machen', 'Steuer machen', date('2026-11-18')],
    // Weekdays: next occurrence from tomorrow, today (Tuesday) excluded.
    ['Kuchen backen Sonntag', 'Kuchen backen', date('2026-11-22')],
    ['Kuchen backen am Mittwoch', 'Kuchen backen', date('2026-11-18')],
    ['Kuchen backen dienstag', 'Kuchen backen', date('2026-11-24')],
    ['Kuchen backen Sa', 'Kuchen backen', date('2026-11-21')],
    ['am Mo Brot backen', 'Brot backen', date('2026-11-23')],
    ['Fr. Brot backen', 'Brot backen', date('2026-11-20')],
    ['Brot backen Do 9 Uhr', 'Brot backen', at('2026-11-19T08:00:00Z')],
    ['Brot backen Di', 'Brot backen', date('2026-11-24')],
    // Times with a date.
    ['Zahnarzt morgen 14 Uhr', 'Zahnarzt', at('2026-11-18T13:00:00Z')],
    ['Zahnarzt morgen um 9', 'Zahnarzt', at('2026-11-18T08:00:00Z')],
    ['Zahnarzt morgen um 9:30', 'Zahnarzt', at('2026-11-18T08:30:00Z')],
    ['Zahnarzt 24.11. 14:30', 'Zahnarzt', at('2026-11-24T13:30:00Z')],
    ['Zahnarzt am 24.11. um 18 Uhr', 'Zahnarzt', at('2026-11-24T17:00:00Z')],
    ['Zahnarzt 24.11. 14.30 Uhr', 'Zahnarzt', at('2026-11-24T13:30:00Z')],
    ['Zahnarzt 24.11. 14:30 uhr', 'Zahnarzt', at('2026-11-24T13:30:00Z')],
    ['Zahnarzt 18 Uhr morgen', 'Zahnarzt', at('2026-11-18T17:00:00Z')],
    // Time alone: today, or tomorrow when already past (now 10:00).
    ['Anruf 14:30', 'Anruf', at('2026-11-17T13:30:00Z')],
    ['Anruf um 11', 'Anruf', at('2026-11-17T10:00:00Z')],
    ['Anruf um 10', 'Anruf', at('2026-11-17T09:00:00Z')],
    ['Anruf 09:30', 'Anruf', at('2026-11-18T08:30:00Z')],
    ['Anruf um 9:30', 'Anruf', at('2026-11-18T08:30:00Z')],
    ['Anruf 9:30 Uhr', 'Anruf', at('2026-11-18T08:30:00Z')],
    ['Anruf um 9', 'Anruf', at('2026-11-18T08:00:00Z')],
    ['Anruf 0 Uhr', 'Anruf', at('2026-11-17T23:00:00Z')],
    ['Anruf 23:59 Uhr', 'Anruf', at('2026-11-17T22:59:00Z')],
    // #292: the composer inputs from staging feedback.
    ['Termin 15 Uhr', 'Termin', at('2026-11-17T14:00:00Z')],
    ['Termin 3:15 Uhr', 'Termin', at('2026-11-18T02:15:00Z')],
    ['Termin um 3:15 Uhr', 'Termin', at('2026-11-18T02:15:00Z')],
    ['3:15 Uhr Termin', 'Termin', at('2026-11-18T02:15:00Z')],
    ['Termin 15 Uhr ', 'Termin', at('2026-11-17T14:00:00Z')],
    ['Termin 15\u00a0Uhr', 'Termin', at('2026-11-17T14:00:00Z')],
    // Bare „um N“ before a lower-case word or at the end stays a time.
    ['um 9 beim Arzt', 'beim Arzt', at('2026-11-18T08:00:00Z')],
    ['Frühstück um 9', 'Frühstück', at('2026-11-18T08:00:00Z')],
    ['Arzt um 9 Montag', 'Arzt', at('2026-11-23T08:00:00Z')],
    // Re-Review #247: a capitalised word that is no unit keeps the time,
    // with and without a date (no half detection).
    ['um 10 Friseur', 'Friseur', at('2026-11-17T09:00:00Z')],
    ['um 11 Mittagessen', 'Mittagessen', at('2026-11-17T10:00:00Z')],
    ['Treffen um 18 Café', 'Treffen Café', at('2026-11-17T17:00:00Z')],
    ['Termin um 14 Bank', 'Termin Bank', at('2026-11-17T13:00:00Z')],
    ['Mo um 9 Zahnarzt', 'Zahnarzt', at('2026-11-23T08:00:00Z')],
    ['morgen um 10 Friseur', 'Friseur', at('2026-11-18T09:00:00Z')],
    ['Morgen um 10 Friseur', 'Friseur', at('2026-11-18T09:00:00Z')],
    ['morgen um 8 Arbeit', 'Arbeit', at('2026-11-18T07:00:00Z')],
    // A one-digit H:MM right next to a date is a time.
    ['Montag 9:30 Arzt', 'Arzt', at('2026-11-23T08:30:00Z')],
    ['Arzt 9:30 Montag', 'Arzt', at('2026-11-23T08:30:00Z')],
    ['Arzt 9:30 am Montag', 'Arzt', at('2026-11-23T08:30:00Z')],
    ['Mo 9:30 Arzt', 'Arzt', at('2026-11-23T08:30:00Z')],
    ['Arzt 24.11. 9:30', 'Arzt', at('2026-11-24T08:30:00Z')],
    // A unit word elsewhere does not hide a date.
    [
      'Abo um 1 Monat verlängern bis 1.12.',
      'Abo um 1 Monat verlängern',
      date('2026-12-01'),
    ],
    // „So“ at the end with a dot or after am/bis.
    ['Kuchen backen So.', 'Kuchen backen', date('2026-11-22')],
    ['Kuchen backen am So', 'Kuchen backen', date('2026-11-22')],
    // A plain number before a date that is not a numbering label.
    ['Termin 11.12.', 'Termin', date('2026-12-11')],
    ['Seiten lesen bis 3.4.', 'Seiten lesen', date('2027-04-03')],
    // Text around the match: connectors, spaces and punctuation.
    [
      'Zahnarzt morgen 14 Uhr, dann Kino',
      'Zahnarzt, dann Kino',
      at('2026-11-18T13:00:00Z'),
    ],
    [
      'Zahnarzt   morgen   14 Uhr   anrufen',
      'Zahnarzt anrufen',
      at('2026-11-18T13:00:00Z'),
    ],
    ['Zahnarzt (morgen)', 'Zahnarzt', date('2026-11-18')],
    ['Zahnarzt „morgen“ anrufen', 'Zahnarzt anrufen', date('2026-11-18')],
    ['Zahnarzt Fr 20.11.', 'Zahnarzt', date('2026-11-20')],
    ['Zahnarzt Freitag, 20.11. 9 Uhr', 'Zahnarzt', at('2026-11-20T08:00:00Z')],
    ['Zahnarzt - morgen', 'Zahnarzt', date('2026-11-18')],
    ['Einkauf\nmorgen\nBrot', 'Einkauf\nBrot', date('2026-11-18')],
    ['Einkauf morgen.', 'Einkauf.', date('2026-11-18')],
    // Price stays in the text for the price detection (AC 3).
    ['Arzt morgen 14 Uhr 20 €', 'Arzt 20 €', at('2026-11-18T13:00:00Z')],
    ['Milch 1,99 € morgen', 'Milch 1,99 €', date('2026-11-18')],
  ])('%j → %j', (input, text, due) => {
    expect(extractDue(input, NOW, BERLIN)).toMatchObject({ text, due });
  });

  it('names the removed phrases (with connectors) for the editor', () => {
    expect(
      extractDue('Zahnarzt am 24.11. um 18 Uhr', NOW, BERLIN)?.phrases,
    ).toEqual(['am 24.11.', 'um 18 Uhr']);
  });
});

describe('extractDue – not recognised (AC 1, 2)', () => {
  it.each([
    'Milch',
    'Treffen 14.30',
    'Milch 14.30 €',
    'Milch 14,30 €',
    'Version 1.2.3',
    'Version 1.2.3.4',
    'Seite 1.2',
    '3x Milch',
    '2x 14 Stück',
    'https://example.com/17.11.2026/termin',
    'siehe www.example.com/heute',
    'Link morgen.de',
    'Abc17.11.',
    'Artikel-17.11.',
    'Stand 17.11.2026x',
    'Ungültig 31.02.',
    'Ungültig 29.02.2027',
    'Ungültig 32.01.',
    'Ungültig 17.13.',
    'Ungültig 25 Uhr',
    'Ungültig 24:00',
    'Ungültig 14:60',
    'Ungültig um 24',
    'Zeit 14:30:15',
    'Gewicht um 9,5 kg',
    'Gewicht um 9.5 kg',
    'Uhrzeit 14Uhrzeit',
    // Bare „um N“ before a unit word is an amount, not a time (Re-Review #247).
    'Abo um 1 Monat verlängern',
    'Rezept um 2 Eier ergänzen',
    'Miete um 5 Prozent erhöhen',
    'Miete um 5 % erhöhen',
    'Preis um 2 € senken',
    'Ofen um 20 Grad runter',
    'Lauf um 3 km verlängern',
    'Tisch um 2 Plätze erweitern',
    'Pause um 5 minuten kürzen',
    'Termin um 1 Std verschieben',
    'Anruf um 10 Min später',
    'Miete um 2 h verlängern',
    'Treffen um 30 Sek kürzen',
    'Tisch um 3 Leuten erweitern',
    'Gruppe um 9 Mann verstärken',
    // A rejected time next to a date: never half (date without the time).
    'morgen um 2 Eier kaufen',
    'Abo morgen um 1 Monat verlängern',
    'Arzt morgen 25 Uhr',
    'Arzt morgen um 24',
    'Arzt morgen um 14.30',
    'Arzt morgen 14:30:15',
    'Arzt 9:75 Montag',
    // One-digit H:MM without „um“/„Uhr“ is a ratio.
    'Saft 1:10 verdünnen',
    'Maßstab 1:25',
    'Anruf 9:30',
    // Numbering labels before D.M.
    'Version 1.2.',
    'Kapitel 3.4. lesen',
    'Seite 12.3.',
    'Abschnitt 2.1. prüfen',
    'Nr. 4.5. ansehen',
    'Punkt 1.3. klären',
    'Pkt. 1.3. klären',
    'Pkt 2.4. prüfen',
    'Update v 2.1.',
    // Leftover would be punctuation only, or nonsense.
    'Bis morgen!',
    '(morgen) …',
    'heute Abend Kino',
    'morgen früh joggen',
    'Essen morgen Abend',
    'heute Mittag kochen',
    'Freitag Nachmittag Sport',
    'Kino morgen abends',
    // Ranges.
    'Arbeit von 9 bis 17 Uhr',
    'Arbeit 9 - 17 Uhr',
    'Sprechstunde zwischen 8 und 12 Uhr',
    // „So“ at the end of a sentence is the word.
    'Ist gut So',
    // Words and parts of words.
    'Guten Morgen sagen',
    'am Morgen joggen',
    'heute Morgen' /* two dates */,
    'Montagabend Kino',
    'Sonntags frei',
    'morgens Tee',
    'Heutelein',
    'So ein Mist',
    'Das ist so gut',
    'Do it yourself Regal',
    'mi casa',
    // Ambiguous: several dates or several times.
    'heute oder morgen',
    'Zahnarzt Mo 20.11.' /* the 20th is a Friday */,
    'von Montag bis Freitag',
    '14 Uhr oder 15 Uhr',
    'Schicht 14:00-22:00',
    // English/ISO stay text (English free text is recognised below, #353;
    // ISO dates stay out of scope for both languages).
    'Meeting 2026-11-17',
    // A due alone would leave no text: everything stays (#292: also a
    // bare time; an entry needs text, and the chip would only repeat it).
    'morgen',
    'am 17.11. um 14 Uhr',
    '15 Uhr',
    '3:15 Uhr',
    'um 15 Uhr',
  ])('%j', (input) => {
    expect(extractDue(input, NOW, BERLIN)).toBeNull();
  });
});

describe('extractDue – English forms (#353)', () => {
  it.each<[string, string, Due]>([
    // Relative days, case-insensitive.
    ['Dentist today', 'Dentist', date('2026-11-17')],
    ['Dentist TODAY', 'Dentist', date('2026-11-17')],
    ['Dentist tomorrow', 'Dentist', date('2026-11-18')],
    ['Dentist overmorrow', 'Dentist', date('2026-11-19')],
    ['Dentist the day after tomorrow', 'Dentist', date('2026-11-19')],
    ['Call tonight', 'Call', date('2026-11-17')],
    // Weekdays: next occurrence from tomorrow, connectors, short forms.
    ['Dentist on Friday', 'Dentist', date('2026-11-20')],
    ['Dentist by Friday', 'Dentist', date('2026-11-20')],
    ['Cake on Sat.', 'Cake', date('2026-11-21')],
    ['Cake backing Sat', 'Cake backing', date('2026-11-21')],
    // `next Friday` = the week after next (8–14 days ahead).
    ['Dentist next Friday', 'Dentist', date('2026-11-27')],
    ['Dentist NEXT Friday', 'Dentist', date('2026-11-27')],
    // Month name + day, either order, with and without year.
    ['Dentist 20 Nov', 'Dentist', date('2026-11-20')],
    ['Dentist Nov 20', 'Dentist', date('2026-11-20')],
    ['Dentist 20 November 2026', 'Dentist', date('2026-11-20')],
    ['Dentist Nov 20 2026', 'Dentist', date('2026-11-20')],
    ['Dentist 20 Nov. 2026', 'Dentist', date('2026-11-20')],
    // Numeric slash dates: day first, swapped only when needed (#353).
    ['Dentist 20/11', 'Dentist', date('2026-11-20')],
    ['Dentist 20/11/26', 'Dentist', date('2026-11-20')],
    ['Dentist 20/11/2026', 'Dentist', date('2026-11-20')],
    ['Dentist 11/20', 'Dentist', date('2026-11-20')],
    ['Meeting 11/17', 'Meeting', date('2026-11-17')],
    // Ambiguity decision #353: `05/06` → 5 June (britisch, day first).
    ['Party 05/06', 'Party', date('2027-06-05')],
    // 12-hour times.
    ['Call 3pm', 'Call', at('2026-11-17T14:00:00Z')],
    ['Call 3 pm', 'Call', at('2026-11-17T14:00:00Z')],
    ['Call 3:30pm', 'Call', at('2026-11-17T14:30:00Z')],
    ['Call at 3:30 pm', 'Call', at('2026-11-17T14:30:00Z')],
    ['Call by 3pm', 'Call', at('2026-11-17T14:00:00Z')],
    // Ambiguity decision #353: a bare noon/midnight follows the existing
    // "time alone: today, or tomorrow when already past" rule.
    ['Call at noon', 'Call', at('2026-11-17T11:00:00Z')],
    ['Call at midnight', 'Call', at('2026-11-17T23:00:00Z')],
    ['Call at 12am', 'Call', at('2026-11-17T23:00:00Z')],
    ['Call at 12pm', 'Call', at('2026-11-17T11:00:00Z')],
    // Mixed German/English and date+time combinations.
    ['Dentist tomorrow at 3pm', 'Dentist', at('2026-11-18T14:00:00Z')],
    ['dentist on Friday 3pm', 'dentist', at('2026-11-20T14:00:00Z')],
    ['Zahnarzt on Friday 14 Uhr', 'Zahnarzt', at('2026-11-20T13:00:00Z')],
  ])('%j → %j', (input, text, due) => {
    expect(extractDue(input, NOW, BERLIN)).toMatchObject({ text, due });
  });

  it.each([
    // `X morning/afternoon/evening/night`: no clear time, like German.
    'Dentist tomorrow morning',
    'Dentist tomorrow afternoon',
    'Dentist tomorrow evening',
    'Dentist tomorrow night',
    // `at`/`on`/`by` are also plain English words: only act as connectors
    // directly before a recognised date/time span, never alone.
    'Stop by the shop',
    'Look at this',
    'Depends on it',
    // Prose starting with `the` that is not the overmorrow phrase.
    'Feed the dog',
    'the cat sleeps',
    // Only a date/time would leave no text (#292).
    'tomorrow',
    'next Friday',
    '3pm',
    'noon',
  ])('%j', (input) => {
    expect(extractDue(input, NOW, BERLIN)).toBeNull();
  });
});

describe('extractDue – calendar edges', () => {
  it('rolls a year-less date over the new year (31.12. → 02.01.)', () => {
    const newYearsEve = new Date('2026-12-31T10:00:00Z');
    expect(extractDue('Party 02.01.', newYearsEve, BERLIN)).toMatchObject({
      text: 'Party',
      due: date('2027-01-02'),
    });
    expect(extractDue('Party morgen', newYearsEve, BERLIN)?.due).toEqual(
      date('2027-01-01'),
    );
    expect(extractDue('Party 31.12.', newYearsEve, BERLIN)?.due).toEqual(
      date('2026-12-31'),
    );
    // Thursday 31.12.2026 → next Thursday is in the new year.
    expect(extractDue('Party Donnerstag', newYearsEve, BERLIN)?.due).toEqual(
      date('2027-01-07'),
    );
  });

  it('uses the wall clock of the DST day (spring forward)', () => {
    // Saturday 27.03.2027, 13:00 CET; Sunday is the switch to CEST.
    const saturday = new Date('2027-03-27T12:00:00Z');
    expect(extractDue('Brunch morgen 10 Uhr', saturday, BERLIN)?.due).toEqual(
      at('2027-03-28T08:00:00Z'),
    );
    // 02:30 does not exist that night: resolved forward to 03:30 CEST.
    // Silent in the composer (no preview there): accepted, ADR-32 Nachtrag.
    expect(extractDue('Brunch morgen 2:30 Uhr', saturday, BERLIN)?.due).toEqual(
      at('2027-03-28T01:30:00Z'),
    );
    // Fall back (25.10.2026): 02:30 is ambiguous, the earlier instant wins.
    expect(
      extractDue('Nacht 25.10.2026 2:30 Uhr', saturday, BERLIN)?.due,
    ).toEqual(at('2026-10-25T00:30:00Z'));
  });

  it('takes "today" from the given zone, not the process zone', () => {
    // 03:00 UTC on the 17th is still the 16th, 22:00 in New York.
    const late = new Date('2026-11-17T03:00:00Z');
    const york = 'America/New_York';
    expect(extractDue('Müll morgen', late, york)?.due).toEqual(
      date('2026-11-17'),
    );
    expect(extractDue('Müll morgen', late, BERLIN)?.due).toEqual(
      date('2026-11-18'),
    );
    // 21:30 in New York is already past → tomorrow (the 17th) there.
    expect(extractDue('Anruf 21:30', late, york)?.due).toEqual(
      at('2026-11-18T02:30:00Z', york),
    );
    expect(extractDue('Anruf 23:00', late, york)?.due).toEqual(
      at('2026-11-17T04:00:00Z', york),
    );
  });

  it('never lifts a date outside 2000–2099', () => {
    expect(extractDue('Arzt 17.11.2100', NOW, BERLIN)).toBeNull();
    expect(extractDue('Arzt 17.11.1999', NOW, BERLIN)).toBeNull();
  });

  it('stays fast on long hostile input', () => {
    const input = `${'1.'.repeat(20_000)} ${'um '.repeat(10_000)}morgen`;
    const started = performance.now();
    extractDue(input, NOW, BERLIN);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('extractDue – comma and dotted time next to a date (#249)', () => {
  it.each<[string, string, Due]>([
    // A comma after the date reads like a space.
    ['Montag, 9:30 Arzt', 'Arzt', at('2026-11-23T08:30:00Z')],
    ['Zug Montag, 9:30 nehmen', 'Zug nehmen', at('2026-11-23T08:30:00Z')],
    ['Zug Montag, 14:30 nehmen', 'Zug nehmen', at('2026-11-23T13:30:00Z')],
    ['Arzt 24.11., 9:30', 'Arzt', at('2026-11-24T08:30:00Z')],
    ['Monday, 9:30 doctor', 'doctor', at('2026-11-23T08:30:00Z')],
    // The short weekday counts, not today.
    ['Mo, 9:30 Arzt', 'Arzt', at('2026-11-23T08:30:00Z')],
    ['Mo, 14:30 Arzt', 'Arzt', at('2026-11-23T13:30:00Z')],
    // A connector between date and one-digit time.
    ['Monday at 9:30 doctor', 'doctor', at('2026-11-23T08:30:00Z')],
    ['Monday, at 9:30 doctor', 'doctor', at('2026-11-23T08:30:00Z')],
    // Amounts, labels and ratios keep only the date, as before.
    ['morgen 14.30 € Milch', '14.30 € Milch', date('2026-11-18')],
    ['morgen 1.50 m Holz', '1.50 m Holz', date('2026-11-18')],
    ['Version 1.20 morgen', 'Version 1.20', date('2026-11-18')],
    ['Milch 2.50 kaufen morgen', 'Milch 2.50 kaufen', date('2026-11-18')],
    ['Farbe 1:10, morgen mischen', 'Farbe 1:10, mischen', date('2026-11-18')],
    // „So,“ is the word, not Sunday.
    ['So, 14:30 ist Schluss', 'So, ist Schluss', at('2026-11-17T13:30:00Z')],
  ])('%s', (text, rest, due) => {
    expect(extractDue(text, NOW, BERLIN)).toMatchObject({ text: rest, due });
  });

  it.each([
    // `14.30` without „Uhr“ is no time; never lift only the date.
    'Zug morgen 14.30',
    'Zug 14.30 morgen',
    'Zug morgen, 14.30',
    'Zug 24.11. 14.30',
    'morgen 9.30 Arzt',
    'morgen, 25 Uhr Arzt',
    'So, 9:30 Kirche',
    'So at 9:30 we leave',
  ])('keeps %s', (text) => {
    expect(extractDue(text, NOW, BERLIN)).toBeNull();
  });
});
