import { describe, expect, it } from 'vitest';
import {
  SHARE_TEXT_LIMIT,
  extractSharedUrl,
  interpretShare,
  shareParamsFromSearch,
} from './share-target';

describe('extractSharedUrl (#216)', () => {
  const table: Array<{
    name: string;
    params: { title?: string; text?: string; url?: string };
    url: string | null;
    rest: string;
  }> = [
    {
      name: 'url field wins over text and title',
      params: {
        title: 'Titel https://title.example/t',
        text: 'https://text.example/x',
        url: 'https://url.example/u',
      },
      url: 'https://url.example/u',
      rest: '',
    },
    {
      name: 'URL in text behind prefix text (Android browsers)',
      params: { text: 'Schau mal https://example.com/a?b=1 toll' },
      url: 'https://example.com/a?b=1',
      rest: 'Schau mal toll',
    },
    {
      name: 'URL only in title',
      params: { title: 'Rezept http://example.com/r' },
      url: 'http://example.com/r',
      rest: 'Rezept',
    },
    {
      name: 'several URLs: the first one',
      params: { text: 'a https://one.example/1 b https://two.example/2' },
      url: 'https://one.example/1',
      rest: 'a b https://two.example/2',
    },
    {
      name: 'no URL at all',
      params: { title: 'Milch', text: 'zwei Liter' },
      url: null,
      rest: '',
    },
    {
      name: 'javascript: in url falls through to text',
      params: { url: 'javascript:alert(1)', text: 'https://ok.example/' },
      url: 'https://ok.example/',
      rest: '',
    },
    {
      name: 'javascript:, data:, intent:, ftp: are never a URL',
      params: {
        url: 'javascript:alert(1)',
        text: 'data:text/html,<b>x</b> intent://scan/#Intent;end ftp://x.example/',
      },
      url: null,
      rest: '',
    },
    {
      name: 'trailing sentence punctuation is not part of the URL',
      params: { text: 'Siehe https://example.com/x. Danach mehr' },
      url: 'https://example.com/x',
      rest: 'Siehe . Danach mehr',
    },
    {
      name: 'URL in brackets keeps a balanced bracket in the URL',
      params: { text: '(https://de.wikipedia.org/wiki/Alien_(Film))' },
      url: 'https://de.wikipedia.org/wiki/Alien_(Film)',
      rest: '',
    },
    {
      name: 'case-insensitive scheme, URL stays as written',
      params: { text: 'HTTPS://Example.com/Path' },
      url: 'HTTPS://Example.com/Path',
      rest: '',
    },
    {
      name: 'credentials in the URL are refused',
      params: { text: 'https://user:pw@example.com/' },
      url: null,
      rest: '',
    },
    {
      name: 'scheme without host is refused',
      params: { text: 'https:// und http://' },
      url: null,
      rest: '',
    },
    {
      name: 'empty and missing fields',
      params: { title: '', text: '   ', url: '' },
      url: null,
      rest: '',
    },
  ];
  it.each(table)('$name', ({ params, url, rest }) => {
    const found = extractSharedUrl(params);
    expect(found.url).toBe(url);
    if (url) expect(found.rest).toBe(rest);
  });

  it('is linear on pathological input (no backtracking)', () => {
    const pathological = [
      `http://${'a.'.repeat(50_000)}`,
      `${'http://'.repeat(30_000)}x`,
      `${' '.repeat(100_000)}x`,
      `${'(['.repeat(50_000)}https://example.com/${')]'.repeat(50_000)}`,
      `${'h'.repeat(200_000)}`,
    ];
    const started = performance.now();
    for (const text of pathological) {
      extractSharedUrl({ title: text, text, url: text });
      interpretShare({ title: text, text, url: text });
    }
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe('interpretShare (#216)', () => {
  it('suggests title plus URL', () => {
    expect(
      interpretShare({
        title: 'Kuchenrezept',
        text: 'https://example.com/kuchen',
      }),
    ).toEqual({
      url: 'https://example.com/kuchen',
      text: 'Kuchenrezept\nhttps://example.com/kuchen',
      truncated: false,
    });
  });

  it('uses the URL alone when no other text remains', () => {
    expect(interpretShare({ text: 'https://example.com/' })?.text).toBe(
      'https://example.com/',
    );
  });

  it('takes the text remainder when there is no title', () => {
    expect(
      interpretShare({ text: 'Gutes Angebot: https://example.com/a' })?.text,
    ).toBe('Gutes Angebot\nhttps://example.com/a');
  });

  it('accepts plain text without a URL', () => {
    expect(interpretShare({ title: 'Notiz', text: 'Brot kaufen' })).toEqual({
      url: null,
      text: 'Notiz\nBrot kaufen',
      truncated: false,
    });
  });

  it('returns null without usable content', () => {
    expect(interpretShare({})).toBeNull();
    expect(interpretShare({ title: ' ', text: '\n', url: '' })).toBeNull();
  });

  it('strips control and bidi characters', () => {
    expect(interpretShare({ text: 'a\u202Eb\u0000c\u0007' })?.text).toBe('abc');
  });

  it('caps the text, keeps the URL whole and says so', () => {
    const url = 'https://example.com/x';
    const result = interpretShare({ title: 'T'.repeat(5_000), url });
    expect(result?.truncated).toBe(true);
    expect(result?.text.length).toBe(SHARE_TEXT_LIMIT);
    expect(result?.text.endsWith(`\n${url}`)).toBe(true);
  });

  it('truncates a plain over-long text and a URL longer than the limit', () => {
    const plain = interpretShare({ text: 'x'.repeat(SHARE_TEXT_LIMIT + 10) });
    expect(plain?.text.length).toBe(SHARE_TEXT_LIMIT);
    expect(plain?.truncated).toBe(true);
    const longUrl = `https://example.com/${'p'.repeat(SHARE_TEXT_LIMIT)}`;
    const cut = interpretShare({ url: longUrl });
    expect(cut?.text.length).toBe(SHARE_TEXT_LIMIT);
    expect(cut?.truncated).toBe(true);
  });

  it('never cuts a surrogate pair in half', () => {
    const result = interpretShare({ text: '😀'.repeat(SHARE_TEXT_LIMIT) });
    expect(result?.truncated).toBe(true);
    expect(result!.text.length).toBeLessThanOrEqual(SHARE_TEXT_LIMIT);
    expect(result!.text.at(-1)).not.toMatch(/[\uD800-\uDBFF]/u);
  });
});

describe('shareParamsFromSearch (#216)', () => {
  it('reads title, text and url and nothing else', () => {
    expect(
      shareParamsFromSearch(
        '?title=A&text=B%20C&url=https%3A%2F%2Fx.de&evil=1',
      ),
    ).toEqual({ title: 'A', text: 'B C', url: 'https://x.de' });
    expect(shareParamsFromSearch('')).toEqual({});
  });
});
