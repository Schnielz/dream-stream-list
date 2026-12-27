import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { FolderNameDialog } from './folder-name-dialog';
import { FolderStateService } from './folder-state';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';

function setup(
  options: {
    putFolder?: (...args: unknown[]) => Promise<unknown>;
  } = {},
) {
  const putFolder = vi.fn(
    options.putFolder ??
      (() =>
        Promise.resolve({
          status: 200,
          state: { revision: '1', folders: [], assignments: [] },
        })),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: { putFolder } },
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
  TestBed.inject(FolderStateService).setAccount('a');
  const fixture = TestBed.createComponent(FolderNameDialog);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  return { fixture, host, session, putFolder };
}

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FolderNameDialog (ADR-36, #283 part 2)', () => {
  it('creates a folder with a fresh client-generated ID', async () => {
    const t = setup();
    t.fixture.componentInstance.openCreate();
    t.fixture.detectChanges();
    expect(t.host.querySelector('h2')!.textContent).toBe('Neuer Ordner');
    const input = t.host.querySelector<HTMLInputElement>('input')!;
    input.value = 'Reisen';
    input.dispatchEvent(new Event('input'));
    t.host
      .querySelector<HTMLFormElement>('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    expect(t.putFolder).toHaveBeenCalledTimes(1);
    const [folderId, name, revision] = t.putFolder.mock.calls[0]!;
    expect(typeof folderId).toBe('string');
    expect(name).toBe('Reisen');
    expect(revision).toBe('0');
  });

  // #380: typing before the next render must not mix with a late prefill.
  it('has the final field value as soon as it is opened', () => {
    const t = setup();
    const input = () => t.host.querySelector<HTMLInputElement>('input')!;
    t.fixture.componentInstance.openRename('f1', 'Alter Name');
    expect(input().value).toBe('Alter Name');
    t.fixture.componentInstance.openRename('f2', 'Zweiter');
    expect(input().value).toBe('Zweiter');
    t.fixture.componentInstance.openCreate();
    expect(input().value).toBe('');
  });

  it('pre-fills the name and keeps the folder ID when renaming', async () => {
    const t = setup();
    t.fixture.componentInstance.openRename('f1', 'Alter Name');
    t.fixture.detectChanges();
    expect(t.host.querySelector('h2')!.textContent).toBe('Ordner umbenennen');
    const input = t.host.querySelector<HTMLInputElement>('input')!;
    expect(input.value).toBe('Alter Name');
    input.value = 'Neuer Name';
    input.dispatchEvent(new Event('input'));
    t.host
      .querySelector<HTMLFormElement>('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    expect(t.putFolder).toHaveBeenCalledWith('f1', 'Neuer Name', '0');
  });

  it('shows a short German hint when the wish was not reached (409 adoption)', async () => {
    const t = setup({
      putFolder: () =>
        Promise.resolve({
          status: 409,
          state: {
            revision: '5',
            folders: [{ folderId: 'other', name: 'Fremd', createdAt: '' }],
            assignments: [],
          },
        }),
    });
    t.fixture.componentInstance.openCreate();
    t.fixture.detectChanges();
    const input = t.host.querySelector<HTMLInputElement>('input')!;
    input.value = 'Reisen';
    input.dispatchEvent(new Event('input'));
    t.host
      .querySelector<HTMLFormElement>('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    for (let i = 0; i < 6; i++) await Promise.resolve();
    t.fixture.detectChanges();
    expect(t.host.querySelector('.notice')!.textContent).toContain(
      'nicht geklappt',
    );
    // The dialog stays open so the user can see the state and retry.
    expect(t.host.querySelector('dialog')!.open).toBe(true);
  });

  it('disables the form while offline', () => {
    const t = setup();
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
    t.fixture.componentInstance.openCreate();
    t.fixture.detectChanges();
    const input = t.host.querySelector<HTMLInputElement>('input')!;
    const submit = t.host.querySelector<HTMLButtonElement>(
      'button[type=submit]',
    )!;
    expect(input.disabled).toBe(true);
    expect(submit.disabled).toBe(true);
  });
});
