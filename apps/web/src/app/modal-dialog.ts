/**
 * #271: shows a native dialog modally (focus trap, inert background). An
 * engine without `showModal` (old browsers, jsdom) gets a plain open dialog
 * instead of none at all.
 */
export function showModalDialog(dialog: HTMLDialogElement): void {
  if (dialog.open) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

export function closeModalDialog(dialog: HTMLDialogElement): void {
  if (!dialog.open) return;
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}
