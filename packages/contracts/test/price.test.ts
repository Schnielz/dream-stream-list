import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  PRICE_CURRENCIES,
  PRICE_MAX_AMOUNT_MINOR,
  detectPrice,
  formatPrice,
  formatPriceInputAmount,
  formatPriceSpoken,
  isPriceCurrency,
  isValidPrice,
  onlineCommandSchema,
  parseMoneyInput,
  pricesEqual,
  type Price,
  type PriceCurrency,
} from '@dream-stream/contracts';

const NBSP = '\u00a0';
const eur = (amountMinor: number): Price => ({
  amountMinor,
  currency: 'EUR',
});

describe('detectPrice – recognised (AC 5, 8)', () => {
  const cases: readonly [string, string, number, PriceCurrency][] = [
    ['Milch 1,99 €', 'Milch', 199, 'EUR'],
    ['Milch 1,99€', 'Milch', 199, 'EUR'],
    ['Milch 12.99 EUR', 'Milch', 1299, 'EUR'],
    ['Sofa 1.299,00 €', 'Sofa', 129_900, 'EUR'],
    ['Sofa 1,299.00 $', 'Sofa', 129_900, 'USD'],
    ['Käse 9,50 CHF', 'Käse', 950, 'CHF'],
    ['Tee 3,10 £', 'Tee', 310, 'GBP'],
    ['Tee 3.10 gbp', 'Tee', 310, 'GBP'],
    ['Tee 3,10 Usd', 'Tee', 310, 'USD'],
    [`Milch 1,99${NBSP}€`, 'Milch', 199, 'EUR'],
    ['Milch 1,99\u202f€', 'Milch', 199, 'EUR'],
    ['Kaffee - 7,49 € (Angebot)', 'Kaffee (Angebot)', 749, 'EUR'],
    ['Kaffee – 7,49 €', 'Kaffee', 749, 'EUR'],
    ['Kaffee: 7,49 €', 'Kaffee', 749, 'EUR'],
    ['Kaffee, 7,49 €', 'Kaffee', 749, 'EUR'],
    ['Kaffee; 7,49 €', 'Kaffee', 749, 'EUR'],
    ['7,49 € Kaffee', 'Kaffee', 749, 'EUR'],
    ['7,49 €: Kaffee', 'Kaffee', 749, 'EUR'],
    ['- 7,49 € Kaffee', 'Kaffee', 749, 'EUR'],
    ['Brot 2,49 € frisch', 'Brot frisch', 249, 'EUR'],
    ['Brot  2,49 €  frisch', 'Brot frisch', 249, 'EUR'],
    ['Brot 2,49 €, Butter', 'Brot, Butter', 249, 'EUR'],
    ['A - 5,00 € - B', 'A - B', 500, 'EUR'],
    ['Milch (2 l) - 1,99 €', 'Milch (2 l)', 199, 'EUR'],
    ['Zeile 1\n12,99 €\nZeile 2', 'Zeile 1\nZeile 2', 1299, 'EUR'],
    ['Æpfel 0,99 €', 'Æpfel', 99, 'EUR'],
    ['Äpfel für 3,00 € 🍎', 'Äpfel für 🍎', 300, 'EUR'],
    ['Lupe 999999,99 €', 'Lupe', PRICE_MAX_AMOUNT_MINOR, 'EUR'],
    ['Nichts 0,00 €', 'Nichts', 0, 'EUR'],
    ['am 13.11.2026 Milch 1,99 €', 'am 13.11.2026 Milch', 199, 'EUR'],
    ['Milch 1,99 €.', 'Milch.', 199, 'EUR'],
    ['Milch 1,99 €\n', 'Milch', 199, 'EUR'],
  ];
  it.each(cases)('%j → %j %i %s', (input, text, amountMinor, currency) => {
    expect(detectPrice(input)).toEqual({
      text,
      price: { amountMinor, currency },
    });
  });
});

