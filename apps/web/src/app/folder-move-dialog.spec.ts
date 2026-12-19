import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';
import { FolderMoveDialog } from './folder-move-dialog';
import { FolderStateService } from './folder-state';
import { OfflineCache } from './offline-cache';
import { ReadApi } from './read-api';
import { SessionState } from './session-state';
import { I18n } from './i18n/i18n';

function setup(
  options: {
    putFolderAssignment?: (...args: unknown[]) => Promise<unknown>;
    putFolder?: (...args: unknown[]) => Promise<unknown>;
  } = {},
) {
  const putFolderAssignment = vi.fn(
    options.putFolderAssignment ??
      (() =>
        Promise.resolve({
          status: 200,
          state: { revision: '1', folders: [], assignments: [] },
        })),
  );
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
      { provide: ReadApi, useValue: { putFolderAssignment, putFolder } },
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
  const folderState = TestBed.inject(FolderStateService);
  folderState.setAccount('a');
  folderState.state.set({
    revision: '0',
    folders: [
      { folderId: 'f1', name: 'Reisen', createdAt: '2030-01-01T00:00:00Z' },
      { folderId: 'f2', name: 'Arbeit', createdAt: '2030-01-01T00:00:00Z' },
    ],
    assignments: [],
  });
  const fixture = TestBed.createComponent(FolderMoveDialog);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    host,
    session,
    folderState,
    putFolderAssignment,
    putFolder,
  };
}

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FolderMoveDialog (ADR-36/#283 part 2, „Ohne Ordner“ style #307)', () => {
  it('lists every folder and „Ohne Ordner“, highlighting the current one', () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Garten', 'f1');
    t.fixture.detectChanges();
    const choices = [
      ...t.host.querySelectorAll<HTMLButtonElement>('.choices button'),
    ];
    // Alphabetical ('de'), so "Arbeit" sorts before "Reisen".
    expect(choices.map((b) => b.textContent?.trim())).toEqual([
      'Ohne Ordner',
      'Arbeit',
      'Reisen',
    ]);
    // #307: visually and accessibly distinct from the folder choices.
    const noFolder = t.host.querySelector('.no-folder')!;
    expect(noFolder.getAttribute('aria-label')).toContain('Ohne Ordner');
    const current = choices.find((b) => b.textContent?.trim() === 'Reisen')!;
    expect(current.getAttribute('aria-current')).toBe('true');
  });

  it('assigns the stream to the chosen folder', async () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Garten', null);
    t.fixture.detectChanges();
    [...t.host.querySelectorAll<HTMLButtonElement>('.choices button')]
      .find((b) => b.textContent?.trim() === 'Arbeit')!
      .click();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(t.putFolderAssignment).toHaveBeenCalledWith('s1', 'f2', '0');
  });

  it('removes the assignment via „Ohne Ordner“', async () => {
    const t = setup();
    t.fixture.componentInstance.open('s1', 'Garten', 'f1');
    t.fixture.detectChanges();
    t.host.querySelector<HTMLButtonElement>('.no-folder')!.click();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    expect(t.putFolderAssignment).toHaveBeenCalledWith('s1', null, '0');
  });

  it('creates a new folder and assigns it in one step', async () => {
    const t = setup({
      putFolder: (folderId: unknown, name: unknown) =>
        Promise.resolve({
          status: 200,
          state: {
            revision: '1',
            folders: [{ folderId, name, createdAt: '' }],
            assignments: [],
          },
        }),
    });
    t.fixture.componentInstance.open('s1', 'Garten', null);
    t.fixture.detectChanges();
    t.host.querySelector<HTMLButtonElement>('.new-folder')!.click();
    t.fixture.detectChanges();
    const input = t.host.querySelector<HTMLInputElement>('input')!;
    input.value = 'Urlaub';
    input.dispatchEvent(new Event('input'));
    t.host
      .querySelector<HTMLFormElement>('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    for (let i = 0; i < 8; i++) await Promise.resolve();
    expect(t.putFolder).toHaveBeenCalledTimes(1);
    const newFolderId = t.putFolder.mock.calls[0]![0] as string;
    expect(t.putFolderAssignment).toHaveBeenCalledWith('s1', newFolderId, '1');
  });

  it('shows a short German hint when the wish was not reached', async () => {
    const t = setup({
      putFolderAssignment: () =>
        Promise.resolve({
          status: 409,
          state: { revision: '9', folders: [], assignments: [] },
        }),
    });
    t.fixture.componentInstance.open('s1', 'Garten', null);
    t.fixture.detectChanges();
    [...t.host.querySelectorAll<HTMLButtonElement>('.choices button')]
      .find((b) => b.textContent?.trim() === 'Reisen')!
      .click();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    t.fixture.detectChanges();
    expect(t.host.querySelector('.notice')!.textContent).toContain(
      'nicht geklappt',
    );
  });

  it('disables the choices while offline', () => {
    const t = setup();
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
    t.fixture.componentInstance.open('s1', 'Garten', null);
    t.fixture.detectChanges();
    const choices = [
      ...t.host.querySelectorAll<HTMLButtonElement>('.choices button'),
    ];
    expect(choices.every((b) => b.disabled)).toBe(true);
    expect(
      t.host.querySelector<HTMLButtonElement>('.new-folder')!.disabled,
    ).toBe(true);
  });
});
