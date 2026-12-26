/**
 * #386: replaces a range of a textarea like typing would, so the native undo
 * keeps working; `input` fires as usual. Without `execCommand` (or focus) the
 * value is set directly, within `maxlength`.
 */
export function replaceRange(
  field: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string,
): void {
  field.setSelectionRange(start, end);
  if (
    document.activeElement === field &&
    typeof document.execCommand === 'function' &&
    document.execCommand(text ? 'insertText' : 'delete', false, text)
  )
    return;
  const room =
    field.maxLength < 0
      ? Infinity
      : field.maxLength - field.value.length + (end - start);
  field.setRangeText(text.slice(0, Math.max(0, room)), start, end, 'end');
  field.dispatchEvent(new InputEvent('input', { bubbles: true }));
}
