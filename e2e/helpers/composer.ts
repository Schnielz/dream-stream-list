import type { Locator, Page } from '@playwright/test';

/**
 * #420: heading and images sit in the composer's „+“ menu. Opens it when
 * closed and returns the action (language-independent opener).
 */
export async function composerAction(
  scope: Page | Locator,
  name: 'Überschrift hinzufügen' | 'Bilder auswählen',
): Promise<Locator> {
  const menu = scope.locator('.composer-menu');
  if (!(await menu.isVisible())) await scope.locator('.add-more').click();
  return menu.getByRole('button', { name, exact: true });
}
