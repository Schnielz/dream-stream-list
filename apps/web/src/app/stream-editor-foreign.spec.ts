import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { I18n } from './i18n/i18n';
import type {
  AuthResponse,
  Entry,
  EntryCreator,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { SharingState } from './sharing-state';
import { StreamEditor } from './stream-editor';

/** #232: foreign bubbles (tail left, name bottom left) and their a11y. */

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
const self: EntryCreator = { self: true, name: 'nils' };
const anna: EntryCreator = { self: false, name: 'Anna' };

class FakeCache extends TransferCacheDouble {
  readImageIndex = vi.fn(() => Promise.resolve(null));
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
  saveStreams = vi.fn(() => Promise.resolve());
  retainStreams = vi.fn(() => Promise.resolve());
}

let fixture: ComponentFixture<StreamEditor>;
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** #237: how the open stream `s` is listed and shared. */
interface Sharing {
  readonly role?: 'owner' | 'editor';
  readonly members?: readonly string[];
}

async function setup(
  entries: Entry[],
  creators: Record<string, EntryCreator> | null,
  sharing: Sharing = {},
): Promise<HTMLElement> {
  const page = () => {
    const order = entries.map((entry) => entry.entryId);
    const base = {
      precondition: 'p1',
      revision: '1',
      orderRevision: '1',
      entries: entries.map((entry) => structuredClone(entry)),
      order,
      epoch: 'E1',
      orderPrecondition: '1-O',
      entryPreconditions: Object.fromEntries(
        order.map((id) => [id, `1-${id}`]),
      ),
    };
    return creators ? { ...base, creators } : base;
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          entries: vi.fn(() => Promise.resolve(page())),
          linkPreview: vi.fn(() => new Promise(() => undefined)),
        },
      },
      { provide: OfflineCache, useValue: new FakeCache() },
    ],
  });
  const session = TestBed.inject(SessionState);
  session.account.set(account);
  session.setConfirmedStreams([
    {
      streamId: 's',
      name: 'Einkauf',
      createdAt: '2030-01-01T00:00:00Z',
      lastActivityAt: '2030-01-01T00:00:00.000Z',
      role: sharing.role ?? 'owner',
      revision: '1',
      orderRevision: '1',
    },
  ]);
  if (sharing.members)
    TestBed.inject(SharingState).streams.set([
      { streamId: 's', ownerName: 'nils', members: [...sharing.members] },
    ]);
  await session.select('s');
  TestBed.inject(I18n).setLanguage('de');
  fixture = TestBed.createComponent(StreamEditor);
  fixture.autoDetectChanges();
  await settle();
  return fixture.nativeElement as HTMLElement;
}

const row = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`li[data-entry-id="${id}"]`)!;
/** Text of the elements an `aria-describedby` points at. */
const description = (host: HTMLElement, element: Element) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => host.querySelector(`[id="${id}"]`)?.textContent?.trim())
    .join(' ');

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: (_name: string, callback: () => Promise<unknown>) => callback(),
    },
  });
  // jsdom has no modal dialogs (as in stream-editor-bubbles.spec.ts).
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
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

describe('foreign bubbles (#232)', () => {
  it('marks a foreign item and names its creator for screen readers', async () => {
    const host = await setup(
      [item('mine', 'Milch'), item('theirs', 'Brot', true)],
      { mine: self, theirs: anna },
    );
    const theirs = row(host, 'theirs');
    expect(theirs.classList).toContain('foreign');
    expect(theirs.classList).toContain('done');
    const name = theirs.querySelector('.creator-name')!;
    expect(name.textContent?.trim()).toBe('von Anna');
    expect(name.querySelector('.sr-only')?.textContent).toBe('von ');
    // Read once, as the description below, not again as its own line.
    expect(name.getAttribute('aria-hidden')).toBe('true');
    const text = theirs.querySelector('button.entry-text')!;
    const check = theirs.querySelector('input[type="checkbox"]')!;
    expect(text.textContent?.trim()).toBe('Brot');
    expect(description(host, text)).toBe('von Anna');
    expect(check.getAttribute('aria-label')).toBe('Brot');
    expect(description(host, check)).toBe('von Anna');
  });

  it('gives own items no foreign marking and no description (#237: only the hidden own name)', async () => {
    const host = await setup([item('mine', 'Milch'), item('theirs', 'Brot')], {
      mine: self,
      theirs: anna,
    });
    const mine = row(host, 'mine');
    expect(mine.className).not.toContain('foreign');
    expect(mine.querySelector('.creator-name')).toBeNull();
    // #237: the stream shows a foreign entry, so it is shared: own name
    // bottom right, hidden from screen readers.
    const own = mine.querySelector('.own-name')!;
    expect(own.textContent?.trim()).toBe('nils');
    expect(own.getAttribute('aria-hidden')).toBe('true');
    expect(own.hasAttribute('id')).toBe(false);
    // Text button and checkbox carry no description (the drag handle keeps
    // its existing `drag-help`).
    for (const element of mine.querySelectorAll(
      'button.entry-text, input[type="checkbox"]',
    ))
      expect(element.hasAttribute('aria-describedby')).toBe(false);
    expect(
      mine.querySelector('.drag-handle')?.getAttribute('aria-describedby'),
    ).toBe('drag-help');
    expect(row(host, 'theirs').querySelector('.own-name')).toBeNull();
  });

  it('leaves headings unchanged, also foreign ones', async () => {
    const host = await setup([heading('h', 'Bäcker'), heading('o', 'Eigen')], {
      h: anna,
      o: self,
    });
    for (const id of ['h', 'o']) {
      const chip = row(host, id);
      expect(chip.className).not.toContain('foreign');
      expect(chip.className).not.toContain('own-named');
      expect(chip.querySelector('.creator-name, .own-name')).toBeNull();
    }
  });

  it('marks nothing without creators (older server), also in a shared stream', async () => {
    const host = await setup([item('theirs', 'Brot')], null, {
      members: ['Anna'],
    });
    expect(host.querySelector('li.foreign, li.own-named')).toBeNull();
    expect(host.querySelector('.creator-name, .own-name')).toBeNull();
  });

  it('shows „Hinzugefügt von“ only in the details of a foreign entry', async () => {
    const host = await setup([item('mine', 'Milch'), item('theirs', 'Brot')], {
      mine: self,
      theirs: anna,
    });
    const details = (id: string) => {
      row(host, id).querySelector<HTMLButtonElement>('.menu-trigger')!.click();
      return settle().then(async () => {
        [
          ...row(host, id).querySelectorAll<HTMLButtonElement>(
            '.entry-actions button',
          ),
        ]
          .find((button) => button.textContent?.includes('Details'))!
          .click();
        await settle();
        return [...host.querySelectorAll('dialog dt')].map((dt) => [
          dt.textContent?.trim(),
          dt.nextElementSibling?.textContent?.trim(),
        ]);
      });
    };
    expect(await details('theirs')).toContainEqual(['Hinzugefügt von', 'Anna']);
    host.querySelector<HTMLButtonElement>('.details-close')!.click();
    await settle();
    expect((await details('mine')).map(([term]) => term)).not.toContain(
      'Hinzugefügt von',
    );
  });
});

