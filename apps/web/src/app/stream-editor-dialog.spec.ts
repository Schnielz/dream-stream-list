import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
  AuthResponse,
  Entry,
  OnlineMutationRequest,
} from '@dream-stream/contracts';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import { OfflineCache } from './offline-cache';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';
import { StreamNav } from './stream-nav';

/**
 * #271: editing happens in a modal dialog – no autofocus, Back/Escape
 * (D1: save, unchanged just closes), „Abbrechen“ discards, chips open it at
 * their field (D3), selection mode selects instead.
 */

const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const item = (
  entryId: string,
  text: string,
  extras: Partial<Extract<Entry, { type: 'item' }>['content']> = {},
): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false, ...extras },
});

class FakeCache extends TransferCacheDouble {
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
  outboxPut = vi.fn(() => Promise.resolve(true));
}

let fixture: ComponentFixture<StreamEditor>;
let mutate: Mock<
  (stream: string, input: OnlineMutationRequest) => Promise<unknown>
>;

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
  mutate = vi.fn((_stream: string, input: OnlineMutationRequest) =>
    Promise.resolve<unknown>({
      operationId: input.operationId,
      outcome: 'applied' as const,
      precondition: 'p2',
      undo: null,
    }),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn(() => Promise.resolve(page())),
          linkPreview: vi.fn(() => new Promise(() => undefined)),
          mutate,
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
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  const host = fixture.nativeElement as HTMLElement;
  return { host, session, nav };
}

const row = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`li[data-entry-id="${id}"]`)!;
const dialog = (host: HTMLElement) =>
  host.querySelector<HTMLDialogElement>('dialog.edit-dialog')!;
const named = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) =>
      candidate.getAttribute('aria-label') === name ||
      candidate.textContent?.trim() === name,
  );
async function editFromMenu(host: HTMLElement, id: string): Promise<void> {
  const trigger = row(host, id).querySelector<HTMLButtonElement>(
    '.menu-trigger',
  )!;
  trigger.focus();
  trigger.click();
  await settle();
  named(row(host, id), 'Bearbeiten')!.click();
  await settle();
}
const typeText = async (host: HTMLElement, text: string) => {
  const field = dialog(host).querySelector('textarea')!;
  field.value = text;
  field.dispatchEvent(new Event('input'));
  await settle();
};
const escape = async (host: HTMLElement) => {
  dialog(host).dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    }),
  );
  await settle();
};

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

