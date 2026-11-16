import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type {
  AuthResponse,
  Entry,
  EntryCreator,
} from '@dream-stream/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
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

class FakeCache {
  outboxList = vi.fn(() => Promise.resolve([]));
  noticeList = vi.fn(() => Promise.resolve([]));
  saveEntries = vi.fn(() => Promise.resolve());
  readEntries = vi.fn(() => Promise.resolve(null));
}

let fixture: ComponentFixture<StreamEditor>;
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function setup(
  entries: Entry[],
  creators: Record<string, EntryCreator> | null,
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
  await session.select('s');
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

  it('leaves own items exactly as before: no class, no name, no description', async () => {
    const host = await setup([item('mine', 'Milch'), item('theirs', 'Brot')], {
      mine: self,
      theirs: anna,
    });
    const mine = row(host, 'mine');
    expect(mine.className).not.toContain('foreign');
    expect(mine.querySelector('.creator-name')).toBeNull();
    // Text button and checkbox carry no description (the drag handle keeps
    // its existing `drag-help`).
    for (const element of mine.querySelectorAll(
      'button.entry-text, input[type="checkbox"]',
    ))
      expect(element.hasAttribute('aria-describedby')).toBe(false);
    expect(
      mine.querySelector('.drag-handle')?.getAttribute('aria-describedby'),
    ).toBe('drag-help');
    expect(mine.textContent).not.toContain('nils');
  });

  it('leaves headings unchanged, also foreign ones', async () => {
    const host = await setup([heading('h', 'Bäcker')], { h: anna });
    const chip = row(host, 'h');
    expect(chip.className).not.toContain('foreign');
    expect(chip.querySelector('.creator-name')).toBeNull();
  });

  it('marks nothing without creators (older server)', async () => {
    const host = await setup([item('theirs', 'Brot')], null);
    expect(host.querySelector('li.foreign')).toBeNull();
    expect(host.querySelector('.creator-name')).toBeNull();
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
