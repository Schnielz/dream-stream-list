import { describe, expect, it } from 'vitest';
import { entryLinks, linkSegments, toLink } from './links';

describe('compact links (#126)', () => {
  it('leaves text without URLs as one plain segment', () => {
    expect(linkSegments('Milch 1,5 %')).toEqual([
      { text: 'Milch 1,5 %', link: null },
    ]);
  });

  it('shows a short form and keeps the exact target', () => {
    const segments = linkSegments(
      'Rezept https://www.chefkoch.de/rezepte/123/Kuchen.html ansehen',
    );
    expect(segments.map((segment) => segment.text)).toEqual([
      'Rezept ',
      'chefkoch.de/…/Kuchen.html',
      ' ansehen',
    ]);
    expect(segments[1]?.link?.href).toBe(
      'https://www.chefkoch.de/rezepte/123/Kuchen.html',
    );
  });

  it('cuts long paths but keeps host and last segment', () => {
    const link = toLink(
      'https://www.amazon.de/Some-Very-Long-Product-Name-Here/dp/B0C1234567?tag=x&ref=y',
    );
    expect(link?.host).toBe('amazon.de');
    expect(link?.compact).toBe('amazon.de/…/B0C1234567');
    expect(link!.compact.length).toBeLessThanOrEqual(32);
  });

  it('marks dropped query strings with an ellipsis', () => {
    expect(toLink('https://example.com/a?b=1')?.compact).toBe('example.com/a…');
    expect(toLink('https://example.com/?b=1')?.compact).toBe('example.com/…');
    expect(toLink('https://example.com/')?.compact).toBe('example.com');
  });

  it('does not swallow sentence punctuation, but keeps balanced brackets', () => {
    expect(entryLinks('Siehe https://example.com/x.')[0]?.href).toBe(
      'https://example.com/x',
    );
    expect(entryLinks('(https://example.com/x)')[0]?.href).toBe(
      'https://example.com/x',
    );
    expect(
      entryLinks('https://de.wikipedia.org/wiki/Alien_(Film), toll')[0]?.href,
    ).toBe('https://de.wikipedia.org/wiki/Alien_(Film)');
  });

  it('accepts www. without scheme and only http(s) targets', () => {
    expect(entryLinks('www.ikea.de')[0]?.href).toBe('https://www.ikea.de');
    expect(entryLinks('javascript:alert(1) ftp://x.de mailto:a@b.de')).toEqual(
      [],
    );
    expect(toLink('https://user:pw@example.com/')).toBeNull();
  });

  it('keeps encoded control and bidi characters encoded', () => {
    expect(toLink('https://a.de/%E2%80%AEgnp.exe')?.compact).toBe(
      'a.de/%E2%80%AEgnp.exe',
    );
    expect(toLink('https://a.de/x%0Ay')?.compact).toBe('a.de/x%0Ay');
    expect(toLink('https://a.de/Gr%C3%BC%C3%9Fe')?.compact).toBe('a.de/Grüße');
  });

  it('does not turn e-mail domains into links', () => {
    expect(entryLinks('max@www.firma.de und a.www.b.de')).toEqual([]);
    expect(entryLinks('(www.firma.de)')[0]?.href).toBe('https://www.firma.de');
  });

  it('lists several links once each, in order', () => {
    const links = entryLinks(
      'a https://a.de/1 b https://b.de c https://a.de/1',
    );
    expect(links.map((link) => link.host)).toEqual(['a.de', 'b.de']);
  });

  it('keeps every non-link character of the original text', () => {
    const text = 'x https://a.de/p?q=1. y www.b.de!';
    const rebuilt = linkSegments(text)
      .map((segment) =>
        segment.link
          ? segment.link.href.replace(/^https:\/\/(?=www\.b)/u, '')
          : segment.text,
      )
      .join('');
    expect(rebuilt).toBe(text);
  });
});