describe('own name in shared streams (#237)', () => {
  const ownNames = (host: HTMLElement) =>
    [...host.querySelectorAll('li.own-named')].map((li) => [
      li.getAttribute('data-entry-id'),
      li.querySelector('.own-name')?.textContent?.trim(),
    ]);

  it('names own items in an own stream shared with someone', async () => {
    const host = await setup(
      [item('mine', 'Milch'), item('done', 'Brot', true)],
      { mine: self, done: self },
      { members: ['Anna'] },
    );
    expect(ownNames(host)).toEqual([
      ['mine', 'nils'],
      ['done', 'nils'],
    ]);
    const mine = row(host, 'mine');
    // Screen readers: nothing added (no description, hidden name).
    expect(mine.querySelector('.own-name')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
    for (const element of mine.querySelectorAll(
      'button.entry-text, input[type="checkbox"]',
    ))
      expect(element.hasAttribute('aria-describedby')).toBe(false);
    expect(
      mine.querySelector('input[type="checkbox"]')?.getAttribute('aria-label'),
    ).toBe('Milch');
  });

  it('names own items in a joined stream of someone else', async () => {
    const host = await setup(
      [item('mine', 'Milch')],
      { mine: self },
      {
        role: 'editor',
      },
    );
    expect(ownNames(host)).toEqual([['mine', 'nils']]);
  });

  it('names nobody in a private stream (no members, no foreign entries)', async () => {
    const host = await setup(
      [item('mine', 'Milch'), item('done', 'Brot', true)],
      { mine: self, done: self },
      { members: [] },
    );
    expect(host.querySelector('li.own-named, .own-name')).toBeNull();
    expect(host.querySelector('li.foreign')).toBeNull();
  });

  it('follows the sharing state while the stream is open (private ↔ shared)', async () => {
    const host = await setup(
      [
        item('mine', 'Milch'),
        heading('h', 'Bäcker'),
        item('done', 'Brot', true),
      ],
      { mine: self, h: self, done: self },
      { members: [] },
    );
    const sharing = TestBed.inject(SharingState);
    const share = async (members: string[]) => {
      sharing.streams.set([{ streamId: 's', ownerName: 'nils', members }]);
      await settle();
    };
    const named = [
      ['mine', 'nils'],
      ['done', 'nils'],
    ];
    const nothingNamed = () => {
      expect(ownNames(host)).toEqual([]);
      expect(host.querySelector('li.own-named, .own-name')).toBeNull();
    };
    nothingNamed();
    await share(['Anna']);
    expect(ownNames(host)).toEqual(named);
    await share([]);
    nothingNamed();
    await share(['Anna', 'Ben']);
    expect(ownNames(host)).toEqual(named);
    // The 60-s refresh may also drop the stream from the overview entirely.
    sharing.streams.set([]);
    await settle();
    nothingNamed();
    await share(['Anna']);
    expect(ownNames(host)).toEqual(named);
    expect(row(host, 'h').querySelector('.own-name')).toBeNull();
  });

  it('takes the account name when the page has no own entry yet', async () => {
    TestBed.resetTestingModule();
    account.username = 'nils-konto';
    try {
      const host = await setup([item('theirs', 'Brot')], { theirs: anna });
      expect(host.querySelector('.own-name')).toBeNull();
      const session = TestBed.inject(SessionState);
      expect(session.ownCreatorName()).toBe('nils-konto');
    } finally {
      delete account.username;
    }
  });
});
