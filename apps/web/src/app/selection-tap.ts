/** Row controls that keep their own action while selecting. */
const OWN_ACTION = '.select-toggle, .row-tools, .entry-actions, dialog';

/**
 * #286 AC7: in selection mode a tap anywhere on a confirmed row – text,
 * chips, links, link cards, image previews – only toggles that row. Returns
 * the row's entry id when the click belongs to such a row inside `list`.
 */
export function selectionTapEntry(
  target: EventTarget | null,
  list: Element,
): string | null {
  if (!(target instanceof Element)) return null;
  const row = target.closest<HTMLElement>('li[data-entry-id]');
  if (!row || !list.contains(row)) return null;
  const own = target.closest(OWN_ACTION);
  if (own && row.contains(own)) return null;
  return row.dataset['entryId'] ?? null;
}
