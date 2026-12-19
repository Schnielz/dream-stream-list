import {
  PRICE_CURRENCIES,
  formatPrice,
  formatPriceSpoken,
  type Entry,
  type Language,
  type Price,
} from '@dream-stream/contracts';

/**
 * #240: sums of entry prices per heading section and for the selection.
 * Pure, no DOM. Money stays whole minor units per currency; there is no
 * conversion. Totals are plain `number`s: a single price is at most
 * `PRICE_MAX_AMOUNT_MINOR` (≈ 10^8), so a sum stays exact up to 2^53 – more
 * than 9·10^7 maximal prices. Beyond that the total saturates at
 * `Number.MAX_SAFE_INTEGER` instead of silently losing precision (unreachable
 * in practice, but never a wrong number). `formatPrice` does not validate the
 * range, so totals above the single-price limit format correctly.
 */

/** One of the listed currencies' totals, in `PRICE_CURRENCIES` order. */
export function sumPrices(prices: Iterable<Price>): Price[] {
  const totals = new Map<Price['currency'], number>();
  for (const { amountMinor, currency } of prices) {
    const next = (totals.get(currency) ?? 0) + amountMinor;
    totals.set(currency, Math.min(next, Number.MAX_SAFE_INTEGER));
  }
  return PRICE_CURRENCIES.flatMap((currency) => {
    const amountMinor = totals.get(currency);
    return amountMinor === undefined ? [] : [{ amountMinor, currency }];
  });
}

const priceOf = (entry: Entry): Price | undefined =>
  entry.type === 'item' ? entry.content.price : undefined;

/**
 * Open amounts per heading: a section is a heading plus the items up to the
 * next heading; items before the first heading have none. Only sections with
 * at least one open (unchecked) priced item appear in the map.
 * `isChecked` supplies the checked state shown in the UI (e.g. unsent checks).
 */
export function sectionSums(
  entries: readonly Entry[],
  isChecked: (entry: Entry) => boolean,
): Map<string, Price[]> {
  const result = new Map<string, Price[]>();
  let headingId: string | null = null;
  let open: Price[] = [];
  const flush = () => {
    if (headingId !== null && open.length > 0)
      result.set(headingId, sumPrices(open));
  };
  for (const entry of entries) {
    if (entry.type === 'heading') {
      flush();
      headingId = entry.entryId;
      open = [];
      continue;
    }
    const price = priceOf(entry);
    if (headingId !== null && price && !isChecked(entry)) open.push(price);
  }
  flush();
  return result;
}

/** Sum of the selected items' prices, independent of the checked state. */
export function selectionSum(
  entries: readonly Entry[],
  selected: ReadonlySet<string>,
): Price[] {
  const prices: Price[] = [];
  for (const entry of entries) {
    const price = priceOf(entry);
    if (price && selected.has(entry.entryId)) prices.push(price);
  }
  return sumPrices(prices);
}

export interface SumView {
  /** Visible text: `Σ 12,99 € · 5,00 $` (sigma) or `12,99 € · 5,00 $`. */
  readonly text: string;
  /** Spoken amounts without a label: `12,99 Euro und 5,00 US-Dollar`. */
  readonly spoken: string;
}

/** `sigma` prefixes „Σ “ (selection bar); heading chips show the bare amount. */
export function formatSum(
  sums: readonly Price[],
  sigma = true,
  language: Language = 'de',
): SumView {
  return {
    text: `${sigma ? 'Σ ' : ''}${sums.map((price) => formatPrice(price, language)).join(' · ')}`,
    spoken: sums
      .map((price) => formatPriceSpoken(price, language))
      .join(' und '),
  };
}
