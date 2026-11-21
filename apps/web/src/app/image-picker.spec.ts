import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImagePicker } from './image-picker';
import { SessionState } from './session-state';
import { EntryImageStore } from './entry-image-store';
import { ReadApi } from './read-api';
import { signal } from '@angular/core';

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});
it('does not select composer images into an existing text edit', async () => {
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: {} },
      { provide: EntryImageStore, useValue: { index: signal([]) } },
    ],
  });
  const state = TestBed.inject(SessionState);
  state.ready.set(true);
  state.beginEdit({
    entryId: 'e',
    streamId: 's',
    type: 'item',
    createdAt: '2030-01-01T00:00:00Z',
    content: { text: 'Existing text', checked: false },
  });
  const fixture = TestBed.createComponent(ImagePicker);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  const input = (fixture.nativeElement as HTMLElement).querySelector('input')!;
  expect(input.disabled).toBe(true);
  expect(state.draft()?.kind).toBe('edit');
});

it('always resets the file input, also after an error, so the same file can be chosen again', async () => {
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: {} },
      { provide: EntryImageStore, useValue: { index: signal([]) } },
    ],
  });
  const state = TestBed.inject(SessionState);
  state.ready.set(true);
  const fixture = TestBed.createComponent(ImagePicker);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  const input = (fixture.nativeElement as HTMLElement).querySelector('input')!;
  const values: string[] = [];
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File(['not an image'], 'note.png', { type: 'image/png' })],
  });
  Object.defineProperty(input, 'value', {
    configurable: true,
    get: () => values.at(-1) ?? 'C:\\fakepath\\note.png',
    set: (value: string) => values.push(value),
  });
  input.dispatchEvent(new Event('change'));
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(
    (fixture.nativeElement as HTMLElement).querySelector('[role="status"]')
      ?.textContent,
  ).toContain('Nur JPEG, PNG oder WebP');
  expect(values).toContain('');
});
