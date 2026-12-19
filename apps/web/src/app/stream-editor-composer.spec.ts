import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';
import { StreamNav } from './stream-nav';

let fixture: ComponentFixture<StreamEditor>;
async function settle() {
  await fixture.whenStable();
  TestBed.tick();
}
async function setup() {
  const mutate = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn(() =>
            Promise.resolve({
              precondition: 'p',
              revision: '1',
              orderRevision: '1',
              entries: [],
              order: [],
            }),
          ),
          linkPreview: vi.fn(() => new Promise(() => undefined)),
          mutate,
        },
      },
    ],
  });
  const state = TestBed.inject(SessionState);
  state.account.set({
    accountId: 'a',
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  await state.select('s');
  TestBed.inject(I18n).setLanguage('de');
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  const host = fixture.nativeElement as HTMLElement;
  const input = host.querySelector<HTMLTextAreaElement>(
    '.composer-input textarea',
  )!;
  const type = async (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };
  const clear = () =>
    host.querySelector<HTMLButtonElement>('[aria-label="Eingabe löschen"]');
  return {
    state,
    host,
    input,
    type,
    clear,
    mutate,
    nav: TestBed.inject(StreamNav),
  };
}
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => {
  fixture?.destroy();
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('composer Escape blurs without discarding create text or derived values', async () => {
  const { state, input, type } = await setup();
  await type('Morgen 5 €');
  const draft = state.draft();
  input.focus();
  input.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    }),
  );
  await settle();
  expect(state.draft()).toEqual(draft);
  expect(input.value).toBe('Morgen 5 €');
  expect(document.activeElement).not.toBe(input);
});

it('inline clear removes raw whitespace, review and preview without mutation or losing heading mode/focus', async () => {
  const { state, host, input, type, clear, mutate } = await setup();
  host.querySelector<HTMLButtonElement>('.heading-toggle')!.click();
  await settle();
  await type('   ');
  state.needsReview.set(true);
  state.retryAvailable.set(true);
  await settle();
  expect(clear()).not.toBeNull();
  input.focus();
  clear()!.click();
  await settle();
  expect(state.draft()).toBeNull();
  expect(state.needsReview()).toBe(false);
  expect(state.retryAvailable()).toBe(false);
  expect(input.value).toBe('');
  expect(input.getAttribute('aria-label')).toBe('Neue Überschrift');
  expect(document.activeElement).toBe(input);
  expect(clear()).toBeNull();
  expect(mutate).not.toHaveBeenCalled();
});

it('clear removes link preview and derived create fields without changing confirmed data', async () => {
  const { state, host, input, clear } = await setup();
  input.value = 'https://example.org/preview';
  input.dispatchEvent(
    new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }),
  );
  await settle();
  expect(host.querySelector('.composer-preview')).not.toBeNull();
  state.setPriceText('5');
  state.setDueDateText('2030-01-01');
  state.needsReview.set(true);
  state.retryAvailable.set(true);
  state.writeMessage.set('Speichern fehlgeschlagen');
  await settle();
  const confirmed = state.entries();
  const queued = state.outbox.items();
  clear()!.click();
  await settle();
  expect(host.querySelector('.composer-preview')).toBeNull();
  expect(state.priceField().text).toBe('');
  expect(state.dueField().dateText).toBe('');
  expect(state.writeMessage()).toBe('');
  expect(state.entries()).toBe(confirmed);
  expect(state.outbox.items()).toBe(queued);
  expect(document.activeElement).toBe(input);
});

it('backspace to fully empty releases the draft lock but preserves composer mode', async () => {
  const { state, host, input, type } = await setup();
  host.querySelector<HTMLButtonElement>('.heading-toggle')!.click();
  await settle();
  await type('Überschrift');
  await type('');
  expect(state.draft()).toBeNull();
  expect(state.canSwitch()).toBe(true);
  expect(input.getAttribute('aria-label')).toBe('Neue Überschrift');
});

it('IME deletion to empty releases the draft only after composition ends', async () => {
  const { state, input, type } = await setup();
  await type('Text');
  input.value = '';
  input.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      isComposing: true,
      inputType: 'deleteCompositionText',
    }),
  );
  await settle();
  expect(state.draft()).not.toBeNull();
  input.dispatchEvent(
    new CompositionEvent('compositionend', { bubbles: true }),
  );
  await settle();
  expect(state.draft()).toBeNull();
});

it('clear cannot delete input while saving or uncertain', async () => {
  const { state, input, type, clear } = await setup();
  await type('Nicht verlieren');
  const draft = state.draft();
  state.saving.set(true);
  await settle();
  expect(clear()!.disabled).toBe(true);
  clear()!.click();
  expect(state.draft()).toEqual(draft);
  state.saving.set(false);
  state.uncertain.set({
    operationId: 'op',
    precondition: 'p',
    command: {
      kind: 'create',
      type: 'item',
      content: { text: 'Nicht verlieren', checked: false },
    },
  });
  await settle();
  expect(clear()!.disabled).toBe(true);
  clear()!.click();
  expect(state.draft()).toEqual(draft);
  expect(input.value).toBe('Nicht verlieren');
});

it('clearing the draft and pressing Escape lets back reach the list instead of only re-focusing the composer (#287)', async () => {
  const { input, type, clear, nav } = await setup();
  nav.show();
  await type('Erhalten');
  clear()!.click();
  input.focus();
  input.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    }),
  );
  await settle();
  // Escape deliberately dismisses the composer; a later render must not
  // steal that focus back via the queued-create "pendingReturnFocus" path
  // meant for actually lost focus (#130), or back() only re-blurs forever.
  expect(document.activeElement).not.toBe(input);
  expect(nav.back()).toBe(true);
  expect(nav.view()).toBe('list');
});

it('header pointer preserves active composer until back blurs it before draft/layer handling', async () => {
  const { state, input, type, nav } = await setup();
  nav.show();
  await type('Erhalten');
  const close = vi.fn();
  nav.openLayer('search', close);
  input.focus();
  expect(nav.back()).toBe(true);
  expect(document.activeElement).not.toBe(input);
  expect(state.draft()?.content.text).toBe('Erhalten');
  expect(close).not.toHaveBeenCalled();
  expect(nav.back()).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});