describe('detectPrice – whole amounts with a currency behind (#211)', () => {
  const cases: readonly [string, string, number, PriceCurrency][] = [
    ['Kaffee 5 €', 'Kaffee', 500, 'EUR'],
    ['Kaffee 5€', 'Kaffee', 500, 'EUR'],
    ['Kaffee 5 EUR', 'Kaffee', 500, 'EUR'],
    ['Kaffee 5 eur', 'Kaffee', 500, 'EUR'],
    ['Kaffee 5EUR', 'Kaffee', 500, 'EUR'],
    [`Kaffee 5${NBSP}€`, 'Kaffee', 500, 'EUR'],
    ['Kaffee 5 $', 'Kaffee', 500, 'USD'],
    ['Kaffee 5 USD', 'Kaffee', 500, 'USD'],
    ['Tee 3 £', 'Tee', 300, 'GBP'],
    ['Tee 3 gbp', 'Tee', 300, 'GBP'],
    ['Käse 9 CHF', 'Käse', 900, 'CHF'],
    ['Milch 12 €', 'Milch', 1200, 'EUR'],
    ['Kaffee - 5 € (Angebot)', 'Kaffee (Angebot)', 500, 'EUR'],
    ['5 € Kaffee', 'Kaffee', 500, 'EUR'],
    ['5 Äpfel 3 €', '5 Äpfel', 300, 'EUR'],
    ['Spende 2026 €', 'Spende', 202_600, 'EUR'],
    ['Nichts 0 €', 'Nichts', 0, 'EUR'],
    ['Lupe 999999 €', 'Lupe', 99_999_900, 'EUR'],
    // Dot grouping with groups of exactly three digits, as in the price field.
    ['Sofa 1.299 €', 'Sofa', 129_900, 'EUR'],
    ['Auto 12.345 EUR', 'Auto', 1_234_500, 'EUR'],
    ['Haus 123.456 €', 'Haus', 12_345_600, 'EUR'],
    [
      'Termin 13.11.2026 Eintritt 5 €',
      'Termin 13.11.2026 Eintritt',
      500,
      'EUR',
    ],
    ['Version 1.2.3 für 5 €', 'Version 1.2.3 für', 500, 'EUR'],
    ['Vitamin B12 5 €', 'Vitamin B12', 500, 'EUR'],
  ];
  it.each(cases)('%j → %j %i %s', (input, text, amountMinor, currency) => {
    expect(detectPrice(input)).toEqual({
      text,
      price: { amountMinor, currency },
    });
  });

  const none: readonly string[] = [
    // no currency directly behind the whole number
    '5 Äpfel',
    'Kaffee 5',
    '2026',
    'Treffen 2026',
    'Kaffee EUR 5',
    'Kaffee 5 Euro',
    'Kaffee 5 €uro',
    'Kaffee 5 EURO',
    'Kaffee 5 €/kg',
    'Kaffee 5,- €',
    'Kaffee 5. €',
    // dates, versions, letters around the digits
    'Treffen 13.11.2026 €',
    'Treffen 13.11. €',
    'Version 1.2 €',
    'Version 1.2.3 €',
    'B12 €',
    'Kaffee 5a €',
    // one or three decimals, comma grouping and wrong dot grouping
    'Kaffee 1.5 €',
    'Kaffee 1,5 €',
    'Kaffee 1.50 EUR 2 €',
    'Sofa 1,299 €',
    'Sofa 1.29.000 €',
    'Sofa 1.2999 €',
    'Sofa 0.123 €',
    'Sofa 1.299.000 €',
    // unsupported space/quote grouping stays intact
    'Sofa 1 299 €',
    "Sofa 1'299 €",
    // negative, ambiguous, only a price, out of range
    'Rabatt -5 €',
    'Kaffee 5 € Kuchen 3 €',
    'Kaffee 5 € oder 4,50 €',
    '5 €',
    '  5€ ',
    'Villa 1000000 €',
  ];
  it.each(none)('keeps %j untouched', (input) => {
    expect(detectPrice(input)).toBeNull();
  });
});

