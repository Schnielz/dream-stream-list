import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { Entry } from '@dream-stream/contracts';
import { searchCachedStreams } from './cross-search';
import { entryLinks } from './links';
import { MarkdownText } from './markdown-text';
import { markdownParts } from './markdown-view';
import { searchStream } from './stream-interaction';

const entry = (text: string): Entry => ({
  entryId: 'e',
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false },
});

function render(text: string, inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(MarkdownText);
  fixture.componentRef.setInput('parts', markdownParts(text));
  for (const [name, value] of Object.entries(inputs))
    fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('markdown display (#386)', () => {
  it('renders formats without markers and without innerHTML', () => {
    const host = render('*a* _b_ ~c~ `<img>` [d](https://x.de)');
    expect(host.textContent).toBe('a b c <img> d');
    expect(host.querySelector('.md-bold')?.textContent).toBe('a');
    expect(host.querySelector('.md-italic')?.textContent).toBe('b');
    expect(host.querySelector('.md-strike')?.textContent).toBe('c');
    expect(host.querySelector('.md-code')?.textContent).toBe('<img>');
    expect(host.querySelector('.link-text')?.textContent).toBe('d');
    expect(host.querySelector('img, a, ul, ol, div')).toBeNull();
  });

  it('renders list lines as phrasing content and keeps line breaks', () => {
    const host = render('Obst\n- *Apfel*\n2. Birne\n\nEnde');
    expect(host.textContent).toBe('Obst\nApfel\n2. Birne\n\nEnde');
    expect(
      [...host.querySelectorAll('.md-line')].map((line) => [
        line.classList.contains('md-bullet'),
        line.textContent,
      ]),
    ).toEqual([
      [true, 'Apfel\n'],
      [false, '2. Birne\n\n'],
    ]);
    expect(host.querySelector('ul, ol, div')).toBeNull();
  });

  it('offers anchors for markdown links only where asked', () => {
    const anchor = render('[d](https://x.de/p)', { anchors: true });
    expect(anchor.querySelector('a')?.getAttribute('href')).toBe(
      'https://x.de/p',
    );
  });

  it('compacts bare URLs but not inside code', () => {
    const url = 'https://www.example.com/a?b=1';
    expect(
      markdownParts(`*${url}* \`${url}\``, { compact: true }).map(
        (p) => p.text,
      ),
    ).toEqual(['example.com/a…', ' ', url]);
  });

  it('includes markdown link targets in the entry links', () => {
    expect(
      entryLinks(
        '[Rezept](https://www.a.de/x) *https://b.de* `https://c.de` https://b.de',
      ).map((link) => [link.href, link.host]),
    ).toEqual([
      ['https://www.a.de/x', 'a.de'],
      ['https://b.de', 'b.de'],
    ]);
  });

  it('searches the visible text and highlights across formats', () => {
    const result = searchStream(
      [entry('**Voll** milch [x](https://geheim.de)')],
      'll mil',
    );
    expect(result.hits).toEqual([{ entryId: 'e', part: 1 }]);
    expect(result.rows[0]?.parts).toEqual([
      { text: 'Vo', hit: -1, bold: true },
      { text: 'll', hit: 0, bold: true },
      { text: ' mil', hit: 0 },
      { text: 'ch ', hit: -1 },
      { text: 'x', hit: -1, link: true, href: 'https://geheim.de' },
    ]);
    for (const hidden of ['**', 'geheim'])
      expect(
        searchStream([entry('**a** [x](https://geheim.de)')], hidden).hits,
      ).toEqual([]);
  });

  it('searches the offline cache on the visible text', () => {
    const streams = [
      { streamId: 's', name: 'S', entries: [entry('**Vollmilch** ok')] },
    ];
    expect(searchCachedStreams(streams, 'vollmilch ok').hits).toHaveLength(1);
    expect(searchCachedStreams(streams, '**').hits).toHaveLength(0);
  });
});
