import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
import type {
  AuthResponse,
  Entry,
  OnlineMutationRequest,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccentPicker, AccentState } from './accent-picker';
import { ACCENT_STORAGE_KEY } from './accent';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';

/** #195: bubble rows, heading chips and the selection bar actions. */

const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const item = (entryId: string, text: string, checked = false): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked },
});
const heading = (entryId: string, text: string): Entry => ({
  entryId,
  streamId: 's',
  type: 'heading',
  createdAt: '2030-10-20T08:00:00Z',
  content: { text },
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

async function setup(entries: Entry[]): Promise<{
  host: HTMLElement;
  session: SessionState;
}> {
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
          // Previews stay loading: the card shows its link chip meanwhile.
          linkPreview: vi.fn(() => new Promise(() => undefined)),
          mutate: vi.fn((_stream: string, input: OnlineMutationRequest) =>
            Promise.resolve({
              operationId: input.operationId,
              outcome: 'applied' as const,
              precondition: 'p2',
              undo: null,
            }),
          ),
        },
      },
      { provide: OfflineCache, useValue: new FakeCache() },
    ],
  });
  const session = TestBed.inject(SessionState);
  session.account.set(account);
  await session.select('s');
  TestBed.inject(I18n).setLanguage('de');
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  return { host: fixture.nativeElement as HTMLElement, session };
}

const row = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`li[data-entry-id="${id}"]`)!;
const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.getAttribute('aria-label') === name,
  );
async function select(host: HTMLElement, id: string): Promise<void> {
  const trigger = row(host, id).querySelector<HTMLButtonElement>(
    '.menu-trigger',
  )!;
  trigger.click();
  await settle();
  [
    ...row(host, id).querySelectorAll<HTMLButtonElement>(
      '.entry-actions button',
    ),
  ]
    .find((candidate) => candidate.textContent?.trim() === 'Auswählen')!
    .click();
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
  const dialog = HTMLDialogElement.prototype as Partial<
    Pick<HTMLDialogElement, 'showModal' | 'close'>
  > & { open: boolean };
  if (!('showModal' in HTMLDialogElement.prototype))
    dialog.showModal = function (this: { open: boolean }) {
      this.open = true;
    };
  if (!('close' in HTMLDialogElement.prototype))
    dialog.close = function (this: { open: boolean }) {
      this.open = false;
    };
});
afterEach(() => {
  fixture?.destroy();
  vi.unstubAllGlobals();
});

describe('bubble rows (#195)', () => {
  it('draws items as bubbles with a real, named checkbox at the end', async () => {
    const { host } = await setup([
      item('a', 'Milch'),
      item('b', 'Brot', true),
      item('c', 'Rezept https://example.org/kuchen'),
    ]);
    for (const [id, name, checked] of [
      ['a', 'Milch', false],
      ['b', 'Brot', true],
    ] as const) {
      const bubble = row(host, id).querySelector('.entry-line.bubble')!;
      expect(bubble).toBeTruthy();
      const box = bubble.querySelector<HTMLInputElement>(
        '.check-target input[type="checkbox"]',
      )!;
      expect(box.getAttribute('aria-label')).toBe(name);
      expect(box.checked).toBe(checked);
      // Ring and tick are decoration only.
      for (const mark of bubble.querySelectorAll('.check-ring, .check-tick'))
        expect(mark.getAttribute('aria-hidden')).toBe('true');
      // Text first, then the check, then ⋮ and the handle.
      expect(
        [...bubble.children].map((child) => child.className.split(' ')[0]),
      ).toEqual(['entry-content', 'check-target', 'row-tools']);
    }
    expect(row(host, 'b').classList).toContain('done');
    // The link preview sits inside the bubble, above the text.
    const recipe = row(host, 'c').querySelector('.bubble')!;
    expect(recipe.firstElementChild?.tagName).toBe('APP-LINK-PREVIEW-CARD');
    expect(recipe.children[1]?.classList).toContain('entry-content');
  });

  it('draws headings as a chip with title and date, without a checkbox', async () => {
    const { host } = await setup([heading('h', 'Einkaufen')]);
    const line = row(host, 'h').querySelector('.entry-line')!;
    expect(row(host, 'h').classList).toContain('heading');
    expect(line.classList).not.toContain('bubble');
    const chip = line.querySelector('.heading-content')!;
    expect(chip.querySelector('h3')?.textContent?.trim()).toBe('Einkaufen');
    const time = chip.querySelector('time')!;
    expect(time.textContent?.trim()).toBe('20.10.2030');
    expect(time.getAttribute('aria-label')).toBe('Angelegt am 20.10.2030');
    expect(chip.textContent).not.toContain('#');
    expect(line.querySelector('input[type="checkbox"]')).toBeNull();
    // No empty link row inside the chip.
    expect(chip.querySelector('.entry-links')).toBeNull();
  });
});

