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

/** Returns whether the browser will report this with a `close` event. */
export function closeModalDialog(dialog: HTMLDialogElement): boolean {
  if (!dialog.open) return false;
  if (typeof dialog.close === 'function') {
    dialog.close();
    return true;
  }
  dialog.removeAttribute('open');
  return false;
}
