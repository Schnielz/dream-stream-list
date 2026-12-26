/**
 * Entry price (#202): currency list, money formatting/parsing and the pure
 * detection of a price in entry text. Money is always whole minor units
 * (cents) plus an ISO code – never a floating-point number. No DOM, no I/O;
 * the web app and tests import these exactly as the server does.
 */
import type { Language } from './language.js';
import { maskMarkers, removeFromMarkdown, stripMarkdown } from './markdown.js';

/** The only place that lists supported currencies; extend here. */
export const PRICE_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF'] as const;
export type PriceCurrency = (typeof PRICE_CURRENCIES)[number];
export const DEFAULT_PRICE_CURRENCY: PriceCurrency = 'EUR';
/** 0 … 999 999,99 in the currency's main unit. */
export const PRICE_MAX_AMOUNT_MINOR = 99_999_999;

export interface Price {
  readonly amountMinor: number;
  readonly currency: PriceCurrency;
}

const SYMBOL_CURRENCY: Readonly<Record<string, PriceCurrency>> = {
  '€': 'EUR',
  $: 'USD',
  '£': 'GBP',
};
/** Longest first is irrelevant: all codes have three letters. */
const CODE_LENGTH = 3;

export function isPriceCurrency(value: unknown): value is PriceCurrency {
  return (
    typeof value === 'string' &&
    (PRICE_CURRENCIES as readonly string[]).includes(value)
  );
}

export function isValidPrice(value: unknown): value is Price {
  if (typeof value !== 'object' || value === null) return false;
  const { amountMinor, currency } = value as Record<string, unknown>;
  return (
    typeof amountMinor === 'number' &&
    Number.isInteger(amountMinor) &&
    amountMinor >= 0 &&
    amountMinor <= PRICE_MAX_AMOUNT_MINOR &&
    isPriceCurrency(currency)
  );
}

/** Null-safe value comparison (absent price equals absent price). */
export function pricesEqual(
  a: Price | null | undefined,
  b: Price | null | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  return a.amountMinor === b.amountMinor && a.currency === b.currency;
}

// --- Formatting -----------------------------------------------------------

/** Decimal string of whole minor units, e.g. 1299 → "12.99" (integer math only). */
function decimalString(amountMinor: number): string {
  const whole = Math.floor(amountMinor / 100);
  const cents = amountMinor % 100;
  return `${whole}.${String(cents).padStart(2, '0')}`;
}

