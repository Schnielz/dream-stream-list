import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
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
import { ConfirmDialog } from './confirm-dialog';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';
import { StreamNav } from './stream-nav';

/**
 * #272 × #271: the edit dialog's „Bilder“ section. Attach/detach bump the
 * entry revision (ADR-31), so an image write never runs beside an open text
 * draft: an unchanged draft hands over to the row's picker (no write, the
 * dialog and its history layer close); a changed one says „Erst speichern“.
 */

const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const item = (entryId: string, text: string): Entry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false },
});
const image = (entryId: string, n: number, position: number) => ({
  entryId,
  imageId: `00000000-0000-4000-8000-00000000000${n}`,
  position,
  width: 40,
  height: 30,
});

class FakeCache extends TransferCacheDouble {
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
  outboxPut = vi.fn(() => Promise.resolve(true));
  readImageIndex = vi.fn(() => Promise.resolve(null));
  saveImageIndex = vi.fn(() => Promise.resolve());
  readThumbnail = vi.fn(() => Promise.resolve(null));
  saveThumbnail = vi.fn(() => Promise.resolve());
}

let fixture: ComponentFixture<StreamEditor>;
let mutate: Mock<
  (stream: string, input: OnlineMutationRequest) => Promise<unknown>
>;
let mutateImages: Mock<(...args: unknown[]) => Promise<unknown>>;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function setup(entries: Entry[], images: ReturnType<typeof image>[]) {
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
  mutateImages = vi.fn(() => new Promise<unknown>(() => undefined));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn(() => Promise.resolve(page())),
          linkPreview: vi.fn(() => new Promise(() => undefined)),
          imageIndex: vi.fn(() => Promise.resolve({ revision: '1', images })),
          imageBlob: vi.fn(() => new Promise(() => undefined)),
          mutateImages,
          mutate,
        },
      },
      { provide: OfflineCache, useValue: new FakeCache() },
    ],
  });
  const session = TestBed.inject(SessionState);
  const nav = TestBed.inject(StreamNav);
  session.account.set(account);
  // The image store only publishes for a stream the account still lists.
  session.streams.set([
    {
      streamId: 's',
      name: 'Familie',
      createdAt: '2030-01-01T00:00:00Z',
      lastActivityAt: '2030-01-01T00:00:00.000Z',
      role: 'owner',
      revision: '0',
      orderRevision: '0',
    },
  ]);
  await session.select('s');
  nav.show();
  TestBed.inject(I18n).setLanguage('de');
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
const section = (host: HTMLElement) =>
  dialog(host).querySelector<HTMLElement>('[data-testid="edit-images"]');
const tiles = (host: HTMLElement) => [
  ...(section(host)?.querySelectorAll<HTMLElement>('.edit-image-tile') ?? []),
];
const tileRemove = (host: HTMLElement, index: number) =>
  tiles(host)[index]?.querySelector<HTMLButtonElement>('button.remove');
const addButton = (host: HTMLElement) =>
  dialog(host).querySelector<HTMLButtonElement>(
    '[data-testid="edit-images-add"]',
  )!;