describe('selection bar „Bearbeiten“ and „Details“ (#195)', () => {
  it('enables both for exactly one selected entry', async () => {
    const { host } = await setup([item('a', 'Milch'), item('b', 'Brot')]);
    await select(host, 'a');
    const edit = () => button(host, 'Auswahl bearbeiten')!;
    const details = () => button(host, 'Details zur Auswahl anzeigen')!;
    expect(edit().textContent?.trim()).toBe('Bearbeiten');
    expect(details().textContent?.trim()).toBe('Details');
    expect(edit().disabled).toBe(false);
    expect(details().disabled).toBe(false);
    button(host, 'Brot auswählen')!.click();
    await settle();
    expect(edit().disabled).toBe(true);
    expect(details().disabled).toBe(true);
    button(host, 'Milch auswählen')!.click();
    button(host, 'Brot auswählen')!.click();
    await settle();
    expect(host.textContent).toContain('0 ausgewählt');
    expect(edit().disabled).toBe(true);
    expect(details().disabled).toBe(true);
  });

  it('opens the edit dialog for the selected entry and ends the selection (#271)', async () => {
    const { host, session } = await setup([
      item('a', 'Milch'),
      item('b', 'Brot'),
    ]);
    await select(host, 'b');
    button(host, 'Auswahl bearbeiten')!.click();
    await settle();
    expect(host.querySelector('.selection-bar')).toBeNull();
    const draft = session.draft();
    expect(draft?.kind === 'edit' && draft.entryId).toBe('b');
    // #271: a modal dialog, not a form in the row; AC 2: no field focused.
    expect(row(host, 'b').querySelector('form')).toBeNull();
    const dialog = host.querySelector<HTMLDialogElement>('dialog.edit-dialog')!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('textarea')).toBeTruthy();
    expect(document.activeElement).toBe(dialog.querySelector('#edit-title'));
  });

  it('opens the details of the selected entry and returns focus to the bar', async () => {
    const { host } = await setup([item('a', 'Milch')]);
    await select(host, 'a');
    const details = button(host, 'Details zur Auswahl anzeigen')!;
    details.focus();
    details.click();
    await settle();
    const dialog = host.querySelector<HTMLDialogElement>(
      'dialog[aria-labelledby="details-title"]',
    )!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('.details-text')?.textContent).toBe('Milch');
    button(host, 'Details schließen')!.click();
    await settle();
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(details);
    expect(host.querySelector('.selection-bar')).toBeTruthy();
  });

  it('ends the selection when editing from the details dialog', async () => {
    const { host, session } = await setup([item('a', 'Milch')]);
    await select(host, 'a');
    button(host, 'Details zur Auswahl anzeigen')!.click();
    await settle();
    host.querySelector<HTMLButtonElement>('.details-edit')!.click();
    await settle();
    expect(host.querySelector('.selection-bar')).toBeNull();
    expect(session.draft()?.kind).toBe('edit');
  });
});

