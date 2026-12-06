import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { ImageIndexEntry } from '@dream-stream/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './confirm-dialog';
import { EntryImageStore } from './entry-image-store';
import { ImageViewer, letterboxInset } from './image-viewer';
import { SAVED_MESSAGE, SessionState } from './session-state';

/** #286 AC8/AC9: paging by image halves, swipe and arrows; × close. */
const images: ImageIndexEntry[] = [1, 2, 3].map((n) => ({
  entryId: 'a',
  imageId: `00000000-0000-4000-8000-00000000000${n}`,
  position: n - 1,
  width: n === 2 ? 30 : 40,
  height: n === 2 ? 90 : 30,
}));
let fixture: ComponentFixture<ImageViewer>;
let full: ReturnType<typeof vi.fn>;

async function open(initial = images[1]!.imageId) {
  full = vi.fn((id: string) => Promise.resolve(new Blob([id])));
  TestBed.configureTestingModule({
    providers: [
      { provide: EntryImageStore, useValue: { full, loadIndex: vi.fn() } },
    ],
  });
  fixture = TestBed.createComponent(ImageViewer);
  fixture.componentRef.setInput('images', images);
  fixture.componentRef.setInput('initial', initial);
  fixture.componentRef.setInput('text', 'Milch');
  fixture.autoDetectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}
const position = (host: HTMLElement) =>
  host.querySelector('.position')?.textContent?.trim();
const half = (host: HTMLElement, name: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const pointer = (type: string, clientX: number, clientY = 100) => {
  const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
  Object.defineProperty(event, 'isPrimary', { value: true });
  return event;
};

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:full');
  URL.revokeObjectURL = vi.fn();
  const prototype = HTMLDialogElement.prototype as Partial<
    Pick<HTMLDialogElement, 'showModal' | 'close'>
  > & { open: boolean };
  if (!('showModal' in HTMLDialogElement.prototype))
    prototype.showModal = function (this: { open: boolean }) {
      this.open = true;
    };
  if (!('close' in HTMLDialogElement.prototype))
    prototype.close = function (this: { open: boolean }) {
      this.open = false;
    };
});
afterEach(() => {
  fixture?.destroy();
  TestBed.resetTestingModule();
});

it('announces the position and pages by the image halves, bounded at both ends', async () => {
  const host = await open();
  expect(position(host)).toBe('Bild 2 von 3');
  expect(host.querySelector('.position')?.getAttribute('aria-live')).toBe(
    'polite',
  );
  // No paging buttons below the image (AC8).
  expect(
    [...host.querySelectorAll('footer button')].map((b) => b.textContent),
  ).not.toContain('Nächstes Bild');
  half(host, 'Nächstes Bild').click();
  await fixture.whenStable();
  expect(position(host)).toBe('Bild 3 von 3');
  expect(half(host, 'Nächstes Bild').disabled).toBe(true);
  half(host, 'Vorheriges Bild').click();
  half(host, 'Vorheriges Bild').click();
  await fixture.whenStable();
  expect(position(host)).toBe('Bild 1 von 3');
  expect(half(host, 'Vorheriges Bild').disabled).toBe(true);
  expect(host.querySelector<HTMLElement>('.track')?.style.transform).toBe(
    'translateX(0%)',
  );
});

it('pages with the arrow keys and preloads the neighbours', async () => {
  const host = await open(images[0]!.imageId);
  await vi.waitFor(() => expect(full).toHaveBeenCalledTimes(2));
  const dialog = host.querySelector('dialog')!;
  dialog.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
  );
  await fixture.whenStable();
  expect(position(host)).toBe('Bild 2 von 3');
  expect(host.querySelector<HTMLElement>('.track')?.style.transform).toBe(
    'translateX(-100%)',
  );
  await vi.waitFor(() => expect(full).toHaveBeenCalledTimes(3));
  dialog.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
  );
  await fixture.whenStable();
  expect(position(host)).toBe('Bild 1 von 3');
});

it('a horizontal swipe pages once; its trailing click does not page again', async () => {
  const host = await open();
  const stage = host.querySelector<HTMLElement>('[data-testid="image-stage"]')!;
  const next = half(host, 'Nächstes Bild');
  next.dispatchEvent(pointer('pointerdown', 300));
  next.dispatchEvent(pointer('pointerup', 200));
  next.click();
  await fixture.whenStable();
  expect(position(host)).toBe('Bild 3 von 3');
  // Vertical or short moves are no swipe.
  stage.dispatchEvent(pointer('pointerdown', 200, 100));
  stage.dispatchEvent(pointer('pointerup', 260, 300));
  stage.dispatchEvent(pointer('pointerdown', 200));
  stage.dispatchEvent(pointer('pointerup', 230));
  await fixture.whenStable();
  expect(position(host)).toBe('Bild 3 von 3');
});