const formatters = new Map<string, Intl.NumberFormat>();
function formatterFor(
  currency: PriceCurrency,
  display: 'symbol' | 'name',
  language: Language,
): Intl.NumberFormat {
  const key = `${currency}/${display}/${language}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    const symbolDisplay = language === 'en' ? 'narrowSymbol' : 'symbol';
    formatter = new Intl.NumberFormat(language === 'en' ? 'en-US' : 'de-DE', {
      style: 'currency',
      currency,
      currencyDisplay: display === 'symbol' ? symbolDisplay : display,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    formatters.set(key, formatter);
  }
  return formatter;
}
/** `Intl.NumberFormat#format` accepts exact decimal strings (ES2023). */
function formatDecimal(formatter: Intl.NumberFormat, decimal: string): string {
  return (formatter as unknown as { format(value: string): string }).format(
    decimal,
  );
}

/** Visible chip text: de-DE `12,99 €` (nbsp); en-GB `€12.99`/`CHF 12.99`. */
export function formatPrice(price: Price, language: Language = 'de'): string {
  return formatDecimal(
    formatterFor(price.currency, 'symbol', language),
    decimalString(price.amountMinor),
  );
}

/** Spoken form for screen readers: `12,99 Euro` / en-GB `12.99 euros`. */
export function formatPriceSpoken(
  price: Price,
  language: Language = 'de',
): string {
  return formatDecimal(
    formatterFor(price.currency, 'name', language),
    decimalString(price.amountMinor),
  );
}

/** Plain editable amount, no grouping/currency: de `12,99`, en `12.99`. */
export function formatPriceInputAmount(
  price: Price,
  language: Language = 'de',
): string {
  const decimal = decimalString(price.amountMinor);
  return language === 'en' ? decimal : decimal.replace('.', ',');
}

// --- Parsing the explicit price field ------------------------------------

export type MoneyParseError =
  'empty' | 'format' | 'decimals' | 'negative' | 'range';
export type MoneyParseResult =
  | {
      readonly ok: true;
      readonly amountMinor: number;
      /** Currency typed with the amount (`€`, `EUR`), else null. */
      readonly currency: PriceCurrency | null;
    }
  | { readonly ok: false; readonly error: MoneyParseError };

const INPUT_MAX_LENGTH = 40;
const isDigit = (char: string | undefined): boolean =>
  char !== undefined && char >= '0' && char <= '9';
const allDigits = (text: string): boolean => {
  if (text.length === 0) return false;
  for (const char of text) if (!isDigit(char)) return false;
  return true;
};
const isSpace = (char: string): boolean => /\s/u.test(char);

/** Currency written after the amount (`€`, `EUR`, case-insensitive), if any. */
function splitTrailingCurrency(text: string): {
  readonly rest: string;
  readonly currency: PriceCurrency | null;
} {
  const last = text.at(-1);
  if (last !== undefined && SYMBOL_CURRENCY[last]) {
    return { rest: text.slice(0, -1), currency: SYMBOL_CURRENCY[last] };
  }
  const code = text.slice(-CODE_LENGTH).toUpperCase();
  if (text.length > CODE_LENGTH && isPriceCurrency(code)) {
    return { rest: text.slice(0, -CODE_LENGTH), currency: code };
  }
  return { rest: text, currency: null };
}

/** Groups of exactly three digits after a leading group of one to three. */
function isGroupedDigits(groups: readonly string[]): boolean {
  const [first, ...others] = groups;
  if (first === undefined || first.length < 1 || first.length > 3) return false;
  if (!allDigits(first)) return false;
  // `0.123` is no thousands grouping.
  if (others.length > 0 && first.startsWith('0')) return false;
  return others.every((group) => group.length === 3 && allDigits(group));
}

function toMinor(whole: string, cents: string): MoneyParseResult {
  const trimmed = whole.replace(/^0+(?=\d)/u, '');
  if (trimmed.length > 8) return { ok: false, error: 'range' };
  const amountMinor = Number(trimmed) * 100 + Number(cents.padEnd(2, '0'));
  if (amountMinor > PRICE_MAX_AMOUNT_MINOR)
    return { ok: false, error: 'range' };
  return { ok: true, amountMinor, currency: null };
}

/**
 * Parses what a person types into the price field: `12,99`, `12.99`,
 * `12,99 €`, `1.299,00`, `1,299.00`, `12`, `12,5` (one or two decimals).
 * Splits the decimal string – no `parseFloat`, no float math.
 */
export function parseMoneyInput(raw: string): MoneyParseResult {
  const text = raw.replace(/[\s\u00a0\u202f]+/gu, ' ').trim();
  if (text.length === 0) return { ok: false, error: 'empty' };
  if (text.length > INPUT_MAX_LENGTH) return { ok: false, error: 'format' };
  if (text.startsWith('-') || text.startsWith('−'))
    return { ok: false, error: 'negative' };
  const { rest, currency } = splitTrailingCurrency(text);
  const number = rest.trim();
  if (number.length === 0) return { ok: false, error: 'format' };
  for (const char of number)
    if (!isDigit(char) && char !== '.' && char !== ',')
      return { ok: false, error: 'format' };
  if (!isDigit(number[0]) || !isDigit(number.at(-1)))
    return { ok: false, error: 'format' };
  const result = parseNumber(number);
  if (!result.ok) return result;
  return { ...result, currency };
}

function parseNumber(number: string): MoneyParseResult {
  if (allDigits(number)) return toMinor(number, '');
  const lastDot = number.lastIndexOf('.');
  const lastComma = number.lastIndexOf(',');
  const lastSeparator = Math.max(lastDot, lastComma);
  const decimalChar = number[lastSeparator]!;
  const groupChar = decimalChar === ',' ? '.' : ',';
  const tail = number.slice(lastSeparator + 1);
  const head = number.slice(0, lastSeparator);
  const headHasDecimalChar = head.includes(decimalChar);
  const headHasGroupChar = head.includes(groupChar);

  // Only one kind of separator, possibly repeated: `1.299.000` is grouping
  // when every group has three digits (a dot, German reading); `1,299`
  // stays ambiguous and is rejected as too many decimals.
  if (headHasDecimalChar || (!headHasGroupChar && tail.length === 3)) {
    const groups = number.split(decimalChar);
    if (decimalChar === '.' && isGroupedDigits(groups))
      return toMinor(groups.join(''), '');
    return { ok: false, error: tail.length > 2 ? 'decimals' : 'format' };
  }
  if (tail.length < 1) return { ok: false, error: 'format' };
  if (tail.length > 2) return { ok: false, error: 'decimals' };
  if (!allDigits(tail)) return { ok: false, error: 'format' };
  if (head.length === 0) return { ok: false, error: 'format' };
  if (!headHasGroupChar) {
    return allDigits(head)
      ? toMinor(head, tail)
      : { ok: false, error: 'format' };
  }
  const groups = head.split(groupChar);
  if (!isGroupedDigits(groups)) return { ok: false, error: 'format' };
  return toMinor(groups.join(''), tail);
}

// --- Detection in entry text ---------------------------------------------

export interface PriceDetection {
  /** Entry text without the price (never blank). */
  readonly text: string;
  readonly price: Price;
}

const isSeparator = (char: string): boolean =>
  char === '-' ||
  char === '–' ||
  char === '—' ||
  char === ':' ||
  char === ',' ||
  char === ';';
const isGap = (char: string): boolean =>
  char === ' ' || char === '\u00a0' || char === '\u202f';
const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}\p{M}_]/u.test(char);