describe('detectPrice – English/britisch forms (#353)', () => {
  const cases: readonly [string, string, number, PriceCurrency][] = [
    // Dot-decimal amount + trailing currency code (already worked before
    // #353, kept here to document it alongside the new forms).
    ['Milch 12.50 EUR', 'Milch', 1250, 'EUR'],
    ['Milch 5 GBP', 'Milch', 500, 'GBP'],
    ['Milch 12.50 USD', 'Milch', 1250, 'USD'],
    ['Sofa 1,299.00 EUR', 'Sofa', 129_900, 'EUR'],
    // #353: a currency SYMBOL directly before the amount, with or without
    // a gap, now also makes it a candidate (previously only a trailing
    // currency did).
    ['Milch €12.50', 'Milch', 1250, 'EUR'],
    ['Milch € 12.50', 'Milch', 1250, 'EUR'],
    ['Kaffee $5', 'Kaffee', 500, 'USD'],
    ['Tee £3.50', 'Tee', 350, 'GBP'],
    ['Kaffee € 5', 'Kaffee', 500, 'EUR'],
    // Comma-decimal amounts work the same way (currency position is
    // independent of the decimal separator).
    ['Milch € 12,99', 'Milch', 1299, 'EUR'],
    ['Milch €12,99', 'Milch', 1299, 'EUR'],
    ['Milch $ 1,99', 'Milch', 199, 'USD'],
  ];
  it.each(cases)('%j → %j %i %s', (input, text, amountMinor, currency) => {
    expect(detectPrice(input)).toEqual({
      text,
      price: { amountMinor, currency },
    });
  });

  it.each([
    // A letter directly before the symbol is no price start, like the
    // existing word-boundary rules for a trailing currency.
    'A€12.50',
    'Chauffeur€12.50',
    // A currency CODE before the amount stays unsupported (too easily a
    // plain word, unlike a symbol): `EUR 12,99`/`USD 5` stay in the text.
    'Milch EUR 12,99',
    'Milch USD 5',
    // Both a leading AND a trailing currency: ambiguous, ADR-39 Nachtrag
    // leaves this undecided rather than guessing which one is meant.
    'Milch € 12,99 €',
  ])('keeps %j untouched', (input) => {
    expect(detectPrice(input)).toBeNull();
  });

  it('never returns blank text for a symbol-before amount alone', () => {
    for (const input of ['€12.50', '$5', '£3.50', '€ 12.50'])
      expect(detectPrice(input)).toBeNull();
  });
});

describe('detectPrice – not recognised (AC 6, 7)', () => {
  const none: readonly string[] = [
    // neither whole nor exactly two decimals (#211: whole amounts count)
    'Milch 12,5 €',
    'Milch 12,999 €',
    'Milch 12, €',
    // currency before a code stays unsupported (#353: only symbols count)
    'Milch EUR 12,99',
    // dates and versions
    'Treffen 13.11.2026 €',
    '13.11.2026',
    '13.11.26 €',
    'Version 1.2.3 €',
    'Version 1.2.3',
    // digits next to letters, codes inside words
    'A12,99 €',
    'a12,99 €',
    '𐐀12,99 €',
    'Milch 12,99 €𐐀',
    'Milch 12,99 EUR𝟙',
    'Milch 12,99 €uro',
    'Milch 12,99 EURO',
    'Milch 12,99 EURX',
    'Milch 12,99€a',
    'Milch 12,99 CHFX',
    'Milch 12,99 USDA',
    'Milch 12,99 Euro',
    // wrong grouping
    'Sofa 1,299,00 €',
    'Sofa 1.299.00 €',
    'Sofa 12.34.56,78 €',
    'Sofa 1.29,00 €',
    'Sofa 0.123,00 €',
    // negative / unit prices
    'Rabatt -5,00 €',
    'Äpfel 3,99 €/kg',
    // multiple amounts → ambiguous (AC 7)
    'Milch 1,99 € Brot 2,49 €',
    'Milch 1,99 € statt 2,49 €',
    // A preceding suffix belongs to the previous amount, not the next one.
    'Milch 1,99 € 2,49 €',
    'Milch 1,99 EUR 2,49 USD',
    'Milch 1,99€ 2,49€',
    'Milch 1,99 €\u00a02,49 CHF',
    '1,99 € / 2,49 $',
    // amount that is only a price stays in the text (AC 7)
    '12,99 €',
    '12,99€',
    '  12,99 €  ',
    '- 12,99 €:',
    // out of range stays in text
    'Villa 1000000,00 €',
    'Villa 99999999999999999999,00 €',
    // empty / blank / no numbers
    '',
    '   ',
    'Nur Text',
    '€',
    '12,99',
    'Chauffeur 12,99',
  ];
  it.each(none)('keeps %j untouched', (input) => {
    expect(detectPrice(input)).toBeNull();
  });

  it('counts an amount out of range as ambiguity, never picks the other', () => {
    expect(detectPrice('Villa 1000000,00 € Rabatt 5,00 €')).toBeNull();
  });
  it('does not take a currency code that ends a word as a currency before the amount', () => {
    // "Chauffeur" ends in "eur" but is a word, so the trailing € still counts.
    expect(detectPrice('Chauffeur 12,99 €')).toEqual({
      text: 'Chauffeur',
      price: eur(1299),
    });
  });
});