const named = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) =>
      (candidate.getAttribute('aria-label') ??
        candidate.textContent?.trim()) === name,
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

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
  const prototype = HTMLDialogElement.prototype as Partial<
    Pick<HTMLDialogElement, 'showModal' | 'close'>
  > & { open: boolean };
  if (!('showModal' in HTMLDialogElement.prototype))
    prototype.showModal = function (this: { open: boolean }) {
      this.open = true;
    };
  if (!('close' in HTMLDialogElement.prototype))
    prototype.close = function (this: { open: boolean }) {
      this.open = false;
    };
});
afterEach(() => {
  fixture?.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('edit dialog images (#272 × #271)', () => {
  it('shows the image count; an unchanged draft hands over to the row picker without a write', async () => {
    const { host, session } = await setup(
      [item('a', 'Milch'), item('b', 'Brot')],
      [image('a', 1, 0), image('a', 2, 1)],
    );
    await editFromMenu(host, 'a');
    expect(dialog(host).open).toBe(true);
    expect(tiles(host)).toHaveLength(2);
    expect(section(host)?.textContent).not.toContain('Bilder am Eintrag');
    expect(addButton(host).disabled).toBe(false);
    addButton(host).click();
    await settle();
    expect(dialog(host).open).toBe(false);
    expect(session.draft()).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
    expect(mutateImages).not.toHaveBeenCalled();
    // The entry's own picker opened in its row (not in another row).
    expect(
      row(host, 'a').querySelector('[aria-label="Bildauswahl"]'),
    ).not.toBeNull();
    expect(
      row(host, 'b').querySelector('[aria-label="Bildauswahl"]'),
    ).toBeNull();
    expect(session.imagesOpen()).toBe(true);
  });

  it('a changed draft keeps images locked until saved or cancelled', async () => {
    const { host, session } = await setup([item('a', 'Milch')], []);
    await editFromMenu(host, 'a');
    expect(tiles(host)).toHaveLength(0);
    const field = dialog(host).querySelector('textarea')!;
    field.value = 'Hafermilch';
    field.dispatchEvent(new Event('input'));
    await settle();
    expect(addButton(host).disabled).toBe(true);
    expect(section(host)?.textContent).toContain(
      'Erst speichern oder abbrechen',
    );
    addButton(host).click();
    await settle();
    expect(dialog(host).open).toBe(true);
    expect(session.draft()?.kind).toBe('edit');
    expect(
      row(host, 'a').querySelector('[aria-label="Bildauswahl"]'),
    ).toBeNull();
  });

  it('four images: no further add from the dialog', async () => {
    const { host } = await setup(
      [item('a', 'Milch')],
      [0, 1, 2, 3].map((n) => image('a', n, n)),
    );
    await editFromMenu(host, 'a');
    expect(tiles(host)).toHaveLength(4);
    expect(addButton(host).disabled).toBe(true);
  });

  it('offline: the hand-over is disabled', async () => {
    const { host, session } = await setup([item('a', 'Milch')], []);
    await editFromMenu(host, 'a');
    session.online.set(false);
    await settle();
    expect(addButton(host).disabled).toBe(true);
  });
});

const pickerOf = (root: ParentNode) =>
  root.querySelector<HTMLElement>('[aria-label="Bildauswahl"]');
const fileInput = (root: ParentNode) =>
  pickerOf(root)?.querySelector<HTMLButtonElement>('.sources button');
async function openMenu(host: HTMLElement, id: string): Promise<void> {
  const trigger = row(host, id).querySelector<HTMLButtonElement>(
    '.menu-trigger',
  )!;
  trigger.focus();
  trigger.click();
  await settle();
}

describe('image picker focus, close and back (#272 review)', () => {
  it('#286 AC2: neither row menu, details nor the image grid offer „Bild hinzufügen“', async () => {
    const { host } = await setup([item('a', 'Milch')], [image('a', 1, 0)]);
    expect(named(row(host, 'a'), 'Bild hinzufügen')).toBeUndefined();
    await openMenu(host, 'a');
    expect(named(row(host, 'a'), 'Bearbeiten')).toBeDefined();
    expect(named(row(host, 'a'), 'Bild hinzufügen')).toBeUndefined();
    named(host, 'Details anzeigen')!.click();
    await settle();
    const details = [...host.querySelectorAll('dialog')].find(
      (candidate) => !candidate.classList.contains('edit-dialog'),
    )!;
    expect(named(details, 'Bild hinzufügen')).toBeUndefined();
  });

  it('dialog hand-over: the focus lands in the picker, not on the row', async () => {
    const { host } = await setup([item('a', 'Milch')], []);
    await editFromMenu(host, 'a');
    addButton(host).click();
    await settle();
    expect(document.activeElement).toBe(fileInput(row(host, 'a')));
  });

  it('„Bildauswahl schließen“ returns the focus to the row, never the body', async () => {
    const { host } = await setup(
      [item('a', 'Milch'), item('b', 'Brot')],
      [image('a', 1, 0)],
    );
    await editFromMenu(host, 'a');
    addButton(host).click();
    await settle();
    named(pickerOf(row(host, 'a'))!, 'Bildauswahl schließen')!.click();
    await settle();
    expect(pickerOf(row(host, 'a'))).toBeNull();
    // No kept selection: the row menu takes the focus.
    expect(document.activeElement).toBe(
      row(host, 'a').querySelector('.menu-trigger'),
    );
  });

  it('Back with the row picker open closes the picker (no lock notice)', async () => {
    const { host, nav, session } = await setup([item('a', 'Milch')], []);
    await editFromMenu(host, 'a');
    addButton(host).click();
    await settle();
    expect(session.imagesOpen()).toBe(true);
    expect(nav.back()).toBe(true);
    await settle();
    expect(pickerOf(row(host, 'a'))).toBeNull();
    expect(session.imagesOpen()).toBe(false);
    expect(nav.notice()).toBe('');
    expect(nav.view()).toBe('stream');
    expect(document.activeElement).toBe(
      row(host, 'a').querySelector('.menu-trigger'),
    );
  });

  it('openImagesFromEdit itself refuses a changed draft (readiness guard)', async () => {
    const { host, session } = await setup([item('a', 'Milch')], []);
    await editFromMenu(host, 'a');
    const field = dialog(host).querySelector('textarea')!;
    field.value = 'Hafermilch';
    field.dispatchEvent(new Event('input'));
    await settle();
    // Called directly, past the disabled button.
    fixture.componentInstance['openImagesFromEdit']();
    await settle();
    expect(session.draft()?.kind).toBe('edit');
    expect(session.draft()?.content.text).toBe('Hafermilch');
    expect(dialog(host).open).toBe(true);
    expect(pickerOf(row(host, 'a'))).toBeNull();
  });
});

describe('composer image picker closes (#272 review)', () => {
  const composer = (host: HTMLElement) =>
    host.querySelector<HTMLElement>('.composer-zone')!;
  const toggle = (host: HTMLElement) =>
    named(host.querySelector('.composer-menu')!, 'Bilder auswählen')!;
  // #420: the picker's opener sits in the „+“ menu, which closes itself.
  const addMore = (host: HTMLElement) =>
    host.querySelector<HTMLElement>('.add-more')!;

  it('has a close control that returns the focus to its toggle', async () => {
    const { host } = await setup([], []);
    toggle(host).click();
    await settle();
    expect(document.activeElement).toBe(fileInput(composer(host)));
    named(pickerOf(composer(host))!, 'Bildauswahl schließen')!.click();
    await settle();
    expect(pickerOf(composer(host))).toBeNull();
    expect(document.activeElement).toBe(addMore(host));
    toggle(host).click();
    await settle();
    expect(pickerOf(composer(host))).not.toBeNull();
  });

  it('closes after a confirmed create and after clearing the draft', async () => {
    const { host, session } = await setup([], []);
    toggle(host).click();
    await settle();
    const textarea = host.querySelector<HTMLTextAreaElement>(
      '.composer-input textarea',
    )!;
    named(pickerOf(composer(host))!, 'Bildauswahl schließen')!.click();
    await settle();
    textarea.value = 'Eier';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(pickerOf(composer(host))).toBeNull();
    await session.saveDraft();
    await settle();
    expect(mutate).toHaveBeenCalledOnce();
    expect(session.draft()).toBeNull();
    expect(pickerOf(composer(host))).toBeNull();
    toggle(host).click();
    await settle();
    named(pickerOf(composer(host))!, 'Bildauswahl schließen')!.click();
    await settle();
    textarea.value = 'Brot';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    textarea.value = '';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(session.draft()).toBeNull();
    expect(pickerOf(composer(host))).toBeNull();
  });
});

describe('edit dialog image removal (#321 part B 5c)', () => {
  async function setupWithTiles() {
    let images = [image('a', 1, 0), image('a', 2, 1)];
    mutateImages = vi.fn((..._args: unknown[]) => {
      const input = _args[1] as { operationId: string };
      return Promise.resolve({
        operationId: input.operationId,
        outcome: 'applied' as const,
        precondition: 'p2',
        undo: null,
      });
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ReadApi,
          useValue: {
            entries: vi.fn(() =>
              Promise.resolve({
                precondition: 'p1',
                revision: '1',
                orderRevision: '1',
                epoch: 'epoch1',
                orderPrecondition: 'order1',
                entryPreconditions: { a: 'tok1' },
                entries: [item('a', 'Milch')],
                order: ['a'],
              }),
            ),
            linkPreview: vi.fn(() => new Promise(() => undefined)),
            imageIndex: vi.fn(() => Promise.resolve({ revision: '1', images })),
            imageBlob: vi.fn(() => new Promise(() => undefined)),
            mutateImages: (...args: unknown[]) => {
              images = images.slice(1);
              return (
                mutateImages as unknown as (...a: unknown[]) => Promise<unknown>
              )(...args);
            },
            mutate,
          },
        },
        { provide: OfflineCache, useValue: new FakeCache() },
      ],
    });
    const session = TestBed.inject(SessionState);
    const nav = TestBed.inject(StreamNav);
    session.account.set(account);
    session.streams.set([
      {
        streamId: 's',
        name: 'Familie',
        createdAt: '2030-01-01T00:00:00Z',
        lastActivityAt: '2030-01-01T00:00:00.000Z',
        role: 'owner',
        revision: '0',
        orderRevision: '0',
      },
    ]);
    await session.select('s');
    nav.show();
    TestBed.inject(I18n).setLanguage('de');
    fixture = TestBed.createComponent(StreamEditor);
    fixture.autoDetectChanges();
    await settle();
    const host = fixture.nativeElement as HTMLElement;
    await editFromMenu(host, 'a');
    return { host, session };
  }

  it('renders a tile with a named remove button per saved image', async () => {
    const { host } = await setupWithTiles();
    expect(tiles(host)).toHaveLength(2);
    const remove = tileRemove(host, 0)!;
    expect(remove.getAttribute('aria-label')).toBe('Bild entfernen');
    // #297: the same name twice, so each says which image it removes.
    expect(
      [0, 1].map((index) =>
        dialog(host)
          .querySelector(
            `[id="${tileRemove(host, index)!.getAttribute('aria-describedby')}"]`,
          )
          ?.textContent?.trim(),
      ),
    ).toEqual(['Bild 1 von 2', 'Bild 2 von 2']);
  });

  it('cancel changes nothing; no detach request', async () => {
    const { host } = await setupWithTiles();
    vi.spyOn(TestBed.inject(ConfirmDialog), 'confirm').mockResolvedValue(false);
    tileRemove(host, 0)!.click();
    await settle();
    expect(mutateImages).not.toHaveBeenCalled();
    expect(tiles(host)).toHaveLength(2);
  });

  it('confirm removes the tile and keeps the dialog open', async () => {
    const { host, session } = await setupWithTiles();
    vi.spyOn(TestBed.inject(ConfirmDialog), 'confirm').mockResolvedValue(true);
    tileRemove(host, 0)!.click();
    await settle();
    expect(mutateImages).toHaveBeenCalledOnce();
    expect(dialog(host).open).toBe(true);
    expect(session.draft()?.kind).toBe('edit');
    expect(tiles(host)).toHaveLength(1);
  });

  it('a draft changed while the confirm is open refuses the detach', async () => {
    const { host } = await setupWithTiles();
    let resolveConfirm!: (value: boolean) => void;
    vi.spyOn(TestBed.inject(ConfirmDialog), 'confirm').mockReturnValue(
      new Promise((resolve) => {
        resolveConfirm = resolve;
      }),
    );
    tileRemove(host, 0)!.click();
    await settle();
    const field = dialog(host).querySelector('textarea')!;
    field.value = 'Hafermilch';
    field.dispatchEvent(new Event('input'));
    await settle();
    resolveConfirm(true);
    await settle();
    expect(mutateImages).not.toHaveBeenCalled();
    expect(tiles(host)).toHaveLength(2);
  });
});
