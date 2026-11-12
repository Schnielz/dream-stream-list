import { describe, expect, it } from 'vitest';
import {
  SNIPPET_RADIUS,
  buildSnippet,
  findMatches,
  matchesQuery,
  type Snippet,
} from './search-snippet';

/** Snippet as the user reads it, with „…“ and [marked] hits. */
function render(snippet: Snippet): string {
  return (
    (snippet.cutStart ? '…' : '') +
    snippet.segments
      .map((segment) => (segment.hit ? `[${segment.text}]` : segment.text))
      .join('') +
    (snippet.cutEnd ? '…' : '')
  );
}

describe('cross-stream search snippets (#179)', () => {
  it('shows a short text completely, without ellipsis', () => {
    expect(render(buildSnippet('Milch kaufen', 'milch'))).toBe(
      '[Milch] kaufen',
    );
  });

  it('marks a hit at the very start and very end of the text', () => {
    const start = buildSnippet('Brot und Butter', 'brot');
    expect(start.cutStart).toBe(false);
    expect(start.segments[0]).toEqual({ text: 'Brot', hit: true });
    const end = buildSnippet('Brot und Butter', 'butter');
    expect(end.cutEnd).toBe(false);
    expect(end.segments.at(-1)).toEqual({ text: 'Butter', hit: true });
  });

  it('cuts long text around the first match at word boundaries with ellipses', () => {
    const before = 'eins zwei drei vier fünf sechs sieben acht neun zehn';
    const after = 'elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn';
    const text = `${before} TREFFER ${after}`;
    const snippet = buildSnippet(text, 'treffer');
    const shown = render(snippet);
    expect(snippet.cutStart).toBe(true);
    expect(snippet.cutEnd).toBe(true);
    expect(shown).toMatch(/^…\S/u);
    expect(shown).toMatch(/\S…$/u);
    expect(shown).toContain('[TREFFER]');
    // Whole words only at both cut edges.
    const words = shown.replace(/[…[\]]/gu, '').split(' ');
    for (const word of words) expect(text.split(' ')).toContain(word);
    // About ±40 characters of context.
    const [left, right] = shown.replace(/…/gu, '').split('[TREFFER]');
    expect(left!.length).toBeLessThanOrEqual(SNIPPET_RADIUS);
    expect(left!.length).toBeGreaterThan(SNIPPET_RADIUS - 12);
    expect(right!.length).toBeLessThanOrEqual(SNIPPET_RADIUS);
    expect(right!.length).toBeGreaterThan(SNIPPET_RADIUS - 12);
  });

  it('cuts inside a single very long word rather than dropping all context', () => {
    const text = `${'x'.repeat(100)}Ziel${'y'.repeat(100)}`;
    const snippet = buildSnippet(text, 'ziel');
    expect(render(snippet)).toBe(
      `…${'x'.repeat(SNIPPET_RADIUS)}[Ziel]${'y'.repeat(SNIPPET_RADIUS)}…`,
    );
  });

  it('marks every occurrence inside the window, case-insensitively', () => {
    expect(render(buildSnippet('Tee, TEE und noch mehr tee', 'tee'))).toBe(
      '[Tee], [TEE] und noch mehr [tee]',
    );
    expect(findMatches('aaaa', 'aa')).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
  });

  it('shows a match crossing the window end completely', () => {
    const text = `Anfang Wort ${'m'.repeat(30)} Wort ${'n'.repeat(60)}`;
    const snippet = buildSnippet(text, 'wort');
    expect(render(snippet)).toBe(`Anfang [Wort] ${'m'.repeat(30)} [Wort]…`);
  });

  it('ignores case for umlauts and ß with the German locale', () => {
    expect(render(buildSnippet('GRÜNE ÄPFEL, süße Öle', 'äpfel'))).toBe(
      'GRÜNE [ÄPFEL], süße Öle',
    );
    expect(render(buildSnippet('Straße', 'STRASSE'))).toBe('Straße');
    expect(render(buildSnippet('Große STRAẞE', 'straße'))).toBe(
      'Große [STRAẞE]',
    );
    expect(matchesQuery('Öl', 'öL')).toBe(true);
  });

  it('keeps offsets on the original text when folding changes the length', () => {
    // „İ“ folds to two code units; the following hit must still line up.
    expect(render(buildSnippet('İstanbul Tee', 'tee'))).toBe('İstanbul [Tee]');
  });

  it('keeps markup and regex characters as literal text', () => {
    const text = 'Bild <img src=x onerror=alert(1)> und (a+b)*';
    expect(render(buildSnippet(text, '<img src=x'))).toBe(
      'Bild [<img src=x] onerror=alert(1)> und (a+b)*',
    );
    expect(render(buildSnippet(text, '(a+b)*'))).toBe(
      'Bild <img src=x onerror=alert(1)> und [(a+b)*]',
    );
    expect(matchesQuery('100% sicher', '.*')).toBe(false);
  });

  it('flattens line breaks into single spaces', () => {
    expect(render(buildSnippet('Erste Zeile\n\nZweite  Zeile', 'zweite'))).toBe(
      'Erste Zeile [Zweite] Zeile',
    );
  });

  it('shows the start of the text when nothing matches', () => {
    const text = 'wort '.repeat(30).trim();
    const snippet = buildSnippet(text, 'fehlt');
    expect(snippet.cutStart).toBe(false);
    expect(snippet.cutEnd).toBe(true);
    expect(snippet.segments.every((segment) => !segment.hit)).toBe(true);
    expect(render(snippet)).toMatch(/^wort( wort)*…$/u);
  });
});
