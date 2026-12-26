import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ArchivedStreamsState } from './archived-streams-state';
import { FolderStateService } from './folder-state';
import { OfflineCache } from './offline-cache';
import { ApiFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamList } from './stream-list';
import { StreamNav } from './stream-nav';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { I18n } from './i18n/i18n';

/**
 * #352 (ADR-39 §4, leaf B): English assertions for the stream overview.
 * German is asserted in `stream-list.spec.ts`; this covers the same
 * component switched to English, including an `aria-label`.
 */
function setup(options: { fail?: boolean } = {}) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          search: vi.fn(() => Promise.resolve({ hits: [], truncated: false })),
          putArchivedStream: vi.fn((streamId: string, archived: boolean) =>
            options.fail
              ? Promise.reject(new ApiFailure(500))
              : Promise.resolve({ streamIds: archived ? [streamId] : [] }),
          ),
        },
      },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('en');
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'home',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([
    {
      streamId: 'home',
      name: 'Shopping',
      createdAt: '2030-01-01T00:00:00Z',
      lastActivityAt: '2030-01-01T00:00:00.000Z',
      role: 'owner',
      revision: '0',
      orderRevision: '0',
    },
  ]);
  TestBed.inject(FolderStateService).setAccount('a');
  TestBed.inject(StreamNav);
  const fixture = TestBed.createComponent(StreamList);
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement, session };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('shows the English heading, search placeholder and new-stream aria-label', () => {
  const { host } = setup();
  expect(host.querySelector('h2')!.textContent).toBe('Streams');
  expect(
    host.querySelector<HTMLInputElement>('input[type=search]')!.placeholder,
  ).toBe('Search streams and entries');
  expect(host.querySelector('[aria-label="New stream"]')).not.toBeNull();
  expect(host.textContent).not.toContain('Streams und Einträge durchsuchen');
});

it('shows the English stream archive texts (ADR-40, #284)', async () => {
  const { fixture, host } = setup();
  const archive = TestBed.inject(ArchivedStreamsState);
  const settle = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === name,
    );
  archive.setAccount('a');
  TestBed.inject(SessionState).streams.update((streams) => [
    ...streams,
    { ...streams[0]!, streamId: 'old', name: 'Old' },
  ]);
  fixture.detectChanges();
  // A single stream opens directly; this test stays on the list.
  TestBed.inject(StreamNav).view.set('list');
  const menu = () => {
    host.querySelector<HTMLElement>('[aria-label="Options for Old"]')!.click();
    fixture.detectChanges();
  };
  menu();
  button('Archive')!.click();
  await settle();
  button('Archive')!.click();
  await settle();
  expect(host.querySelector('h2')!.textContent).toBe('Archive');
  expect(
    host.querySelector<HTMLInputElement>('input[type=search]')!.placeholder,
  ).toBe('Search archive');
  menu();
  button('Restore')!.click();
  await settle();
  expect(host.textContent).toContain('No archived streams.');
});

it.each([
  [true, 'Archiving failed.'],
  [false, 'Restoring failed.'],
])('reports a refused write in English (%s)', async (archiving, text) => {
  const { fixture, host } = setup({ fail: true });
  const list = fixture.componentInstance as unknown as {
    setArchived(row: unknown, archived: boolean): Promise<void>;
  };
  TestBed.inject(ArchivedStreamsState).setAccount('a');
  await list.setArchived({ stream: { streamId: 'home' } }, archiving);
  fixture.detectChanges();
  expect(host.querySelector('.notice')!.textContent?.trim()).toBe(text);
});
