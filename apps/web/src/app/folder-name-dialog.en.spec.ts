import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FolderNameDialog } from './folder-name-dialog';
import { FolderStateService } from './folder-state';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { I18n } from './i18n/i18n';

/**
 * #352 (ADR-39 §4, leaf B): English assertions for the folder naming
 * dialog. German is asserted in `folder-name-dialog.spec.ts`.
 */
function setup() {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: {} },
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
  session.streams.set([]);
  TestBed.inject(FolderStateService).setAccount('a');
  const fixture = TestBed.createComponent(FolderNameDialog);
  fixture.detectChanges();
  return { fixture, host: fixture.nativeElement as HTMLElement };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('shows the English create title, Name label and close aria-label', () => {
  const { fixture, host } = setup();
  fixture.componentInstance.openCreate();
  fixture.detectChanges();
  expect(host.querySelector('h2')!.textContent).toBe('New folder');
  expect(host.querySelector('label')!.textContent?.trim()).toMatch(/^Name/);
  expect(host.querySelector('[aria-label="Close"]')).not.toBeNull();
  expect(host.textContent).not.toContain('Neuer Ordner');
});
