import { describe, expect, it } from 'vitest';
import {
  detectPrice,
  extractDue,
  markdownRuns,
  parseMarkdown,
  stripMarkdown,
  trimTrailing,
  trimEmptyListItems,
} from '../src/index.js';

/** Compact view of the formatted runs: "text/flags" without markers. */
const styled = (text: string): string[] =>
  markdownRuns(text)
    .filter((run) => run.kind === 'text' || run.kind === 'number')
    .map((run) => {
      const flags = [
        run.bold && 'b',
        run.italic && 'i',
        run.strike && 's',
        run.code && 'c',
        run.href && `>${run.href}`,
      ]
        .filter(Boolean)
        .join('');
      const value = text.slice(run.start, run.end);
      return flags ? `${value}/${flags}` : value;
    });

describe('markdown inline formats', () => {
  it.each([
    ['*fett*', ['fett/b']],
    ['**fett**', ['fett/b']],
    ['_kursiv_', ['kursiv/i']],
    ['~durch~', ['durch/s']],
    ['~~durch~~', ['durch/s']],
    ['`code`', ['code/c']],
    ['a *b c* d.', ['a ', 'b c/b', ' d.']],
    ['(*x*), _y_!', ['(', 'x/b', '), ', 'y/i', '!']],
    ['*a _b_ c*', ['a /b', 'b/bi', ' c/b']],
    ['`*a* _b_`', ['*a* _b_/c']],
    ['**a `*` b**', ['a /b', '*/bc', ' b/b']],
    ['*a `b* c`', ['*a ', 'b* c/c']],
    ['Äpfel *süß*', ['Äpfel ', 'süß/b']],
    ['[Rezept](https://x.de/a_(b))', ['Rezept/>https://x.de/a_(b)']],
    ['*[a _b_](http://x.de)*', ['a /b>http://x.de', 'b/bi>http://x.de']],
    ['*https://a.de/x*', ['https://a.de/x/b']],
    ['_www.a.de/y_', ['www.a.de/y/i']],
    ['`https://a.de`', ['https://a.de/c']],
  ])('%s', (text, expected) => {
    expect(styled(text)).toEqual(expected);
  });

  it.each([
    '2*3*4',
    'snake_case_name',
    'a * b * c',
    '*',
    '_',
    '~',
    '`',
    '**',
    '****',
    '__init__',
    '***x***',
    '* ',
    '-',
    'a*b*',
    '*a*b',
    '*a *',
    ' * a*b',
    '*a\nb*',
    'https://a.de/x_y_z',
    'https://a.de/~me/~you',
    'siehe https://a.de/_a_ *',
    'www.a.de/*a*',
    '[t](ftp://x.de)',
    '[t](javascript:alert(1))',
    '[t](https://user:pw@x.de)',
    '[t](https://user@x.de)',
    '[t](relative)',
    '[t](https://x .de)',
    '[](https://x.de)',
    '![alt](https://x.de/a.png)',
    '# Titel',
    '> Zitat',
  ])('keeps %j literal', (text) => {
    expect(stripMarkdown(text)).toBe(text);
    expect(
      markdownRuns(text).every((r) => !r.bold && !r.italic && !r.strike),
    ).toBe(true);
  });
});