it('a pointer tap pages on pointerup even when the browser sends no click', async () => {
  const host = await open();
  const stage = host.querySelector<HTMLElement>('[data-testid="image-stage"]')!;
  // jsdom has no layout: the stage's middle is at x = 0.
  stage.dispatchEvent(pointer('pointerdown', 5));
  stage.dispatchEvent(pointer('pointerup', 6));
  await fixture.whenStable();
  expect(position(host)).toBe('Bild 3 von 3');
  stage.dispatchEvent(pointer('pointerdown', -5));
  stage.dispatchEvent(pointer('pointerup', -5));
  half(host, 'Vorheriges Bild').click();
  await fixture.whenStable();
  expect(position(host)).toBe('Bild 2 von 3');
});

it('closes with an × icon button named like the other dialogs', async () => {
  const host = await open();
  const close = half(host, 'Bildansicht schließen');
  expect(close.querySelector('svg')).not.toBeNull();
  expect(close.textContent?.trim()).toBe('');
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  close.click();
  expect(closed).toHaveBeenCalledOnce();
});

it('#293: shows no success confirmation, only problems', async () => {
  const host = await open();
  const status = () =>
    host.querySelector('dialog > p[role="status"]')?.textContent?.trim();
  const state = TestBed.inject(SessionState);
  state.writeMessage.set(SAVED_MESSAGE);
  await fixture.whenStable();
  expect(status()).toBe('');
  state.writeMessage.set('Nicht gespeichert.');
  await fixture.whenStable();
  expect(status()).toBe('Nicht gespeichert.');
});

/** #298: a round red „−“ over the image replaces the former text button. */
it('offers a round red „−“ to remove the shown image, always visible', async () => {
  const host = await open();
  const remove = host.querySelector<HTMLButtonElement>(
    'button.remove[aria-label="Bild entfernen"]',
  )!;
  expect(remove).not.toBeNull();
  expect(remove.closest('.stage')).not.toBeNull();
  expect(remove.querySelector('svg')).not.toBeNull();
  expect(remove.textContent?.trim()).toBe('');
  // No old text button left over.
  expect(
    [...host.querySelectorAll('button')].some(
      (b) => b.textContent?.trim() === 'Bild entfernen',
    ),
  ).toBe(false);
});

it('#298: asks a short confirmation without technical/undo wording before removing', async () => {
  const host = await open();
  TestBed.inject(SessionState).ready.set(true);
  await fixture.whenStable();
  const confirmSpy = vi
    .spyOn(TestBed.inject(ConfirmDialog), 'confirm')
    .mockResolvedValue(false);
  const writeImages = vi
    .spyOn(TestBed.inject(SessionState), 'writeImages')
    .mockResolvedValue(true);
  host
    .querySelector<HTMLButtonElement>(
      'button.remove[aria-label="Bild entfernen"]',
    )!
    .click();
  await fixture.whenStable();
  expect(confirmSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      message: 'Bild löschen?',
      confirmLabel: 'Löschen',
    }),
  );
  const request = confirmSpy.mock.calls[0]![0];
  expect(request.message).not.toMatch(/undo|Undo|endgültig/iu);
  expect(request.cancelLabel ?? 'Abbrechen').toBe('Abbrechen');
  // Declined: nothing is written (cancel never discards).
  expect(writeImages).not.toHaveBeenCalled();
});

it('#298: removes the shown image only after the confirmation is accepted', async () => {
  const host = await open();
  TestBed.inject(SessionState).ready.set(true);
  await fixture.whenStable();
  vi.spyOn(TestBed.inject(ConfirmDialog), 'confirm').mockResolvedValue(true);
  const writeImages = vi
    .spyOn(TestBed.inject(SessionState), 'writeImages')
    .mockResolvedValue(true);
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  host
    .querySelector<HTMLButtonElement>(
      'button.remove[aria-label="Bild entfernen"]',
    )!
    .click();
  await fixture.whenStable();
  await fixture.whenStable();
  expect(writeImages).toHaveBeenCalledWith({
    kind: 'detach',
    entryId: images[1]!.entryId,
    imageId: images[1]!.imageId,
  });
  expect(closed).toHaveBeenCalledOnce();
});

/** #298 review P3.2: the „−“ sits on the displayed picture's corner. */
it('places the remove button on the letterboxed image corner', () => {
  const stage = { w: 400, h: 300 };
  // Portrait: 100×200 scaled to 150×300 → 125 px free on each side.
  expect(letterboxInset(stage, { w: 100, h: 200 })).toEqual({
    top: 0,
    right: 125,
  });
  // Landscape: 800×200 scaled to 400×100 → 100 px free above/below.
  expect(letterboxInset(stage, { w: 800, h: 200 })).toEqual({
    top: 100,
    right: 0,
  });
  // Same aspect ratio as the stage: corner of the stage.
  expect(letterboxInset(stage, { w: 800, h: 600 })).toEqual({
    top: 0,
    right: 0,
  });
  // Unknown sizes fall back to the stage corner.
  expect(letterboxInset(null, { w: 1, h: 1 })).toEqual({ top: 0, right: 0 });
  expect(letterboxInset(stage, undefined)).toEqual({ top: 0, right: 0 });
  expect(letterboxInset({ w: 0, h: 0 }, { w: 1, h: 1 })).toEqual({
    top: 0,
    right: 0,
  });
});
