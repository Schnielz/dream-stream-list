import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { expect, it } from 'vitest';
import { MarkdownField } from './markdown-field';

@Component({
  imports: [MarkdownField],
  template: `<div>
    @if (shown()) {
      <textarea appMarkdownField [value]="text()"></textarea>
    }
  </div>`,
})
class Host {
  readonly text = signal('');
  readonly shown = signal(true);
}

async function setup(text = '') {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.text.set(text);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  const host = fixture.nativeElement as HTMLElement;
  const overlay = () => host.querySelector<HTMLElement>('.md-overlay');
  const spans = () =>
    [...host.querySelectorAll<HTMLElement>('.md-overlay [data-t]')].map(
      (span) => [span.dataset['t'], span.className],
    );
  const painted = () =>
    spans()
      .map(([value]) => value)
      .join('');
  return { fixture, host, overlay, spans, painted };
}

it('paints the same text behind the textarea, markers dimmed (#386)', async () => {
  const { host, overlay, spans, painted } = await setup('a *b* `c`\n- ~d~');
  expect(overlay()!.getAttribute('aria-hidden')).toBe('true');
  expect(overlay()!.nextElementSibling).toBe(host.querySelector('textarea'));
  // No DOM text: the draft must not show up twice for text queries.
  expect(overlay()!.textContent).toBe('');
  expect(painted()).toBe('a *b* `c`\n- ~d~\u200b');
  expect(spans()).toContainEqual(['b', 'md-b']);
  expect(spans()).toContainEqual(['*', 'md-m']);
  expect(spans()).toContainEqual(['c', 'md-c']);
  expect(spans()).toContainEqual(['- ', 'md-m']);
  expect(spans()).toContainEqual(['d', 'md-s']);
});

it('follows typing, composition and bound values; goes with the field', async () => {
  const { fixture, host, overlay, painted } = await setup('eins');
  const field = host.querySelector('textarea')!;
  field.value = 'einsz';
  field.dispatchEvent(new InputEvent('input', { isComposing: true }));
  // Synchronously: an IME composition must never be invisible.
  expect(painted()).toBe('einsz\u200b');
  fixture.componentInstance.text.set('zwei\n');
  await fixture.whenStable();
  expect(painted()).toBe('zwei\n\u200b');
  fixture.componentInstance.shown.set(false);
  await fixture.whenStable();
  expect(overlay()).toBeNull();
});