describe('markdown blocks', () => {
  it('distinguishes paragraph, bullet and ordered lines', () => {
    const doc = parseMarkdown('Obst\n- Apfel\n* *Birne*\n12. Kiwi\n*x*\n');
    expect(doc.blocks.map((b) => [b.type, b.number])).toEqual([
      ['paragraph', null],
      ['bullet', null],
      ['bullet', null],
      ['ordered', 12],
      ['paragraph', null],
      ['paragraph', null],
    ]);
  });

  it('exposes source ranges of markers and tokens', () => {
    const [block] = parseMarkdown('- **a** [b](https://x.de)').blocks;
    expect(block?.marker).toEqual({ start: 0, end: 2 });
    expect(block?.inline).toMatchObject([
      {
        type: 'bold',
        start: 2,
        end: 7,
        open: { start: 2, end: 4 },
        close: { start: 5, end: 7 },
      },
      { type: 'text', start: 7, end: 8 },
      {
        type: 'link',
        open: { start: 8, end: 9 },
        close: { start: 10, end: 25 },
        url: 'https://x.de',
      },
    ]);
  });

  it.each([
    '',
    'a\r\n- b\n\n3. *c* ~~d~~ `e` [f](http://g.de) 2*3\n',
    '🎉 *🎉* _a_\n* ',
  ])('covers %j char for char', (text) => {
    const runs = markdownRuns(text);
    expect(runs.map((r) => text.slice(r.start, r.end)).join('')).toBe(text);
    runs.forEach((run, i) => {
      expect(run.start).toBe(i ? runs[i - 1]!.end : 0);
    });
  });

  it('strips to the visible text', () => {
    expect(
      stripMarkdown('- *a*\n* b\n1. _c_\n[d](https://x.de) `e` ~~f~~'),
    ).toBe('a\nb\n1. c\nd e f');
  });

  it('trims sentence punctuation from a URL', () => {
    expect(trimTrailing('https://a.de/x_(y)).')).toBe('https://a.de/x_(y)');
  });

  it.each(['*a ', '[a](', '`a ', '_ *', '[', '~~a', 'https://a.de/*'])(
    'parses pathological %j quickly',
    (unit) => {
      const text = unit.repeat(2000).slice(0, 2000);
      const start = Date.now();
      expect(stripMarkdown(text).length).toBeLessThanOrEqual(2000);
      expect(Date.now() - start).toBeLessThan(500);
    },
  );
});

describe('price and due detection keep markup intact', () => {
  const now = new Date('2026-10-02T08:00:00Z');
  const due = (text: string) => extractDue(text, now, 'Europe/Berlin');

  it.each([
    ['Milch **2 €**', 'Milch'],
    ['Milch _2 €_', 'Milch'],
    ['**2 € Milch**', '**Milch**'],
    ['*Milch 2 €*', '*Milch*'],
    ['~Milch~ 2 €', '~Milch~'],
    ['Brot **frisch 2 €** heute', 'Brot **frisch** heute'],
    ['- Milch 2 €', '- Milch'],
    ['Obst\n- Apfel\n- 2 € Birne\n- Kiwi', 'Obst\n- Apfel\n- Birne\n- Kiwi'],
    ['Obst\n- Apfel\n- 2 €\n- Kiwi', 'Obst\n- Apfel\n- Kiwi'],
    ['1. Milch\n2. Brot 2 €', '1. Milch\n2. Brot'],
  ])('price in %j', (text, expected) => {
    expect(detectPrice(text)?.text).toBe(expected);
  });

  it.each([
    ['*Morgen* Müll', 'Müll'],
    ['Müll **morgen**', 'Müll'],
    ['**morgen Müll**', '**Müll**'],
    ['*Müll morgen*', '*Müll*'],
    ['- Müll morgen\n- Glas', '- Müll\n- Glas'],
    ['- morgen Müll\n- Glas', '- Müll\n- Glas'],
    ['Liste:\n- morgen\n- Glas', 'Liste:\n- Glas'],
  ])('due in %j', (text, expected) => {
    expect(due(text)?.text).toBe(expected);
  });

  it('leaves a price split by a marker alone', () => {
    expect(detectPrice('Milch **2** €')).toBeNull();
  });

  it('detects nothing when a link would be emptied or cut', () => {
    expect(detectPrice('Karte [2 €](https://x.de)')).toBeNull();
    expect(due('Karte [morgen](https://x.de)')).toBeNull();
  });

  it('detects nothing when only markers would remain', () => {
    expect(detectPrice('**2 €**')).toBeNull();
    expect(due('*morgen*')).toBeNull();
  });
});

describe('trailing empty list markers are not saved', () => {
  it.each([
    ['- a\n- ', '- a'],
    ['- a\n2. \n', '- a'],
    ['- a\n', '- a'],
    ['Liste:\n* ', 'Liste:'],
    ['- ', ''],
  ])('%j', (text, expected) => {
    expect(trimEmptyListItems(text)).toBe(expected);
  });

  it.each(['- a', '-', 'a\n', 'a - ', 'Ende\n2026.', '- \nb'])(
    'keeps %j',
    (text) => {
      expect(trimEmptyListItems(text)).toBe(text);
    },
  );
});