describe('edit dialog (#271)', () => {
  it('opens as a dialog with the same fields; no field gets the focus (AC 1, 2)', async () => {
    const { host } = await setup([item('a', 'Milch'), item('b', 'Brot')]);
    await editFromMenu(host, 'b');
    expect(dialog(host).open).toBe(true);
    expect(dialog(host).getAttribute('aria-labelledby')).toBe('edit-title');
    // No inline form in the list any more.
    expect(host.querySelector('ul form, li form')).toBeNull();
    const fields = dialog(host);
    expect(fields.querySelector('textarea')?.value).toBe('Brot');
    expect(fields.querySelector('.edit-check input')).not.toBeNull();
    expect(fields.querySelector('#due-date-input')).not.toBeNull();
    expect(fields.querySelector('[data-testid="edit-remind"]')).not.toBeNull();
    expect(named(fields, 'Abbrechen')).toBeTruthy();
    expect(named(fields, 'Speichern')).toBeTruthy();
    const title = fields.querySelector<HTMLElement>('#edit-title')!;
    expect(title.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(title);
    expect(document.activeElement?.matches('input, textarea, select')).toBe(
      false,
    );
  });

  it('„Abbrechen“ discards, closes and returns the focus to the row', async () => {
    const { host, session } = await setup([item('a', 'Milch')]);
    await editFromMenu(host, 'a');
    await typeText(host, 'Hafermilch');
    named(dialog(host), 'Abbrechen')!.click();
    await settle();
    expect(dialog(host).open).toBe(false);
    expect(session.draft()).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      row(host, 'a').querySelector('[data-edit]'),
    );
  });

  it('Escape without a change only closes (D1)', async () => {
    const { host, session } = await setup([item('a', 'Milch')]);
    await editFromMenu(host, 'a');
    await escape(host);
    expect(dialog(host).open).toBe(false);
    expect(session.draft()).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('Escape with a change saves like the old outside tap (D1)', async () => {
    const { host, session } = await setup([item('a', 'Milch')]);
    await editFromMenu(host, 'a');
    await typeText(host, 'Hafermilch');
    await escape(host);
    expect(mutate).toHaveBeenCalledOnce();
    expect(mutate.mock.calls[0]![1]).toMatchObject({
      command: { kind: 'edit', content: { text: 'Hafermilch' } },
    });
    expect(session.draft()).toBeNull();
    expect(dialog(host).open).toBe(false);
  });

  it('pushes one history entry; Back saves and closes, then the stream stays (AC 3)', async () => {
    const { host, nav } = await setup([item('a', 'Milch')]);
    const push = vi.spyOn(history, 'pushState');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    await editFromMenu(host, 'a');
    expect(push).toHaveBeenCalledOnce();
    await typeText(host, 'Hafermilch');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await settle();
    expect(mutate).toHaveBeenCalledOnce();
    expect(dialog(host).open).toBe(false);
    expect(nav.view()).toBe('stream');
    // The next Back leaves the stream.
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await settle();
    expect(nav.view()).toBe('list');
  });

  it('a refused save keeps the dialog open with its message and its history entry', async () => {
    const { host, session } = await setup([item('a', 'Milch')]);
    const push = vi.spyOn(history, 'pushState');
    vi.spyOn(history, 'back').mockImplementation(() => {});
    await editFromMenu(host, 'a');
    mutate.mockImplementationOnce(() => Promise.reject(new ApiFailure(409)));
    await typeText(host, 'Hafermilch');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await settle();
    expect(session.needsReview()).toBe(true);
    expect(dialog(host).open).toBe(true);
    // The review notice is inside the dialog (the page behind is inert).
    expect(dialog(host).textContent).toContain('nicht übernommen');
    expect(dialog(host).querySelector('textarea')?.value).toBe('Hafermilch');
    // Back pushed the entry again for the still open dialog.
    expect(push).toHaveBeenCalledTimes(2);
  });

  it('a price chip opens the dialog at the price field, highlighted and focused (AC 6, D3)', async () => {
    const { host } = await setup([
      item('a', 'Brot', { price: { amountMinor: 299, currency: 'EUR' } }),
    ]);
    const chip = row(host, 'a').querySelector<HTMLButtonElement>(
      'button.price-chip',
    )!;
    expect(chip.getAttribute('aria-label')).toContain('Preis bearbeiten');
    chip.focus();
    chip.click();
    await settle();
    expect(dialog(host).open).toBe(true);
    const price =
      dialog(host).querySelector<HTMLInputElement>('.edit-price input')!;
    expect(document.activeElement).toBe(price);
    expect(price.closest('.edit-price')?.classList).toContain('edit-target');
    // Cancel: focus back on the chip.
    named(dialog(host), 'Abbrechen')!.click();
    await settle();
    expect(document.activeElement).toBe(
      row(host, 'a').querySelector('button.price-chip'),
    );
  });

  it('a due chip opens the dialog at the due field (AC 6, D3)', async () => {
    const { host } = await setup([
      item('a', 'Arzt', { due: { date: '2030-02-03' } }),
    ]);
    row(host, 'a')
      .querySelector<HTMLButtonElement>('button.due-badge')!
      .click();
    await settle();
    expect(dialog(host).open).toBe(true);
    const due =
      dialog(host).querySelector<HTMLInputElement>('#due-date-input')!;
    expect(document.activeElement).toBe(due);
    expect(due.closest('.edit-due')?.classList).toContain('edit-target');
  });

  it('in selection mode a chip tap selects instead of opening (AC 6)', async () => {
    const { host, session } = await setup([
      item('a', 'Brot', { price: { amountMinor: 299, currency: 'EUR' } }),
      item('b', 'Milch'),
    ]);
    const trigger = row(host, 'b').querySelector<HTMLButtonElement>(
      '.menu-trigger',
    )!;
    trigger.click();
    await settle();
    named(row(host, 'b'), 'Auswählen')!.click();
    await settle();
    const chip = row(host, 'a').querySelector<HTMLButtonElement>(
      'button.price-chip',
    )!;
    chip.click();
    await settle();
    expect(session.draft()).toBeNull();
    expect(dialog(host).open).toBe(false);
    expect(host.querySelector('.selection-bar')?.textContent).toContain(
      '2 ausgewählt',
    );
    expect(chip.getAttribute('aria-pressed')).toBe('true');
  });

  it('Escape inside a dialog (e.g. the settings) leaves the search open', async () => {
    const { host } = await setup([item('a', 'Milch')]);
    named(host, 'Suche öffnen')!.click();
    await settle();
    expect(host.querySelector('.search-bar')).not.toBeNull();
    const other = document.createElement('dialog');
    other.setAttribute('open', '');
    const inside = document.createElement('button');
    other.append(inside);
    document.body.append(other);
    inside.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await settle();
    expect(host.querySelector('.search-bar')).not.toBeNull();
    other.remove();
    // Outside a dialog Escape still closes the search.
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await settle();
    expect(host.querySelector('.search-bar')).toBeNull();
  });
});