/** Word boundaries use full Unicode code points, not half a surrogate pair. */
function characterBefore(text: string, index: number): string | undefined {
  if (index === 0) return undefined;
  const last = text.charCodeAt(index - 1);
  return last >= 0xdc00 && last <= 0xdfff
    ? text.slice(Math.max(0, index - 2), index)
    : text[index - 1];
}
function characterAt(text: string, index: number): string | undefined {
  const point = text.codePointAt(index);
  return point === undefined ? undefined : String.fromCodePoint(point);
}

interface Candidate {
  readonly start: number;
  readonly end: number;
  readonly whole: string;
  readonly cents: string;
  readonly currency: PriceCurrency;
}

/**
 * Number with exactly two decimals: plain (`12,99`, `12.99`) or grouped
 * (`1.299,00`, `1,299.00`); #211 also a whole amount: plain (`5`) or dot
 * grouped in threes (`1.299`, read like the price field). `1,299` stays
 * ambiguous. The whole token between non-number characters must have this
 * shape, so dates (`13.11.2026`) and versions (`1.2.3`) fail. Callers only
 * accept it with a currency right behind it.
 */
function parseDetectedNumber(
  token: string,
): { whole: string; cents: string } | null {
  if (allDigits(token)) return { whole: token, cents: '' };
  if (!token.includes(',')) {
    const groups = token.split('.');
    if (groups.length > 1 && isGroupedDigits(groups))
      return { whole: groups.join(''), cents: '' };
  }
  const lastDot = token.lastIndexOf('.');
  const lastComma = token.lastIndexOf(',');
  const lastSeparator = Math.max(lastDot, lastComma);
  if (lastSeparator < 1 || token.length - lastSeparator - 1 !== 2) return null;
  const decimalChar = token[lastSeparator]!;
  const groupChar = decimalChar === ',' ? '.' : ',';
  const head = token.slice(0, lastSeparator);
  const cents = token.slice(lastSeparator + 1);
  if (head.includes(decimalChar)) return null;
  if (!head.includes(groupChar)) {
    return allDigits(head) ? { whole: head, cents } : null;
  }
  const groups = head.split(groupChar);
  return isGroupedDigits(groups) ? { whole: groups.join(''), cents } : null;
}

