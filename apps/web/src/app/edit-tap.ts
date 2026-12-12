/**
 * #321 part B 6: controls and sub-dialogs that keep their own action even
 * on a plain tap of a confirmed row (its own menu/checkbox/link/drag
 * handle/image, or anything inside an open sub-dialog like the image
 * viewer or picker, which live inside the row DOM).
 */
const OWN_ACTION =
  'button, a, input, label, select, textarea, summary, dialog, [role="group"], [contenteditable], app-link-preview-card, .row-tools, .entry-actions';

/**
 * #321 part B 6: true when `target` is inside `line` (an `.entry-line`)
 * but not inside any of its own-action children – the free area (bubble
 * padding, text gaps, price-row gaps, creator name, image-grid gaps) that
 * opens the row's edit dialog on a plain tap.
 */
export function freeAreaTap(
  target: EventTarget | null,
  line: Element,
): boolean {
  if (!(target instanceof Element)) return false;
  if (!line.contains(target)) return false;
  const own = target.closest(OWN_ACTION);
  return !(own && line.contains(own));
}
