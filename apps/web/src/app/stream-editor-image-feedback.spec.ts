import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
import type {
  AuthResponse,
  Entry,
  ImageIndexEntry,
  ImageMutationRequest,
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
import { ConfirmDialog } from './confirm-dialog';
import { SessionState } from './session-state';
import { StreamEditor } from './stream-editor';
import { StreamNav } from './stream-nav';

/**
 * #286: composer previews (AC1), the list placeholder of an image create
 * (AC6: success, failure, stream switch, logout) and selection-mode taps
 * (AC7), on the real StreamEditor/SessionState/ImageOperations.
 */
const account: AuthResponse = {
  accountId: 'a',
  defaultStreamId: 's',
  authenticationGeneration: '1',
  sessionExpiresAt: '2999-01-01T00:00:00Z',
};
const item = (entryId: string, text: string, stream = 's'): Entry => ({
  entryId,
  streamId: stream,
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked: false },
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
  wipe = vi.fn(() => Promise.resolve());
  saveStreams = vi.fn(() => Promise.resolve());
  retainStreams = vi.fn(() => Promise.resolve());
}

let fixture: ComponentFixture<StreamEditor>;
let mutateImages: Mock<
  (stream: string, input: ImageMutationRequest) => Promise<unknown>
>;
let imageIndex: Mock<(stream: string) => Promise<unknown>>;
const data: Record<string, Entry[]> = {};
const index: Record<string, ImageIndexEntry[]> = {};

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
const page = (stream: string) => ({
  precondition: `p-${stream}-${data[stream]!.length}`,
  revision: String(data[stream]!.length),
  orderRevision: String(data[stream]!.length),
  epoch: 'epoch1',
  orderPrecondition: 'o1',
  entryPreconditions: Object.fromEntries(
    data[stream]!.map((entry) => [entry.entryId, 'e1']),
  ),
  entries: data[stream]!.map((entry) => structuredClone(entry)),
  order: data[stream]!.map((entry) => entry.entryId),
});
/** The server applies a create: the entry and its images become readable. */
function apply(stream: string, input: ImageMutationRequest): unknown {
  if (input.command.kind === 'createWithImages') {
    const entryId = `new-${data[stream]!.length}`;
    data[stream]!.push(item(entryId, input.command.content.text, stream));
    input.command.imageIds.forEach((imageId, position) =>
      index[stream]!.push({ entryId, imageId, position, width: 4, height: 3 }),
    );
  }
  return {
    operationId: input.operationId,
    outcome: 'applied',
    precondition: 'p2',
    undo: null,
  };
}

async function setup(entries: Entry[], images: ImageIndexEntry[] = []) {
  data['s'] = entries;
  data['t'] = [];
  index['s'] = images;
  index['t'] = [];
  mutateImages = vi.fn((stream: string, input: ImageMutationRequest) =>
    Promise.resolve(apply(stream, input)),
  );
  imageIndex = vi.fn((stream: string) =>
    Promise.resolve({ revision: '1', images: [...index[stream]!] }),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn((stream: string) => Promise.resolve(page(stream))),
          linkPreview: vi.fn(() => new Promise(() => undefined)),
          imageIndex,
          imageBlob: vi.fn(() => new Promise(() => undefined)),
          uploadImage: vi.fn(() => Promise.resolve()),
          mutateImages,
          mutate: vi.fn(),
          logout: vi.fn(() => Promise.resolve({ loggedOut: true })),
        },
      },
      { provide: OfflineCache, useValue: new FakeCache() },
    ],
  });
  const session = TestBed.inject(SessionState);
  const nav = TestBed.inject(StreamNav);
  session.account.set(account);
  session.streams.set(
    ['s', 't'].map((streamId) => ({
      streamId,
      name: streamId === 's' ? 'Familie' : 'Garten',
      createdAt: '2030-01-01T00:00:00Z',
      lastActivityAt: '2030-01-01T00:00:00.000Z',
      role: 'owner',
      revision: '0',
      orderRevision: '0',
    })),
  );
  await session.select('s');
  nav.show();
  TestBed.inject(I18n).setLanguage('de');
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  const host = fixture.nativeElement as HTMLElement;
  return { host, session };
}
const named = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) =>
      (candidate.getAttribute('aria-label') ??
        candidate.textContent?.trim()) === name,
  );