/** Currency right after the amount (optional single space) and its end. */
function readCurrencyAfter(
  text: string,
  from: number,
): { currency: PriceCurrency; end: number } | null {
  let index = from;
  const gap = text[index];
  if (gap !== undefined && isGap(gap)) index += 1;
  const symbol = text[index];
  if (symbol !== undefined && SYMBOL_CURRENCY[symbol]) {
    const end = index + 1;
    return endsCleanly(text, end)
      ? { currency: SYMBOL_CURRENCY[symbol], end }
      : null;
  }
  const code = text.slice(index, index + CODE_LENGTH).toUpperCase();
  if (isPriceCurrency(code)) {
    const end = index + CODE_LENGTH;
    return endsCleanly(text, end) ? { currency: code, end } : null;
  }
  return null;
}

/** No letter/digit (`€uro`, `EURO`) and no unit slash (`€/kg`) directly after. */
function endsCleanly(text: string, end: number): boolean {
  const next = characterAt(text, end);
  return !isWordChar(next) && next !== '/';
}

/**
 * #353: a currency SYMBOL (never a code: `EUR 12,99` stays unsupported,
 * too easily confused with ordinary words) directly before the amount,
 * with or without one gap (`€12.50`, `€ 12.50`). No letter/digit right
 * before the symbol (`A€12.50`). Used only when no currency follows the
 * amount – when one does, that stays authoritative (`€12.50 EUR`).
 */
function readCurrencyBefore(
  text: string,
  start: number,
): { readonly currency: PriceCurrency; readonly start: number } | null {
  let index = start;
  const gap = characterBefore(text, index);
  if (gap !== undefined && isGap(gap)) index -= 1;
  const symbolIndex = index - 1;
  const symbol = characterAt(text, symbolIndex);
  if (symbol === undefined || !SYMBOL_CURRENCY[symbol]) return null;
  if (isWordChar(characterBefore(text, symbolIndex))) return null;
  return { currency: SYMBOL_CURRENCY[symbol], start: symbolIndex };
}

/** A currency symbol or code written before the amount (`€ 12,99`). */
function currencyPrecedes(
  text: string,
  start: number,
  previousCandidateEnd: number,
): boolean {
  let index = start;
  while (index > previousCandidateEnd && isGap(text[index - 1]!)) index -= 1;
  // A suffix already consumed by the previous amount is not a prefix of
  // this one: `1,99 € 2,49 €` has TWO candidates and must stay ambiguous.
  const previous = index > previousCandidateEnd ? text[index - 1] : undefined;
  if (previous !== undefined && SYMBOL_CURRENCY[previous]) return true;
  if (index - previousCandidateEnd >= CODE_LENGTH) {
    const code = text.slice(index - CODE_LENGTH, index).toUpperCase();
    // `Chauffeur 12,99 €`: a code inside a word is no currency.
    if (
      isPriceCurrency(code) &&
      !isWordChar(characterBefore(text, index - CODE_LENGTH))
    )
      return true;
  }
  return false;
}

