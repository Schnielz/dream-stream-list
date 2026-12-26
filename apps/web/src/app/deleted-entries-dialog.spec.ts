import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeletedEntry } from '@dream-stream/contracts';
import { DeletedEntriesDialog } from './deleted-entries-dialog';
import { I18n } from './i18n/i18n';
import { OfflineCache } from './offline-cache';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';

const deleted = (entryId: string, extra: Partial<DeletedEntry> = {}) => ({
  entryId,
  type: 'item' as const,
  text: entryId,
  deletedAt: '2030-01-02T10:00:00.000Z',
  byAgent: false,
  imageCount: 0,
  ...extra,
});

/** A scoped-free entry page of stream `home` with these item texts. */
const page = (revision: string, ...texts: string[]) => ({
  revision,
  orderRevision: revision,
  precondition: `p${revision}`,
  order: texts,
  entries: texts.map((text) => ({
    entryId: text,
    streamId: 'home',
    type: 'item',
    createdAt: '2030-01-01T00:00:00.000Z',
    content: { text, checked: false },
  })),
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

async function setup(entries: DeletedEntry[] = [deleted('a'), deleted('b')]) {
  const api = {
    deletedEntries: vi.fn((): Promise<unknown> =>
      Promise.resolve({ entries, truncated: false }),
    ),
    restoreDeletedEntry: vi.fn(
      (_streamId: string, body: { entryId: string }): Promise<unknown> =>
        Promise.resolve({ entryId: body.entryId, restored: true }),
    ),
    entries: vi.fn((): Promise<unknown> => Promise.resolve(page('1', 'keep'))),
  };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('de');
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([]);
  await session.select('home');
  const fixture = TestBed.createComponent(DeletedEntriesDialog);
  document.body.append(fixture.nativeElement as HTMLElement);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const settle = () => flush(fixture);
  const open = async () => {
    fixture.componentInstance.open();
    await settle();
  };
  const buttons = () => [
    ...host.querySelectorAll<HTMLButtonElement>('button.restore'),
  ];
  const texts = () =>
    [...host.querySelectorAll('li .text')].map((el) => el.textContent?.trim());
  return { api, session, fixture, host, open, settle, buttons, texts };
}

async function flush(fixture: ComponentFixture<unknown>) {
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }
}

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true, languages: ['de'] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('DeletedEntriesDialog (ADR-42, #189)', () => {
  it('loads on every open and shows loading, empty and the hint', async () => {
    const t = await setup([]);
    const answer = deferred<unknown>();
    t.api.deletedEntries.mockReturnValueOnce(answer.promise);
    t.fixture.componentInstance.open();
    t.fixture.detectChanges();
    expect(t.host.textContent).toContain('Wird geladen');
    answer.resolve({ entries: [], truncated: false });
    await t.settle();
    expect(t.host.textContent).toContain('Keine gelöschten Einträge');
    expect(t.host.textContent).toContain(
      'Gelöschte Einträge kannst du 7 Tage lang wiederherstellen.',
    );
    t.host.querySelector<HTMLButtonElement>('button.close')!.click();
    await t.open();
    expect(t.api.deletedEntries).toHaveBeenCalledTimes(2);
  });

  it('offers a retry after a failed load', async () => {
    const t = await setup();
    t.api.deletedEntries.mockRejectedValueOnce(new NetworkFailure('x'));
    await t.open();
    const retry = [...t.host.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Erneut versuchen',
    )!;
    retry.click();
    await t.settle();
    expect(t.texts()).toEqual(['a', 'b']);
  });

  it('shows plain text, the agent and the image count, and names each button', async () => {
    const t = await setup([
      deleted('a', { text: '**Milch**', byAgent: true, imageCount: 2 }),
      deleted('b'),
    ]);
    await t.open();
    expect(t.texts()).toEqual(['Milch', 'b']);
    const [first, second] = [...t.host.querySelectorAll('li')];
    expect(first!.textContent).toContain('von einem Agenten');
    expect(first!.textContent).toContain('2 Bilder');
    expect(second!.textContent).not.toContain('Agenten');
    expect(second!.textContent).not.toContain('Bild');
    expect(t.buttons()[0]!.getAttribute('aria-label')).toBe(
      'Wiederherstellen: Milch',
    );
  });

  it('disables only the pressed row, then removes it, reloads the stream and focuses the next row', async () => {
    const t = await setup();
    await t.open();
    const answer = deferred<unknown>();
    t.api.restoreDeletedEntry.mockReturnValueOnce(answer.promise);
    t.api.entries.mockResolvedValue(page('2', 'keep', 'a'));
    t.buttons()[0]!.click();
    t.fixture.detectChanges();
    expect(t.buttons().map((b) => b.disabled)).toEqual([true, false]);
    answer.resolve({ entryId: 'a', restored: true });
    await t.settle();
    expect(t.api.restoreDeletedEntry).toHaveBeenCalledWith('home', {
      entryId: 'a',
      deletedAt: '2030-01-02T10:00:00.000Z',
    });
    expect(t.texts()).toEqual(['b']);
    expect(t.session.entries().map((e) => e.entryId)).toEqual(['keep', 'a']);
    expect(document.activeElement).toBe(t.buttons()[0]);

    t.buttons()[0]!.click();
    await t.settle();
    expect(document.activeElement).toBe(t.host.querySelector('h2'));
    expect(t.host.textContent).toContain('Keine gelöschten Einträge');
  });

  it('reloads the stream while a dialog holds refreshes back, keeping the composer draft without review', async () => {
    const t = await setup();
    await t.open();
    t.session.holdBackgroundRefresh();
    t.session.beginCreate('item');
    t.session.setDraftText('noch nicht gesendet');
    t.api.entries.mockResolvedValue(page('2', 'keep', 'a'));
    t.buttons()[0]!.click();
    await t.settle();
    expect(t.session.entries().map((e) => e.entryId)).toEqual(['keep', 'a']);
    expect(t.session.draft()?.content.text).toBe('noch nicht gesendet');
    expect(t.session.needsReview()).toBe(false);
    expect(t.session.externalChanges()).toBe(0);
  });

  it('keeps the stream refresh pending when the reload fails', async () => {
    const t = await setup();
    await t.open();
    t.api.entries.mockRejectedValue(new NetworkFailure('x'));
    t.buttons()[0]!.click();
    await t.settle();
    expect(t.session.refreshPending()).toBe(true);
    expect(t.texts()).toEqual(['b']);
  });

  it('reloads the list and explains a 409', async () => {
    const t = await setup();
    await t.open();
    t.api.restoreDeletedEntry.mockRejectedValueOnce(new ApiFailure(409));
    t.api.deletedEntries.mockResolvedValue({
      entries: [deleted('b')],
      truncated: false,
    });
    t.buttons()[0]!.click();
    await t.settle();
    expect(t.texts()).toEqual(['b']);
    expect(t.host.textContent).toContain(
      'Der Eintrag kann nicht mehr wiederhergestellt werden.',
    );
  });

  it('keeps the row after a network failure and repeats the same request', async () => {
    const t = await setup();
    await t.open();
    t.api.restoreDeletedEntry.mockRejectedValueOnce(new NetworkFailure('x'));
    t.buttons()[0]!.click();
    await t.settle();
    expect(t.texts()).toEqual(['a', 'b']);
    expect(t.buttons()[0]!.disabled).toBe(false);
    expect(t.host.textContent).toContain(
      'Wiederherstellen hat nicht geklappt. Bitte erneut versuchen.',
    );
    t.buttons()[0]!.click();
    await t.settle();
    const calls = t.api.restoreDeletedEntry.mock.calls;
    expect(calls[1]).toEqual(calls[0]);
    expect(t.texts()).toEqual(['b']);
  });

  it('drops answers after an account or stream change and starts clean on reopen', async () => {
    const t = await setup();
    await t.open();
    const answer = deferred<unknown>();
    t.api.restoreDeletedEntry.mockReturnValueOnce(answer.promise);
    t.buttons()[0]!.click();
    t.session.account.set({
      ...t.session.account()!,
      authenticationGeneration: '2',
    });
    const reads = t.api.entries.mock.calls.length;
    answer.resolve({ entryId: 'a', restored: true });
    await t.settle();
    expect(t.texts()).toEqual(['a', 'b']);
    expect(t.api.entries.mock.calls.length).toBe(reads);
    t.host.querySelector<HTMLButtonElement>('button.close')!.click();
    await t.open();
    expect(t.buttons().map((b) => b.disabled)).toEqual([false, false]);
  });

  it('closes when the open stream changes', async () => {
    const t = await setup();
    await t.open();
    const dialog = t.host.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    t.session.selected.set('other');
    await t.settle();
    expect(dialog.open).toBe(false);
  });

  it('speaks English', async () => {
    const t = await setup([deleted('a', { byAgent: true, imageCount: 1 })]);
    TestBed.inject(I18n).setLanguage('en');
    await t.open();
    expect(t.host.querySelector('h2')!.textContent?.trim()).toBe(
      'Deleted entries',
    );
    expect(t.host.textContent).toContain('by an agent');
    expect(t.host.textContent).toContain('1 image');
    expect(t.buttons()[0]!.getAttribute('aria-label')).toBe('Restore: a');
  });
});
