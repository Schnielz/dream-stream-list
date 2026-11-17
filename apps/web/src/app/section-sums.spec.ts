import type { Entry, Price } from '@dream-stream/contracts';
import { PRICE_MAX_AMOUNT_MINOR } from '@dream-stream/contracts';
import { describe, expect, it } from 'vitest';
import {
  ACCENT_COLORS,
  contrastRatio,
  oklchToLinearSrgb,
  relativeLuminance,
} from './accent';
import {
  formatSum,
  sectionSums,
  selectionSum,
  sumPrices,
} from './section-sums';

/** #240: pure sums per heading section and for the selection. */

const price = (amountMinor: number, currency: Price['currency'] = 'EUR') => ({
  amountMinor,
  currency,
});
const item = (entryId: string, p?: Price, checked = false): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: entryId, checked, ...(p ? { price: p } : {}) },
});
const heading = (entryId: string): Entry => ({
  entryId,
  streamId: 's',
  type: 'heading',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text: entryId },
});
const open = (entry: Entry) =>
  entry.type === 'item' ? entry.content.checked : false;

describe('sectionSums (#240 AC 1–3, 5, 8)', () => {
  it('sums open priced items up to the next heading', () => {
    const sums = sectionSums(
      [
        heading('h1'),
        item('a', price(1000)),
        item('b', price(299)),
        heading('h2'),
        item('c', price(500)),
      ],
      open,
    );
    expect(sums.get('h1')).toEqual([price(1299)]);
    expect(sums.get('h2')).toEqual([price(500)]);
  });

  it('gives items before the first heading no sum', () => {
    const sums = sectionSums(
      [item('a', price(1000)), heading('h1'), item('b', price(1))],
      open,
    );
    expect([...sums.keys()]).toEqual(['h1']);
  });

  it('leaves sections without any open price out of the map', () => {
    const sums = sectionSums(
      [
        heading('empty'),
        heading('noprice'),
        item('a'),
        heading('alldone'),
        item('b', price(100), true),
      ],
      open,
    );
    expect(sums.size).toBe(0);
  });

  it('skips checked items but keeps the rest', () => {
    const sums = sectionSums(
      [heading('h'), item('a', price(100), true), item('b', price(250))],
      open,
    );
    expect(sums.get('h')).toEqual([price(250)]);
  });

  it('uses the injected checked state (e.g. unsent checks)', () => {
    const sums = sectionSums(
      [heading('h'), item('a', price(100)), item('b', price(250))],
      (entry) => entry.entryId === 'a',
    );
    expect(sums.get('h')).toEqual([price(250)]);
  });

  it('counts a zero price as a price (section shown with 0,00)', () => {
    const sums = sectionSums([heading('h'), item('a', price(0))], open);
    expect(sums.get('h')).toEqual([price(0)]);
  });

  it('sums per currency in the fixed currency order, never converting', () => {
    const sums = sectionSums(
      [
        heading('h'),
        item('a', price(100, 'CHF')),
        item('b', price(200, 'USD')),
        item('c', price(300, 'EUR')),
        item('d', price(400, 'USD')),
        item('e', price(500, 'GBP')),
      ],
      open,
    );
    expect(sums.get('h')).toEqual([
      price(300, 'EUR'),
      price(600, 'USD'),
      price(500, 'GBP'),
      price(100, 'CHF'),
    ]);
  });

  it('is exact where floats are not (0,10 € ten times)', () => {
    const entries = [
      heading('h'),
      ...Array.from({ length: 10 }, (_, i) => item(`i${i}`, price(10))),
    ];
    expect(sectionSums(entries, open).get('h')).toEqual([price(100)]);
  });

  it('moves an amount with its entry to the other section', () => {
    const before = [heading('a'), item('x', price(100)), heading('b')];
    const after = [heading('a'), heading('b'), item('x', price(100))];
    expect(sectionSums(before, open).has('b')).toBe(false);
    expect(sectionSums(after, open).get('b')).toEqual([price(100)]);
  });
});

describe('sumPrices large totals', () => {
  it('exceeds PRICE_MAX_AMOUNT_MINOR without precision loss', () => {
    const total = sumPrices(
      Array.from({ length: 1000 }, () => price(PRICE_MAX_AMOUNT_MINOR)),
    );
    expect(total).toEqual([price(PRICE_MAX_AMOUNT_MINOR * 1000)]);
    expect(Number.isSafeInteger(total[0]!.amountMinor)).toBe(true);
  });

  it('saturates at the largest safe integer instead of rounding', () => {
    const total = sumPrices([
      price(Number.MAX_SAFE_INTEGER),
      price(Number.MAX_SAFE_INTEGER),
    ]);
    expect(total).toEqual([price(Number.MAX_SAFE_INTEGER)]);
  });

  it('formats a total above the single-price limit', () => {
    expect(formatSum([price(PRICE_MAX_AMOUNT_MINOR * 1000)]).text).toBe(
      `Σ ${(99_999_999_000 / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })}\u00a0€`,
    );
  });
});

describe('selectionSum (#240 AC 6)', () => {
  const entries = [
    heading('h'),
    item('a', price(100)),
    item('b', price(250), true),
    item('c'),
    item('d', price(5, 'USD')),
  ];
  it('counts selected items regardless of the checked state', () => {
    expect(selectionSum(entries, new Set(['a', 'b']))).toEqual([price(350)]);
  });
  it('ignores selected headings and items without price', () => {
    expect(selectionSum(entries, new Set(['h', 'c']))).toEqual([]);
  });
  it('is empty for an empty selection and ignores unknown ids', () => {
    expect(selectionSum(entries, new Set())).toEqual([]);
    expect(selectionSum(entries, new Set(['zz']))).toEqual([]);
  });
  it('groups currencies in the fixed order', () => {
    expect(selectionSum(entries, new Set(['d', 'a']))).toEqual([
      price(100),
      price(5, 'USD'),
    ]);
  });
});

describe('formatSum (#240 AC 5, 9)', () => {
  it('joins currencies with " · " and speaks the amounts', () => {
    const view = formatSum([price(1299), price(500, 'USD')]);
    expect(view.text).toBe('Σ 12,99\u00a0€ · 5,00\u00a0$');
    expect(view.spoken).toBe('12,99 Euro und 5,00 US-Dollar');
  });
});

/**
 * #240 AC 10: the sum text is `--ink-2` (oklch 38 % 0.02) on the heading chip
 * (`--paper`, white) and on the selection bar (`--accent-soft`, oklch
 * 96.5 % 0.022). Mirrors styles.css; at least 4.5:1 in every accent.
 */
describe('sum text contrast per accent colour (#240 AC 10)', () => {
  const luminance = (l: number, c: number, h: number) =>
    relativeLuminance(oklchToLinearSrgb(l, c, h));
  for (const color of ACCENT_COLORS) {
    it(`reaches 4.5:1 for ${color.id}`, () => {
      const ink = luminance(0.38, 0.02, color.hue);
      expect(contrastRatio(ink, 1)).toBeGreaterThanOrEqual(4.5);
      const bar = luminance(0.965, 0.022, color.hue);
      expect(contrastRatio(ink, bar)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
