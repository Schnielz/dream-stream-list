import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmDialog, ConfirmDialogHost } from './confirm-dialog';
import { I18n } from './i18n/i18n';

let fixture: ComponentFixture<ConfirmDialogHost>;

beforeEach(() => {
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
  fixture = TestBed.createComponent(ConfirmDialogHost);
  // #352: these specs assert German texts; the catalog defaults to English.
  TestBed.inject(I18n).setLanguage('de');
  fixture.autoDetectChanges();
});
afterEach(() => {
  fixture.destroy();
  TestBed.resetTestingModule();
});

const host = () => fixture.nativeElement as HTMLElement;
const dialog = () => host().querySelector('dialog')!;
const button = (name: string) =>
  [...host().querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === name,
  )!;

it('shows the request, resolves true on the confirming action and closes', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const promise = service.confirm({
    message: 'Entwurf und Bildauswahl verwerfen?',
    confirmLabel: 'Verwerfen',
  });
  await fixture.whenStable();
  expect(dialog().textContent).toContain('Entwurf und Bildauswahl verwerfen?');
  expect(button('Verwerfen')).not.toBeNull();
  expect(button('Abbrechen')).not.toBeNull();
  button('Verwerfen').click();
  await expect(promise).resolves.toBe(true);
  await fixture.whenStable();
  expect(dialog().hasAttribute('open')).toBe(false);
});

it('defaults to „Abbrechen“ and resolves false on it', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const promise = service.confirm({
    message: 'Bild löschen?',
    confirmLabel: 'Löschen',
  });
  await fixture.whenStable();
  button('Abbrechen').click();
  await expect(promise).resolves.toBe(false);
});

it('focuses the cancel/safe action first (never the destructive one)', async () => {
  const service = TestBed.inject(ConfirmDialog);
  void service.confirm({ message: 'Bild löschen?', confirmLabel: 'Löschen' });
  await fixture.whenStable();
  expect(button('Abbrechen').hasAttribute('autofocus')).toBe(true);
  expect(button('Löschen').hasAttribute('autofocus')).toBe(false);
});

it('Escape cancels (native dialog `cancel` event) without discarding first', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const promise = service.confirm({
    message: 'Abmelden?',
    confirmLabel: 'Abmelden',
  });
  await fixture.whenStable();
  dialog().dispatchEvent(new Event('cancel', { cancelable: true }));
  await expect(promise).resolves.toBe(false);
});

it('a backdrop tap (click lands on the dialog itself) cancels', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const promise = service.confirm({
    message: 'Bild löschen?',
    confirmLabel: 'Löschen',
  });
  await fixture.whenStable();
  const box = dialog();
  vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({
    left: 100,
    right: 300,
    top: 100,
    bottom: 300,
    width: 200,
    height: 200,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  });
  box.dispatchEvent(
    new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }),
  );
  await expect(promise).resolves.toBe(false);
});

it('a tap on the dialog box itself (its own padding) does not cancel (#298 review P3.1)', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const promise = service.confirm({
    message: 'Bild löschen?',
    confirmLabel: 'Löschen',
  });
  await fixture.whenStable();
  const box = dialog();
  vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({
    left: 100,
    right: 300,
    top: 100,
    bottom: 300,
    width: 200,
    height: 200,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  });
  // Inside the box's own bounds (its padding, no child covers that area –
  // the click target is still the dialog element itself, like a real tap
  // on the true backdrop, but this one must not cancel).
  box.dispatchEvent(
    new MouseEvent('click', { bubbles: true, clientX: 150, clientY: 150 }),
  );
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settled).toBe(false);
  button('Abbrechen').click();
  await promise;
});

it('a click on the message/buttons never bubbles to document-level listeners', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const promise = service.confirm({
    message: 'Bild löschen?',
    confirmLabel: 'Löschen',
  });
  await fixture.whenStable();
  const outside = vi.fn();
  document.addEventListener('click', outside);
  try {
    button('Löschen').click();
    await promise;
  } finally {
    document.removeEventListener('click', outside);
  }
  expect(outside).not.toHaveBeenCalled();
});

it('returns focus to whatever triggered the confirm', async () => {
  const trigger = document.createElement('button');
  document.body.append(trigger);
  trigger.focus();
  try {
    const service = TestBed.inject(ConfirmDialog);
    const promise = service.confirm({
      message: 'Bild löschen?',
      confirmLabel: 'Löschen',
    });
    await fixture.whenStable();
    expect(document.activeElement).not.toBe(trigger);
    button('Abbrechen').click();
    await promise;
    expect(document.activeElement).toBe(trigger);
  } finally {
    trigger.remove();
  }
});

it('shows only one dialog at a time; a second request waits its turn', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const first = service.confirm({ message: 'Erstens?', confirmLabel: 'Ok' });
  const second = service.confirm({ message: 'Zweitens?', confirmLabel: 'Ok' });
  await fixture.whenStable();
  expect(dialog().textContent).toContain('Erstens?');
  expect(dialog().textContent).not.toContain('Zweitens?');
  button('Ok').click();
  await expect(first).resolves.toBe(true);
  await fixture.whenStable();
  expect(dialog().textContent).toContain('Zweitens?');
  button('Ok').click();
  await expect(second).resolves.toBe(true);
});

it('names the destructive action red/danger when requested', async () => {
  const service = TestBed.inject(ConfirmDialog);
  void service.confirm({
    message: 'Bild löschen?',
    confirmLabel: 'Löschen',
    danger: true,
  });
  await fixture.whenStable();
  expect(button('Löschen').classList.contains('danger')).toBe(true);
});

it('wires aria-labelledby/aria-describedby to the actual question text (#298 review P2.3)', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const promise = service.confirm({
    message: 'Offene Bildauswahl verwerfen?',
    confirmLabel: 'Verwerfen',
  });
  await fixture.whenStable();
  const labelledBy = dialog().getAttribute('aria-labelledby');
  const describedBy = dialog().getAttribute('aria-describedby');
  expect(labelledBy).toBeTruthy();
  expect(describedBy).toBeTruthy();
  const labelElement = document.getElementById(labelledBy ?? '');
  const descElement = document.getElementById(describedBy ?? '');
  expect(labelElement?.textContent).toContain('Offene Bildauswahl verwerfen?');
  expect(descElement?.textContent).toContain('Offene Bildauswahl verwerfen?');
  expect(dialog().getAttribute('aria-label')).toBeNull();
  button('Abbrechen').click();
  await promise;
});

it('cancelAll resolves every open/queued confirm as a cancel and closes (#298 review P1)', async () => {
  const service = TestBed.inject(ConfirmDialog);
  const first = service.confirm({ message: 'Erstens?', confirmLabel: 'Ok' });
  const second = service.confirm({ message: 'Zweitens?', confirmLabel: 'Ok' });
  await fixture.whenStable();
  expect(dialog().textContent).toContain('Erstens?');
  service.cancelAll();
  await expect(first).resolves.toBe(false);
  await expect(second).resolves.toBe(false);
  expect(service.request()).toBeNull();
  await fixture.whenStable();
  expect(dialog().hasAttribute('open')).toBe(false);
  // A fresh request after cancelAll must work normally again.
  const third = service.confirm({ message: 'Drittens?', confirmLabel: 'Ok' });
  await fixture.whenStable();
  expect(dialog().textContent).toContain('Drittens?');
  button('Ok').click();
  await expect(third).resolves.toBe(true);
});

it('cancelAll is a no-op without any pending confirm', () => {
  const service = TestBed.inject(ConfirmDialog);
  expect(() => service.cancelAll()).not.toThrow();
  expect(service.request()).toBeNull();
});