describe('detectPrice – unrelated preceding numbers stay in the text', () => {
  it.each([
    ['Termin 13.11.2026 12,99 €', 'Termin 13.11.2026', 1299],
    ['Version 1.2.3 12,99 €', 'Version 1.2.3', 1299],
    ['Vitamin B12 12,99 €', 'Vitamin B12', 1299],
    ['Vitamin B12 299,00 €', 'Vitamin B12', 29_900],
    ['Artikel 1 12,99 €', 'Artikel 1', 1299],
    ['Artikel 123 12,99 €', 'Artikel 123', 1299],
    ['Artikel 2026 299,00 €', 'Artikel 2026', 29_900],
    ['Menge 2,5 12,99 €', 'Menge 2,5', 1299],
    ['Termin 13.11.2026 1.299,00 €', 'Termin 13.11.2026', 129_900],
  ])(
    'extracts only the supported price from %j',
    (input, text, amountMinor) => {
      expect(detectPrice(input)).toEqual({ text, price: eur(amountMinor) });
    },
  );

  it.each([
    'Termin 13.11.2026 12,99 € 2,49 €',
    'Version 1.2.3 12,99 EUR 2,49 USD',
    'Vitamin B12 12,99 € 2,49 €',
    'Artikel 1 12,99 € 2,49 €',
  ])('keeps multiple actual prices ambiguous in %j', (input) => {
    expect(detectPrice(input)).toBeNull();
  });
});

describe('detectPrice – unsupported grouping stays intact', () => {
  const separators = [' ', '\u00a0', '\u202f', "'", '’', '‘'];
  const cases = separators.flatMap((separator) =>
    ['299,00 €', '299.00 USD', '299,00 CHF'].flatMap((tail) => [
      `Milch 1${separator}${tail}`,
      `1${separator}${tail}`,
      `Milch 1${separator}234${separator}${tail} Rabatt`,
    ]),
  );
  it.each(cases)('never extracts a numeric tail from %j', (input) => {
    expect(detectPrice(input)).toBeNull();
  });
});

describe('detectPrice – quote-connected numeric tails stay intact', () => {
  const cases = ["'", '’', '‘'].flatMap((quote) =>
    ['1', '12', '123', '1234'].flatMap((left) =>
      ['9', '29', '299', '2999'].flatMap((right) =>
        [',', '.'].flatMap((decimal) =>
          ['€', '$', '£', ...PRICE_CURRENCIES].map(
            (currency) => `${left}${quote}${right}${decimal}00${currency}`,
          ),
        ),
      ),
    ),
  );

  it.each(cases)('never partially transforms %j', (expression) => {
    // A leading word must not make the quote a new numeric boundary.
    for (const text of [
      expression,
      `Sofa ${expression}`,
      `Sofa${expression}`,
    ]) {
      expect(detectPrice(text)).toBeNull();
      // An independent price may be lifted, but the entire quoted expression
      // must survive byte-for-byte, not become ambiguity or a truncated tail.
      expect(detectPrice(`${text} Rabatt 5,00 €`)).toEqual({
        text: `${text} Rabatt`,
        price: eur(500),
      });
    }
  });

  it.each(["'", '’', '‘'])(
    'allows %j as prose punctuation without a preceding digit',
    (quote) => {
      for (const text of [
        'Sofa ',
        'Sofa',
        'Termin 13.11.2026 ',
        'Version 1.2.3 ',
        'Vitamin B12 ',
      ]) {
        expect(detectPrice(`${text}${quote}12,99 €${quote}`)).toEqual({
          text: `${text}${quote} ${quote}`.trim(),
          price: eur(1299),
        });
      }
    },
  );
});

describe('detectPrice – robustness', () => {
  it('stays linear on pathological input (no regex backtracking)', () => {
    const inputs = [
      '1.'.repeat(1000),
      '1,2.'.repeat(500),
      '9'.repeat(2000),
      '0,00'.repeat(500),
      `${'1.000'.repeat(399)},00`,
      ' '.repeat(1999) + 'a',
      '- '.repeat(1000),
      '1,99 '.repeat(400) + '€',
      '€'.repeat(2000),
      `${'1'.repeat(1990)},99 €`,
      `${'a1,99 € '.repeat(250)}`,
    ];
    const started = performance.now();
    for (const input of inputs) detectPrice(input);
    const elapsed = performance.now() - started;
    // Quadratic behaviour would take seconds; linear takes milliseconds.
    expect(elapsed).toBeLessThan(500);
  });

  it('keeps the unrelated multi-line text and emoji intact', () => {
    expect(detectPrice('日本語\n東京 1.234,50 €\n終わり')).toEqual({
      text: '日本語\n東京\n終わり',
      price: eur(123_450),
    });
  });

  it('never returns blank text', () => {
    for (const input of ['- 1,00 €', ', 1,00 € ;', '\n1,00 €\n']) {
      expect(detectPrice(input)).toBeNull();
    }
  });
});

