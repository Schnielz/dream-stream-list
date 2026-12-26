import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Entry } from '@dream-stream/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18n } from './i18n/i18n';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';

/** #386: formatted paste and list continuation in composer and editor. */

let fixture: ComponentFixture<StreamEditor>;
async function settle() {
  await fixture.whenStable();
  TestBed.tick();
}

async function setup(entries: Entry[] = []) {
  const mutate = vi.fn(() => new Promise(() => undefined));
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
              entries,
              order: entries.map((entry) => entry.entryId),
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
  const composer = () =>
    host.querySelector<HTMLTextAreaElement>('.composer-input textarea')!;
  const type = async (field: HTMLTextAreaElement, text: string) => {
    field.value = text;
    field.setSelectionRange(text.length, text.length);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };
  const paste = async (
    field: HTMLTextAreaElement,
    html: string,
    plain = '',
  ) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        getData: (kind: string) => (kind === 'text/html' ? html : plain),
      },
    });
    field.dispatchEvent(event);
    await settle();
    return event.defaultPrevented;
  };
  const enter = async (
    field: HTMLTextAreaElement,
    init: KeyboardEventInit = {},
  ) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      ...init,
    });
    field.dispatchEvent(event);
    await settle();
    return event.defaultPrevented;
  };
  return { state, host, composer, type, paste, enter, mutate };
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
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('pastes formatted HTML as markdown into the composer (#386)', async () => {
  const { state, composer, paste, host } = await setup();
  const html = '<b>fett</b> <a href="https://example.org/x">Seite</a>';
  expect(await paste(composer(), html)).toBe(true);
  const text = '*fett* [Seite](https://example.org/x)';
  expect(composer().value).toBe(text);
  expect(state.draft()?.content.text).toBe(text);
  // Like a plain paste, the link preview shows at once.
  expect(host.querySelector('.composer-preview')).not.toBeNull();
});

it('leaves a paste without formats to the browser', async () => {
  const { composer, paste, state } = await setup();
  expect(await paste(composer(), '<p>nur Text</p>')).toBe(false);
  expect(await paste(composer(), '')).toBe(false);
  expect(state.draft()).toBeNull();
});

it('keeps a heading paste on one line and within the limit', async () => {
  const { composer, paste, host } = await setup();
  host.querySelector<HTMLButtonElement>('.heading-toggle')!.click();
  await settle();
  await paste(composer(), '<ul><li><b>a</b></li><li>b</li></ul>');
  expect(composer().value).toBe('*a* b');
  composer().setSelectionRange(0, composer().value.length);
  await paste(composer(), `<b>${'x'.repeat(300)}</b>`);
  expect(composer().value.length).toBe(200);
});

it('pastes into the edit dialog', async () => {
  const { state, host, paste } = await setup([
    {
      entryId: 'e',
      streamId: 's',
      type: 'item',
      createdAt: '2026-01-01T00:00:00Z',
      content: { text: 'alt', checked: false },
    },
  ]);
  state.beginEdit(state.entries()[0]!);
  await settle();
  const field = host.querySelector<HTMLTextAreaElement>('.edit-text textarea')!;
  field.setSelectionRange(3, 3);
  await paste(field, '<i> neu</i>', ' neu');
  expect(state.draft()?.content.text).toBe('alt _neu_');
});
