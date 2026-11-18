import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Source/cascade guard only; rendered keyboard contrast is covered in E2E.
const globalCss = readFileSync('apps/web/src/styles.css', 'utf8');
const editorCss = readFileSync('apps/web/src/app/stream-editor.css', 'utf8');
for (const [css, selector] of [
  [globalCss, 'button.primary:active:not(:disabled)'],
  [editorCss, '.details-edit:active:not(:disabled)'],
  [editorCss, '.composer-add:active:not(:disabled)'],
]) {
  test(`${selector} keeps the filled strong accent instead of the generic soft active surface`, () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const rule = rules.find(([, selectors]) =>
      selectors
        .split(',')
        .map((value) => value.trim())
        .includes(selector),
    );
    assert.ok(rule, `Missing explicit active rule: ${selector}`);
    assert.match(rule[2], /background:\s*var\(--accent-strong\);/);
    // Each guarded selector has three class/pseudo-class terms, so it beats
    // button:active:not(:disabled) (two), even without Angular's scoped attr.
  });
}
