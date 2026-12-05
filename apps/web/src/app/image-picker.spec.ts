import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ImagePicker } from './image-picker';
import { SessionState } from './session-state';
import { EntryImageStore } from './entry-image-store';
import { ReadApi } from './read-api';

const revokeUrl = vi.fn();
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('navigator', { onLine: true });
  URL.createObjectURL = vi.fn(() => 'blob:test');
  revokeUrl.mockClear();
  URL.revokeObjectURL = revokeUrl;
});
afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});
async function setup(entry = '') {
  const api = {
    entries: vi.fn().mockResolvedValue({
      precondition: 'p1',
      revision: '0',
      orderRevision: '0',
      epoch: 'epoch1',
      orderPrecondition: 'o1',
      entryPreconditions: {},
      order: [],
      entries: [],
    }),
    uploadImage: vi.fn(),
    mutateImages: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: ReadApi, useValue: api },
      { provide: EntryImageStore, useValue: { index: signal([]) } },
    ],
  });
  const state = TestBed.inject(SessionState);
  state.account.set({
    accountId: 'a',
    defaultStreamId: 's',
    authenticationGeneration: '1',
    sessionExpiresAt: '2999-01-01',
  });
  state.streams.set([
    {
      streamId: 's',
      name: 'Test',
      role: 'owner',
      revision: '0',
      orderRevision: '0',
      createdAt: '2030-01-01T00:00:00Z',
    },
  ]);
  await state.select('s');
  const fixture = TestBed.createComponent(ImagePicker);
  fixture.componentRef.setInput('entryId', entry);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  return { fixture, host: fixture.nativeElement as HTMLElement, state, api };
}
it('uses a modal dialog, hidden independent gallery/camera inputs, and one local confirmation', async () => {
  const { host, api } = await setup();
  expect(host.querySelector('dialog')?.open).toBe(true);
  const inputs = [...host.querySelectorAll('input[type=file]')];
  expect(inputs).toHaveLength(2);
  expect(inputs.every((input) => input.hasAttribute('hidden'))).toBe(true);
  expect(inputs[1]?.getAttribute('capture')).toBe('environment');
  expect(host.textContent).toContain('Galerie');
  expect(host.textContent).toContain('Foto aufnehmen');
  expect(host.textContent).toContain('Übernehmen');
  expect(host.textContent).not.toContain('Uploads senden');
  expect(api.uploadImage).not.toHaveBeenCalled();
});
it('preserves a local selection when the picker is destroyed and reopens it without uploading', async () => {
  const { fixture, state, host, api } = await setup();
  const batch = state.imageOperations.stage('s');
  batch.add(new Blob(['photo']));
  fixture.detectChanges();
  const remove = host.querySelector<HTMLButtonElement>(
    '[aria-label="Bild aus Auswahl entfernen"]',
  );
  expect(remove).not.toBeNull();
  expect(remove?.textContent).toContain('×');
  expect(host.querySelector('figcaption')).toBeNull();
  fixture.destroy();
  expect(state.imageOperations.stage('s').files()).toHaveLength(1);
  expect(api.uploadImage).not.toHaveBeenCalled();
  expect(revokeUrl).not.toHaveBeenCalled();
});
it('does not select composer images into an existing text edit', async () => {
  const { host, state, fixture } = await setup();
  state.draft.set({
    kind: 'edit',
    entryId: 'e',
    type: 'item',
    content: { text: 'Existing text', checked: false },
  });
  fixture.detectChanges();
  expect(host.querySelector('input')?.disabled).toBe(true);
  expect(state.draft()?.kind).toBe('edit');
});
it('always resets the file input after an invalid file so it can be chosen again', async () => {
  const { host, fixture } = await setup();
  const input = host.querySelector('input')!;
  const values: string[] = [];
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File(['not an image'], 'note.png', { type: 'image/png' })],
  });
  Object.defineProperty(input, 'value', {
    configurable: true,
    get: () => values.at(-1) ?? 'C:\\fakepath\\note.png',
    set: (value: string) => values.push(value),
  });
  input.dispatchEvent(new Event('change'));
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    'Nur JPEG, PNG oder WebP',
  );
  expect(values).toContain('');
});
it('#286: closing keeps and applies the selection; icon sources, no „Auswahl behalten und schließen“', async () => {
  const { fixture, state, host } = await setup();
  expect(host.textContent).not.toContain('Auswahl behalten');
  const sources = [...host.querySelectorAll('.sources button')];
  expect(sources).toHaveLength(2);
  expect(sources.every((button) => button.querySelector('svg'))).toBe(true);
  // Camera icon for the camera, a picture icon for the gallery (AC4).
  expect(sources[1]?.querySelector('circle[r="3.5"]')).not.toBeNull();
  expect(sources[0]?.querySelector('rect')).not.toBeNull();
  const close = host.querySelector<HTMLButtonElement>(
    '[aria-label="Bildauswahl schließen"]',
  )!;
  expect(close.querySelector('svg')).not.toBeNull();
  state.imageOperations.stage('s').add(new Blob(['photo']));
  fixture.detectChanges();
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  close.click();
  expect(closed).toHaveBeenCalledOnce();
  expect(state.composerImagesPending()).toBe(true);
  expect(state.imageOperations.selection('s')?.files()).toHaveLength(1);
});