function findCandidates(text: string): Candidate[] {
  const candidates: Candidate[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (!isDigit(char)) {
      index += 1;
      continue;
    }
    // Keep unsupported thousands grouping intact, but do not join unrelated
    // dates, versions, alphanumeric suffixes or standalone numbers to a price.
    // Only a standalone 1–3 digit group followed by exactly three digits can
    // cross a grouping gap/quote; dots/commas end this grouping eligibility.
    let end = index;
    let groupDigits = 0;
    let canGroup = !isWordChar(characterBefore(text, index));
    while (end < text.length) {
      const c = text[end]!;
      if (isDigit(c)) {
        groupDigits += 1;
      } else if (c === '.' || c === ',') {
        canGroup = false;
      } else if (
        canGroup &&
        groupDigits >= 1 &&
        groupDigits <= 3 &&
        (isGap(c) || c === "'" || c === '’' || c === '‘') &&
        isDigit(text[end + 1]) &&
        isDigit(text[end + 2]) &&
        isDigit(text[end + 3]) &&
        !isDigit(text[end + 4])
      ) {
        groupDigits = 0;
      } else break;
      end += 1;
    }
    const start = index;
    index = end;
    const before = characterBefore(text, start);
    // Letters before (`A12,99 €`) or a minus sign directly before (`-5,00 €`).
    if (isWordChar(before) || before === '-' || before === '−') continue;
    // A quote between digits belongs to the numeric expression, even when
    // either group is malformed or the first group touches a word. Never
    // restart after it and lift only the tail; prose quotes remain boundaries.
    if (
      (before === "'" || before === '’' || before === '‘') &&
      isDigit(text[start - 2])
    )
      continue;
    const token = text.slice(start, end);
    const number = parseDetectedNumber(token);
    if (!number) continue;
    const currency = readCurrencyAfter(text, end);
    if (currency) {
      if (currencyPrecedes(text, start, candidates.at(-1)?.end ?? 0)) continue;
      candidates.push({
        start,
        end: currency.end,
        whole: number.whole,
        cents: number.cents,
        currency: currency.currency,
      });
      continue;
    }
    // #353: no trailing currency – a leading symbol still makes it a
    // candidate (`€12.50`, `€ 12.50`).
    const leadingCurrency = readCurrencyBefore(text, start);
    if (!leadingCurrency) continue;
    candidates.push({
      start: leadingCurrency.start,
      end,
      whole: number.whole,
      cents: number.cents,
      currency: leadingCurrency.currency,
    });
  }
  return candidates;
}

/** Cuts the span, joins both sides without double gaps, trims edge separators. */
function removeSpan(text: string, start: number, end: number): string {
  let left = start;
  while (left > 0 && isSpace(text[left - 1]!)) left -= 1;
  const leftWhitespace = text.slice(left, start);
  // A separator touching the removed span (`Kaffee - 7,49 €`) goes with it.
  let cut = left;
  while (cut > 0 && (isSeparator(text[cut - 1]!) || isSpace(text[cut - 1]!)))
    cut -= 1;
  let right = end;
  while (right < text.length && isSpace(text[right]!)) right += 1;
  const rightWhitespace = text.slice(end, right);
  const head = text.slice(0, cut);
  const tail = text.slice(right);
  const newline = /[\r\n]/u.test(leftWhitespace + rightWhitespace);
  let joined: string;
  if (head.length === 0 || tail.length === 0) joined = head + tail;
  else if (isClosingPunctuation(tail[0]!) && !newline) joined = head + tail;
  else joined = head + (newline ? '\n' : ' ') + tail;
  return trimEdges(joined);
}

const isClosingPunctuation = (char: string): boolean =>
  char === ',' || char === ';' || char === ':' || char === '.' || char === ')';

function trimEdges(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && (isSpace(text[from]!) || isSeparator(text[from]!)))
    from += 1;
  while (to > from && (isSpace(text[to - 1]!) || isSeparator(text[to - 1]!)))
    to -= 1;
  return text.slice(from, to);
}

/**
 * #202 AC 5–8: exactly one amount with two decimals and a currency behind
 * it is lifted out of the text; #211: a whole amount (`5 €`) counts as
 * well; #353: a currency SYMBOL (never a code) directly before the amount
 * also counts, when none follows it (`€12.50`, `€ 12.50`, `$5`, `£3.50`) –
 * detection is language-independent, `12.50 EUR` (dot decimal + code) was
 * already supported before #353. Several amounts, an amount that would
 * leave no text, or a value out of range keep everything in the text
 * (`null`).
 * Runs in linear time (hand-written scanner, no backtracking regex).
 */
export function detectPrice(text: string): PriceDetection | null {
  const candidates = findCandidates(maskMarkers(text));
  const [only] = candidates;
  if (candidates.length !== 1 || !only) return null;
  const parsed = toMinor(only.whole, only.cents);
  if (!parsed.ok) return null;
  const remaining = removeFromMarkdown(text, [only], (value, [span]) =>
    span ? removeSpan(value, span.start, span.end) : value,
  );
  if (remaining === null || stripMarkdown(remaining).trim().length === 0)
    return null;
  return {
    text: remaining,
    price: { amountMinor: parsed.amountMinor, currency: only.currency },
  };
}