describe('AccentPicker (#195)', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset['accent'];
  });

  it('shows six named radios in a group and marks the active colour', () => {
    localStorage.setItem(ACCENT_STORAGE_KEY, 'petrol');
    TestBed.resetTestingModule();
    const picker = TestBed.createComponent(AccentPicker);
    picker.detectChanges();
    const host = picker.nativeElement as HTMLElement;
    const group = host.querySelector('[role="radiogroup"]')!;
    expect(
      host.querySelector(`#${group.getAttribute('aria-labelledby')}`)
        ?.textContent,
    ).toBe('Akzentfarbe');
    const radios = [
      ...group.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ];
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual([
      'Lila',
      'Blau',
      'Petrol',
      'Grün',
      'Orange',
      'Beere',
    ]);
    expect(radios.map((radio) => radio.title)).toEqual(
      radios.map((radio) => radio.getAttribute('aria-label')),
    );
    expect(new Set(radios.map((radio) => radio.name)).size).toBe(1);
    expect(radios.filter((radio) => radio.checked).map((r) => r.value)).toEqual(
      ['petrol'],
    );
  });

  it('applies and stores a chosen colour at once', () => {
    TestBed.resetTestingModule();
    const picker = TestBed.createComponent(AccentPicker);
    picker.detectChanges();
    const host = picker.nativeElement as HTMLElement;
    const berry = host.querySelector<HTMLInputElement>('input[value="beere"]')!;
    berry.checked = true;
    berry.dispatchEvent(new Event('change'));
    picker.detectChanges();
    expect(TestBed.inject(AccentState).current().id).toBe('beere');
    expect(
      document.documentElement.style.getPropertyValue('--accent-hue'),
    ).toBe('355');
    expect(localStorage.getItem(ACCENT_STORAGE_KEY)).toBe('beere');
  });

  it('keeps working for this page when storage refuses to save', () => {
    TestBed.resetTestingModule();
    const state = TestBed.inject(AccentState);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => state.select('gruen')).not.toThrow();
    expect(state.current().id).toBe('gruen');
    expect(
      document.documentElement.style.getPropertyValue('--accent-hue'),
    ).toBe('150');
    vi.restoreAllMocks();
  });

  it('follows a colour picked in another tab (storage event)', () => {
    TestBed.resetTestingModule();
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = '#6E4FC1';
    document.head.append(meta);
    const state = TestBed.inject(AccentState);
    const fire = (key: string | null, newValue: string | null) =>
      window.dispatchEvent(
        new StorageEvent('storage', {
          key,
          newValue,
          storageArea: localStorage,
        }),
      );
    fire(ACCENT_STORAGE_KEY, 'petrol');
    expect(state.current().id).toBe('petrol');
    expect(
      document.documentElement.style.getPropertyValue('--accent-hue'),
    ).toBe('210');
    expect(meta.content).toBe('#007785');
    // Other keys are ignored, broken values fall back like on start.
    fire('dsl.session', 'x');
    expect(state.current().id).toBe('petrol');
    fire(ACCENT_STORAGE_KEY, '{"hue":10}');
    expect(state.current().id).toBe('lila');
    fire(ACCENT_STORAGE_KEY, 'orange');
    fire(null, null);
    expect(state.current().id).toBe('lila');
    expect(meta.content).toBe('#6E4FC1');
    // Destroyed with its injector: no listener left behind.
    fire(ACCENT_STORAGE_KEY, 'gruen');
    expect(state.current().id).toBe('gruen');
    TestBed.resetTestingModule();
    fire(ACCENT_STORAGE_KEY, 'blau');
    expect(state.current().id).toBe('gruen');
    meta.remove();
  });

  it('ignores unknown ids', () => {
    TestBed.resetTestingModule();
    const state = TestBed.inject(AccentState);
    state.select('pink');
    expect(state.current().id).toBe('lila');
    expect(
      document.documentElement.style.getPropertyValue('--accent-hue'),
    ).toBe('');
  });
});