const row = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`li[data-entry-id="${id}"]`)!;
const placeholders = (host: HTMLElement) => [
  ...host.querySelectorAll<HTMLElement>('[data-image-placeholder]'),
];
/** A composer draft with one locally selected image, as the picker leaves it. */
async function composeWithImage(session: SessionState, text: string) {
  session.imageOperations.stage('s').add(new Blob(['photo']));
  session.composerImagesPending.set(true);
  session.beginCreate('item');
  session.setDraftText(text);
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
  URL.createObjectURL = vi.fn(() => 'blob:local');
  URL.revokeObjectURL = vi.fn();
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

describe('composer image previews (#286 AC1)', () => {
  it('shows the kept selection at the draft; × removes one, a preview reopens the picker', async () => {
    const { host, session } = await setup([]);
    session.imageOperations.stage('s').add(new Blob(['one']));
    session.imageOperations.selection('s')!.add(new Blob(['two']));
    await settle();
    const strip = () =>
      host.querySelector<HTMLElement>('.composer-zone app-image-draft-strip');
    expect(strip()?.querySelectorAll('img')).toHaveLength(2);
    // #293: each preview carries its own round „−“ remove button.
    const removes = [
      ...strip()!.querySelectorAll<HTMLButtonElement>(
        'li button[aria-label="Bild entfernen"]',
      ),
    ];
    expect(removes).toHaveLength(2);
    expect(removes.every((b) => b.classList.contains('remove'))).toBe(true);
    removes[0]!.click();
    await settle();
    expect(strip()?.querySelectorAll('img')).toHaveLength(1);
    expect(session.composerImagesPending()).toBe(true);
    named(strip()!, 'Bild 1 von 1 – Auswahl öffnen')!.click();
    await settle();
    expect(
      host.querySelector('.composer-zone [aria-label="Bildauswahl"]'),
    ).not.toBeNull();
  });

  it('keeps the selection with its stream: hidden elsewhere, back on return', async () => {
    const { host, session } = await setup([]);
    session.imageOperations.stage('s').add(new Blob(['one']));
    await settle();
    await session.select('t');
    await settle();
    expect(host.querySelector('app-image-draft-strip')).toBeNull();
    await session.select('s');
    await settle();
    expect(host.querySelectorAll('app-image-draft-strip img')).toHaveLength(1);
    expect(session.composerImagesPending()).toBe(true);
  });
});

describe('image create placeholder (#286 AC6)', () => {
  it('appears at the list end without status text and leaves once the entry with its image is displayed', async () => {
    const { host, session } = await setup([item('x', 'Alt')]);
    let commit!: () => void;
    mutateImages.mockImplementationOnce(
      (stream, input) =>
        new Promise((resolve) => {
          commit = () => resolve(apply(stream, input));
        }),
    );
    await composeWithImage(session, 'Foto vom Markt');
    await session.saveDraft();
    await settle();
    const [placeholder] = placeholders(host);
    expect(placeholder?.textContent).toContain('Foto vom Markt');
    expect(placeholder?.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(placeholder?.querySelector('button')).toBeNull();
    // Where the entry will appear: after the confirmed rows.
    const scroll = host.querySelector('.stream-scroll')!;
    const lists = [...scroll.querySelectorAll(':scope > ul')];
    expect(lists.at(-1)?.classList.contains('image-placeholders')).toBe(true);
    expect(session.writeMessage()).not.toMatch(
      /Bildvorgang|Bilder gespeichert/u,
    );
    expect(host.querySelector('li[data-entry-id="new-1"]')).toBeNull();
    commit();
    await settle();
    expect(row(host, 'new-1')).not.toBeNull();
    expect(placeholders(host)).toHaveLength(0);
    expect(session.imageOperations.confirmed()).toHaveLength(0);
    expect(session.writeMessage()).not.toMatch(
      /Bildvorgang|Bilder gespeichert/u,
    );
  });

  it('offers recovery on the placeholder after a failure; nothing global', async () => {
    const { host, session } = await setup([]);
    mutateImages.mockRejectedValueOnce(new ApiFailure(422));
    await composeWithImage(session, 'Kaputt');
    await session.saveDraft();
    await settle();
    const [placeholder] = placeholders(host);
    expect(placeholder?.querySelector('[role="progressbar"]')).toBeNull();
    expect(placeholder?.textContent).toContain('kann nicht verwendet werden');
    expect(named(placeholder!, 'Erneut speichern')).toBeDefined();
    expect(named(placeholder!, 'Verwerfen')).toBeDefined();
    expect(document.querySelector('[aria-label="Bildvorgänge"]')).toBeNull();
    vi.spyOn(TestBed.inject(ConfirmDialog), 'confirm').mockResolvedValue(true);
    named(placeholder!, 'Verwerfen')!.click();
    await settle();
    expect(placeholders(host)).toHaveLength(0);
    expect(mutateImages).toHaveBeenCalledOnce();
  });

  it('shows the placeholder only in its own stream and drops it on logout', async () => {
    const { host, session } = await setup([]);
    mutateImages.mockImplementationOnce(() => new Promise(() => undefined));
    await composeWithImage(session, 'Unterwegs');
    await session.saveDraft();
    await settle();
    expect(placeholders(host)).toHaveLength(1);
    await session.select('t');
    await settle();
    expect(placeholders(host)).toHaveLength(0);
    await session.select('s');
    await settle();
    expect(placeholders(host)).toHaveLength(1);
    vi.spyOn(TestBed.inject(ConfirmDialog), 'confirm').mockResolvedValue(true);
    await session.logout();
    await settle();
    expect(session.imageOperations.operations()).toHaveLength(0);
    expect(placeholders(host)).toHaveLength(0);
  });
});

describe('confirmed create without flash (#286 review P2)', () => {
  /** Commits the create while the next image index reads wait. */
  async function confirmWithSlowIndex(text: string) {
    const ctx = await setup([item('x', text)]);
    await composeWithImage(ctx.session, text);
    const reads: (() => void)[] = [];
    const fails: ((error: unknown) => void)[] = [];
    imageIndex.mockImplementation(
      (stream: string) =>
        new Promise((resolve, reject) => {
          reads.push(() =>
            resolve({ revision: '2', images: [...index[stream]!] }),
          );
          fails.push(reject);
        }),
    );
    await ctx.session.saveDraft();
    await settle();
    return { ...ctx, reads, fails };
  }
  it('never shows the new row beside its placeholder while the image index read is slow', async () => {
    const { host, session, reads } = await confirmWithSlowIndex('Markt');
    // The entry list already has the new entry; its images are unknown.
    expect(session.entries().map((entry) => entry.entryId)).toContain('new-1');
    expect(reads.length).toBeGreaterThan(0);
    expect(placeholders(host)).toHaveLength(1);
    expect(host.querySelector('li[data-entry-id="new-1"]')).toBeNull();
    // An older entry with the same text stays visible.
    expect(row(host, 'x')).not.toBeNull();
    reads.forEach((read) => read());
    await settle();
    expect(placeholders(host)).toHaveLength(0);
    expect(row(host, 'new-1')).not.toBeNull();
    expect(row(host, 'new-1').querySelector('.thumbnail')).not.toBeNull();
    expect(session.imageOperations.confirmed()).toHaveLength(0);
  });
  it('shows the row without images and drops the placeholder when the image index read fails', async () => {
    const { host, fails } = await confirmWithSlowIndex('Markt');
    expect(placeholders(host)).toHaveLength(1);
    fails.forEach((fail) => fail(new ApiFailure(503)));
    await settle();
    expect(placeholders(host)).toHaveLength(0);
    expect(row(host, 'new-1')).not.toBeNull();
    expect(row(host, 'x')).not.toBeNull();
  });
});

describe('placeholder account scope (#286)', () => {
  it('shows image placeholders only to the account that started them', async () => {
    const { host, session } = await setup([]);
    mutateImages.mockImplementationOnce(() => new Promise(() => undefined));
    await composeWithImage(session, 'Unterwegs');
    await session.saveDraft();
    await settle();
    expect(placeholders(host)).toHaveLength(1);
    // Another account on the same stream id, before any cleanup ran.
    session.account.set({ ...account, accountId: 'b' });
    await settle();
    expect(placeholders(host)).toHaveLength(0);
  });
});

describe('stream access loss (#286)', () => {
  it('a fresh stream list without a stream drops its invisible image work with a notice', async () => {
    const { session } = await setup([]);
    await session.select('t');
    session.imageOperations.stage('t').add(new Blob(['one']));
    await session.select('s');
    expect(session.imageOperations.hasForStream('t')).toBe(true);
    session.setConfirmedStreams([session.streams()[0]!]);
    expect(session.imageOperations.hasForStream('t')).toBe(false);
    expect(session.writeMessage()).toContain('nicht mehr zugänglich');
  });
});

describe('selection mode taps (#286 AC7)', () => {
  it('a long press whose own click landed outside the row never swallows the next tap', async () => {
    const entry: Entry = {
      entryId: 'a',
      streamId: 's',
      type: 'item',
      createdAt: '2030-01-01T00:00:00Z',
      content: {
        text: 'Milch',
        checked: false,
        price: { amountMinor: 250, currency: 'EUR' },
      },
    };
    const { host } = await setup([entry, item('b', 'Brot')]);
    const editor = fixture.componentInstance as unknown as {
      selecting: { set(value: boolean): void };
      selection: {
        set(value: ReadonlySet<string>): void;
      } & (() => ReadonlySet<string>);
      suppressClick: boolean;
    };
    // State after a mouse long press on „Brot“ whose pointerup (the bar
    // shifted the rows) produced no click on a row.
    editor.selecting.set(true);
    editor.selection.set(new Set(['b']));
    editor.suppressClick = true;
    await settle();
    const chip = row(host, 'a').querySelector<HTMLElement>('.price-chip')!;
    chip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    chip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(editor.selection().has('a')).toBe(true);
  });

  it('a tap on an image preview, chip, link or text only toggles the row', async () => {
    const entry: Entry = {
      entryId: 'a',
      streamId: 's',
      type: 'item',
      createdAt: '2030-01-01T00:00:00Z',
      content: {
        text: 'Milch https://example.com',
        checked: false,
        price: { amountMinor: 250, currency: 'EUR' },
      },
    };
    const { host, session } = await setup(
      [entry, item('b', 'Brot')],
      [
        {
          entryId: 'a',
          imageId: '00000000-0000-4000-8000-000000000001',
          position: 0,
          width: 4,
          height: 3,
        },
      ],
    );
    const editor = fixture.componentInstance as unknown as {
      selecting: { set(value: boolean): void };
      selection: () => ReadonlySet<string>;
    };
    editor.selecting.set(true);
    await settle();
    const selected = () => editor.selection().has('a');
    const targets = [
      row(host, 'a').querySelector<HTMLElement>('.thumbnail'),
      row(host, 'a').querySelector<HTMLElement>('.price-chip'),
      row(host, 'a').querySelector<HTMLElement>('.entry-preview a'),
      row(host, 'a').querySelector<HTMLElement>('.entry-text'),
    ];
    let expected = false;
    for (const [i, target] of targets.entries()) {
      expect([i, target]).not.toEqual([i, null]);
      if (!target) continue;
      const click = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(click);
      await settle();
      expected = !expected;
      expect(selected()).toBe(expected);
      if (target.matches('a')) expect(click.defaultPrevented).toBe(true);
    }
    expect(host.querySelector('[aria-label="Bildansicht"]')).toBeNull();
    expect(session.draft()).toBeNull();
    expect(
      host.querySelector<HTMLDialogElement>('dialog.edit-dialog')?.open,
    ).toBeFalsy();
  });
});
