import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Folder } from '@dream-stream/contracts';
import { FolderStateService } from './folder-state';
import { I18n } from './i18n/i18n';
import { OfflineCache } from './offline-cache';
import { PinnedStreamsState } from './pinned-streams-state';
import { ApiFailure, NetworkFailure, ReadApi } from './read-api';
import { SessionState } from './session-state';
import { StreamList } from './stream-list';
import { TransferCacheDouble } from './transfer-cache-double.spec-helper';

const stream = (streamId: string, name: string, year: number) => ({
  streamId,
  name,
  createdAt: '2029-01-01T00:00:00Z',
  lastActivityAt: `${year}-01-01T00:00:00.000Z`,
  role: 'owner' as const,
  revision: '0',
  orderRevision: '0',
});
const folder: Folder = {
  folderId: 'f1',
  name: 'Projekte',
  createdAt: '2030-01-01T00:00:00Z',
};

async function setup(pinned: string[], api: Record<string, unknown> = {}) {
  const putPinnedStream = vi.fn((id: string, value: boolean) =>
    Promise.resolve({
      streamIds: value
        ? [...pinned, id]
        : pinned.filter((other) => other !== id),
    }),
  );
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ReadApi,
        useValue: {
          pinnedStreams: () => Promise.resolve({ streamIds: pinned }),
          putPinnedStream,
          ...api,
        },
      },
      { provide: OfflineCache, useValue: new TransferCacheDouble() },
    ],
  });
  const session = TestBed.inject(SessionState);
  TestBed.inject(I18n).setLanguage('de');
  session.account.set({
    accountId: 'a',
    defaultStreamId: 'old',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  session.streams.set([
    stream('old', 'Alt', 2029),
    stream('mid', 'Mitte', 2031),
    stream('new', 'Neu', 2033),
    stream('in1', 'Drinnen alt', 2030),
    stream('in2', 'Drinnen neu', 2032),
  ]);
  TestBed.inject(FolderStateService).state.set({
    revision: '1',
    folders: [folder],
    assignments: [
      { streamId: 'in1', folderId: 'f1' },
      { streamId: 'in2', folderId: 'f1' },
    ],
  });
  const pins = TestBed.inject(PinnedStreamsState);
  pins.setAccount('a');
  await pins.refresh('a');
  const fixture = TestBed.createComponent(StreamList);
  const host = fixture.nativeElement as HTMLElement;
  const render = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await render();
  const names = () =>
    [...host.querySelectorAll('ul[aria-label="Streams"] > li')].map((li) =>
      li.querySelector('.name')!.textContent.replace(/\s+/gu, ' ').trim(),
    );
  const menu = async (name: string) => {
    host
      .querySelector<HTMLButtonElement>(`[aria-label="Optionen für ${name}"]`)!
      .click();
    await render();
    return [...host.querySelectorAll<HTMLButtonElement>('.stream-menu button')];
  };
  const action = async (name: string, label: string) => {
    (await menu(name)).find((b) => b.textContent.trim() === label)!.click();
    await render();
  };
  const notice = () => host.querySelector('.notice')?.textContent?.trim() ?? '';
  return {
    host,
    session,
    render,
    names,
    menu,
    action,
    notice,
    putPinnedStream,
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: { request: (_n: string, cb: () => Promise<unknown>) => cb() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('stream pins in the overview (ADR-44, #391)', () => {
  it('puts pinned top-level streams first by activity, the rest mixed as before', async () => {
    const t = await setup(['old', 'mid']);
    expect(t.names()).toEqual(['Mitte', 'Alt', 'Neu', 'Projekte']);
  });

  it('pins inside a folder only reorder that folder', async () => {
    const t = await setup(['in1']);
    expect(t.names()).toEqual(['Neu', 'Projekte', 'Mitte', 'Alt']);
    t.host.querySelector<HTMLButtonElement>('.folder-row')!.click();
    await t.render();
    expect(t.names()).toEqual(['Drinnen alt', 'Drinnen neu']);
  });

  it('marks pinned rows, with the name first in the row text', async () => {
    const t = await setup(['old']);
    const pinned = [...t.host.querySelectorAll('button.row')].find((row) =>
      row.textContent.includes('Alt'),
    )!;
    expect(
      pinned.closest('.row-wrap')!.querySelector('.pin-marker'),
    ).not.toBeNull();
    expect(pinned.textContent.replace(/\s+/gu, ' ').trim()).toMatch(
      /Alt.*angepinnt$/u,
    );
    expect(t.host.querySelectorAll('.pin-marker')).toHaveLength(1);
    expect(t.host.textContent).not.toContain('Standard');
  });

  it('leaves search results in their order and unmarked', async () => {
    const t = await setup(['old']);
    const input = t.host.querySelector<HTMLInputElement>('input[type=search]')!;
    input.value = 't';
    input.dispatchEvent(new Event('input'));
    await t.render();
    expect(t.names()).toEqual(['Projekte', 'Mitte', 'Alt']);
    expect(t.host.querySelector('.pin-marker')).toBeNull();
  });

  it('pins and releases from the row menu without a success message', async () => {
    const t = await setup([]);
    await t.action('Alt', 'Anpinnen');
    expect(t.putPinnedStream).toHaveBeenCalledWith('old', true);
    expect(t.names()[0]).toBe('Alt');
    expect(t.notice()).toBe('');
    const released = await setup(['old']);
    await released.action('Alt', 'Lösen');
    expect(released.putPinnedStream).toHaveBeenCalledWith('old', false);
    expect(released.names()).toEqual(['Neu', 'Projekte', 'Mitte', 'Alt']);
  });

  it('offers archive and pin for every stream, also the former default', async () => {
    const t = await setup([]);
    const labels = (await t.menu('Alt')).map((b) => b.textContent.trim());
    expect(labels).toEqual([
      'Anpinnen',
      'In Ordner verschieben …',
      'Offene Anzahl ausblenden',
      'Archivieren',
    ]);
  });

  it('disables pinning offline', async () => {
    const t = await setup([]);
    t.session.offlineSince.set('2030-01-01T00:00:00Z');
    await t.render();
    const pin = (await t.menu('Alt'))[0]!;
    expect(pin.textContent.trim()).toBe('Anpinnen');
    expect(pin.disabled).toBe(true);
  });

  it.each([
    [
      new ApiFailure(409, new Response('{"error":{"code":"PIN_LIMIT"}}')),
      'Hier sind schon 5 Streams angepinnt. Löse zuerst einen.',
    ],
    [new ApiFailure(500), 'Anpinnen fehlgeschlagen.'],
    [new NetworkFailure('down'), 'Keine Verbindung.'],
  ])('explains a refused pin (%#)', async (failure, message) => {
    const t = await setup([], {
      putPinnedStream: () => Promise.reject(failure),
    });
    await t.action('Alt', 'Anpinnen');
    expect(t.notice()).toContain(message);
    expect(t.host.querySelector('.pin-marker')).toBeNull();
  });
});