describe('parseMoneyInput (AC 12)', () => {
  const valid: readonly [string, number, PriceCurrency | null][] = [
    ['12,99', 1299, null],
    ['12.99', 1299, null],
    ['12,99 €', 1299, 'EUR'],
    ['12,99€', 1299, 'EUR'],
    ['  12,99  ', 1299, null],
    [`12,99${NBSP}€`, 1299, 'EUR'],
    ['12,99 eur', 1299, 'EUR'],
    ['9,50 CHF', 950, 'CHF'],
    ['3 $', 300, 'USD'],
    ['1.299,00', 129_900, null],
    ['1,299.00', 129_900, null],
    ['1.299', 129_900, null],
    ['12', 1200, null],
    ['12,5', 1250, null],
    ['12.5', 1250, null],
    ['0,05', 5, null],
    ['0', 0, null],
    ['007,50', 750, null],
    ['999999,99', PRICE_MAX_AMOUNT_MINOR, null],
  ];
  it.each(valid)('accepts %j', (input, amountMinor, currency) => {
    expect(parseMoneyInput(input)).toEqual({
      ok: true,
      amountMinor,
      currency,
    });
  });

  const invalid: readonly [string, string][] = [
    ['', 'empty'],
    ['   ', 'empty'],
    ['abc', 'format'],
    ['12,99 Euro', 'format'],
    ['€ 12,99', 'format'],
    ['€', 'format'],
    ['12,99,', 'format'],
    ['.5', 'format'],
    ['12,', 'format'],
    ['1e5', 'format'],
    ['12,345', 'decimals'],
    ['12,3456', 'decimals'],
    ['1,299', 'decimals'],
    ['1,299,000', 'decimals'],
    ['-5,00', 'negative'],
    ['1.2.3', 'format'],
    ['1,299,00', 'format'],
    ['1.29,00', 'format'],
    ['1000000', 'range'],
    ['1.299.000', 'range'],
    ['999999,995', 'decimals'],
    ['1000000,00', 'range'],
    ['123456789012', 'range'],
    ['1 2', 'format'],
    ['x'.repeat(100), 'format'],
  ];
  it.each(invalid)('rejects %j as %s', (input, error) => {
    expect(parseMoneyInput(input)).toEqual({ ok: false, error });
  });

  it('never goes through floating point', () => {
    // 0.07 * 100 = 7.000000000000001 in IEEE-754; 1.15 * 100 = 114.99999…
    expect(parseMoneyInput('0,07')).toMatchObject({ amountMinor: 7 });
    expect(parseMoneyInput('1,15')).toMatchObject({ amountMinor: 115 });
    expect(parseMoneyInput('4.35')).toMatchObject({ amountMinor: 435 });
  });
});

describe('money formatting (AC 10)', () => {
  it('formats de-DE with the currency behind the amount', () => {
    expect(formatPrice(eur(1299))).toBe(`12,99${NBSP}€`);
    expect(formatPrice({ amountMinor: 129_900, currency: 'USD' })).toBe(
      `1.299,00${NBSP}$`,
    );
    expect(formatPrice({ amountMinor: 5, currency: 'GBP' })).toBe(
      `0,05${NBSP}£`,
    );
    expect(formatPrice({ amountMinor: 950, currency: 'CHF' })).toBe(
      `9,50${NBSP}CHF`,
    );
    expect(formatPrice(eur(PRICE_MAX_AMOUNT_MINOR))).toBe(`999.999,99${NBSP}€`);
  });
  it('speaks the currency by name for screen readers', () => {
    expect(formatPriceSpoken(eur(1299))).toBe('12,99 Euro');
    expect(formatPriceSpoken({ amountMinor: 100, currency: 'USD' })).toMatch(
      /^1,00\s.*Dollar$/u,
    );
  });
  it('prefills the field with a plain amount that parses back', () => {
    for (const amountMinor of [0, 5, 199, 1299, 129_900, 99_999_999]) {
      const text = formatPriceInputAmount(eur(amountMinor));
      expect(text).not.toContain('.');
      expect(parseMoneyInput(text)).toMatchObject({ ok: true, amountMinor });
    }
  });

  it('formats en-GB with the currency ahead of the amount (#352)', () => {
    expect(formatPrice(eur(1250), 'en')).toBe('€12.50');
    expect(formatPrice({ amountMinor: 1250, currency: 'CHF' }, 'en')).toBe(
      `CHF${NBSP}12.50`,
    );
    expect(formatPrice({ amountMinor: 1250, currency: 'USD' }, 'en')).toBe(
      '$12.50',
    );
    expect(formatPrice({ amountMinor: 1250, currency: 'GBP' }, 'en')).toBe(
      '£12.50',
    );
  });
  it('prefills the English field with a dot amount', () => {
    expect(formatPriceInputAmount(eur(1299), 'en')).toBe('12.99');
  });
});

