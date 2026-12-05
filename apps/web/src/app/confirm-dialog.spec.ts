import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmDialog, ConfirmDialogHost } from './confirm-dialog';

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
  dialog().dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await expect(promise).resolves.toBe(false);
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
