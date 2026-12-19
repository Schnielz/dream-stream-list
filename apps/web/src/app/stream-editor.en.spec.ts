import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
import type { AuthResponse, Entry } from '@dream-stream/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';
import { StreamNav } from './stream-nav';

/**
 * #352 (ADR-39 §4, leaf C): English assertions for the stream editor –
 * composer, a row-menu aria-label, the edit dialog title and a due badge.
 * German is asserted across the other `stream-editor-*.spec.ts` files.
 */
const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const item = (entryId: string, text: string, due?: Entry): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false, due: due as never },
});

class FakeCache extends TransferCacheDouble {
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
  outboxPut = vi.fn(() => Promise.resolve(true));
}

let fixture: ComponentFixture<StreamEditor>;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function setup(entries: Entry[]) {
  const page = () => ({
    precondition: 'p1',
    revision: '1',
    orderRevision: '1',
    entries: entries.map((entry) => structuredClone(entry)),
    order: entries.map((entry) => entry.entryId),
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn(() => Promise.resolve(page())),
          linkPreview: vi.fn(() => new Promise(() => undefined)),
          mutate: vi.fn(),
        },
      },
      { provide: OfflineCache, useValue: new FakeCache() },
    ],
  });
  const session = TestBed.inject(SessionState);
  const nav = TestBed.inject(StreamNav);
  session.account.set(account);
  await session.select('s');
  nav.show();
  TestBed.inject(I18n).setLanguage('en');
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  const host = fixture.nativeElement as HTMLElement;
  return { host };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => {
  fixture?.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows English composer texts and a row menu aria-label', async () => {
  const { host } = await setup([item('e1', 'Milk')]);
  const textarea = host.querySelector<HTMLTextAreaElement>(
    '.composer-input textarea',
  )!;
  expect(textarea.getAttribute('aria-label')).toBe('New entry');
  expect(textarea.getAttribute('placeholder')).toBe("What's next?");
  const menuTrigger = host.querySelector<HTMLButtonElement>(
    'li[data-entry-id="e1"] .menu-trigger',
  )!;
  expect(menuTrigger.getAttribute('aria-label')).toBe('Menu for Milk');
  expect(host.textContent).not.toContain('Neuer Eintrag');
});

it('shows the English edit dialog title', async () => {
  const { host } = await setup([item('e1', 'Milk')]);
  const trigger = host.querySelector<HTMLButtonElement>(
    'li[data-entry-id="e1"] .menu-trigger',
  )!;
  trigger.click();
  await settle();
  const editButton = [
    ...host.querySelectorAll<HTMLButtonElement>('.entry-actions button'),
  ].find((button) => button.textContent?.trim() === 'Edit')!;
  editButton.click();
  await settle();
  const dialog = host.querySelector<HTMLDialogElement>('dialog.edit-dialog')!;
  expect(dialog.querySelector('h2')!.textContent?.trim()).toBe('Edit entry');
  expect(
    dialog
      .querySelector('.edit-actions button[type="submit"]')!
      .textContent?.trim(),
  ).toBe('Save');
  expect(host.textContent).not.toContain('Eintrag bearbeiten');
});

it('shows a due badge in English, not German weekday/format', async () => {
  const entry = item('e1', 'Milk');
  (entry as { content: { due?: unknown } }).content.due = {
    date: '2030-10-15',
  };
  const { host } = await setup([entry]);
  const badge = host.querySelector<HTMLButtonElement>(
    'li[data-entry-id="e1"] .due-badge',
  )!;
  expect(badge).not.toBeNull();
  expect(badge.textContent).toContain('Oct');
  expect(badge.textContent).not.toMatch(/\d{2}\.\d{2}\./u);
});