describe('price model', () => {
  it('lists the supported currencies once and recognises them', () => {
    expect(PRICE_CURRENCIES).toEqual(['EUR', 'USD', 'GBP', 'CHF']);
    expect(isPriceCurrency('EUR')).toBe(true);
    expect(isPriceCurrency('JPY')).toBe(false);
    expect(isPriceCurrency(undefined)).toBe(false);
  });
  it('validates prices and compares null-safe', () => {
    expect(isValidPrice(eur(0))).toBe(true);
    expect(isValidPrice(eur(PRICE_MAX_AMOUNT_MINOR + 1))).toBe(false);
    expect(isValidPrice(eur(-1))).toBe(false);
    expect(isValidPrice(eur(1.5))).toBe(false);
    expect(isValidPrice({ amountMinor: 1, currency: 'JPY' })).toBe(false);
    expect(pricesEqual(undefined, null)).toBe(true);
    expect(pricesEqual(eur(1), undefined)).toBe(false);
    expect(pricesEqual(eur(1), eur(1))).toBe(true);
    expect(pricesEqual(eur(1), { amountMinor: 1, currency: 'USD' })).toBe(
      false,
    );
  });
});

describe('price in the wire contract (AC 1, 4)', () => {
  const validate = new Ajv({ strict: true }).compile(onlineCommandSchema);
  const create = (content: unknown) => ({
    kind: 'create',
    type: 'item',
    content,
  });

  it('accepts an item with and without price', () => {
    expect(validate(create({ text: 'a', checked: false }))).toBe(true);
    for (const currency of PRICE_CURRENCIES) {
      expect(
        validate(
          create({
            text: 'a',
            checked: false,
            price: { amountMinor: 1, currency },
          }),
        ),
      ).toBe(true);
    }
    expect(
      validate(
        create({
          text: 'a',
          checked: false,
          price: { amountMinor: 0, currency: 'EUR' },
        }),
      ),
    ).toBe(true);
    expect(
      validate(
        create({
          text: 'a',
          checked: false,
          price: { amountMinor: PRICE_MAX_AMOUNT_MINOR, currency: 'EUR' },
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ['float amount', { amountMinor: 1.5, currency: 'EUR' }],
    ['negative amount', { amountMinor: -1, currency: 'EUR' }],
    [
      'amount above the maximum',
      { amountMinor: PRICE_MAX_AMOUNT_MINOR + 1, currency: 'EUR' },
    ],
    ['string amount', { amountMinor: '199', currency: 'EUR' }],
    ['unknown currency', { amountMinor: 1, currency: 'JPY' }],
    ['lower-case currency', { amountMinor: 1, currency: 'eur' }],
    ['missing currency', { amountMinor: 1 }],
    ['missing amount', { currency: 'EUR' }],
    ['extra field', { amountMinor: 1, currency: 'EUR', note: 'x' }],
    ['null price', null],
    ['string price', '12,99 €'],
  ])('rejects %s', (_name, price) => {
    expect(validate(create({ text: 'a', checked: false, price }))).toBe(false);
  });

  it('never allows a price on a heading', () => {
    expect(
      validate({
        kind: 'create',
        type: 'heading',
        content: { text: 'H', price: eur(100) },
      }),
    ).toBe(false);
    expect(
      validate({
        kind: 'edit',
        entryId: 'h',
        type: 'heading',
        content: { text: 'H', price: eur(100) },
      }),
    ).toBe(false);
  });

  it('carries the price on edit commands like text and checkmark', () => {
    expect(
      validate({
        kind: 'edit',
        entryId: 'e',
        type: 'item',
        content: { text: 'a', checked: true, price: eur(1299) },
      }),
    ).toBe(true);
  });
});
