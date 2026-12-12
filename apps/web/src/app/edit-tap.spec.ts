import { expect, it } from 'vitest';
import { freeAreaTap } from './edit-tap';

/** #321 part B 6: small DOM fixture covering each exclusion and free cases. */
function fixture(): { line: HTMLElement; cleanup: () => void } {
  const line = document.createElement('div');
  line.className = 'entry-line bubble';
  line.innerHTML = `
    <div class="entry-content">
      <button type="button" class="entry-text text-action">Milch</button>
      <p class="price-row">
        <span class="gap-in-price-row"></span>
        <button type="button" class="price-chip">3,50 €</button>
      </p>
      <span class="creator-name">von Lena</span>
      <div class="images">
        <div class="grid">
          <button type="button" class="thumbnail">Bild</button>
          <span class="grid-gap"></span>
        </div>
      </div>
      <a href="https://example.com">Link</a>
    </div>
    <label class="check-target"><input type="checkbox" /></label>
    <div class="row-tools">
      <button type="button" class="menu-trigger">⋮</button>
    </div>
  `;
  const actions = document.createElement('div');
  actions.className = 'entry-actions';
  actions.setAttribute('role', 'group');
  actions.innerHTML = '<button type="button">Bearbeiten</button>';
  line.appendChild(actions);
  document.body.appendChild(line);
  return { line, cleanup: () => line.remove() };
}

it('is false outside the line', () => {
  const { line, cleanup } = fixture();
  try {
    expect(freeAreaTap(document.body, line)).toBe(false);
    expect(freeAreaTap(null, line)).toBe(false);
  } finally {
    cleanup();
  }
});

it.each([
  ['button', '.entry-text'],
  ['link', 'a'],
  ['checkbox input', 'input'],
  ['checkbox label', '.check-target'],
  ['row-tools button', '.menu-trigger'],
  ['row-tools container', '.row-tools'],
  ['entry-actions group', '.entry-actions'],
  ['entry-actions button', '.entry-actions button'],
  ['price chip button', '.price-chip'],
  ['thumbnail button', '.thumbnail'],
])('excludes %s', (_name, selector) => {
  const { line, cleanup } = fixture();
  try {
    const target =
      line.querySelector(selector) ?? document.querySelector(selector)!;
    expect(freeAreaTap(target, line)).toBe(false);
  } finally {
    cleanup();
  }
});

it.each([
  ['bubble padding (the line itself)', '.entry-line'],
  ['.entry-content', '.entry-content'],
  ['.price-row gap', '.gap-in-price-row'],
  ['.price-row itself', '.price-row'],
  ['.creator-name', '.creator-name'],
  ['.images wrapper', '.images'],
  ['.grid gap', '.grid-gap'],
  ['.grid itself', '.grid'],
])('is free area: %s', (_name, selector) => {
  const { line, cleanup } = fixture();
  try {
    const target =
      selector === '.entry-line' ? line : line.querySelector(selector)!;
    expect(freeAreaTap(target, line)).toBe(true);
  } finally {
    cleanup();
  }
});
