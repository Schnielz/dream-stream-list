import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FolderStateService } from './folder-state';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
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
function setup() {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          search: vi.fn(() => Promise.resolve({ hits: [], truncated: false })),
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
