import { expect, test } from '@playwright/test';

for (const width of [390, 1200]) {
  test(`composer switches draft mode and adds with focus at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route('**/v1/auth/session', (route) =>
      route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 's',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      }),
    );
    await page.route('**/v1/streams', (route) =>
      route.fulfill({
        json: {
          streams: [
            { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
          ],
        },
      }),
    );
    await page.route('**/v1/streams/s/entries', (route) =>
      route.fulfill({
        json: {
          precondition: 'p1',
          revision: '0',
          orderRevision: '0',
          order: [],
          entries: [],
        },
      }),
    );
    const commands: unknown[] = [];
    await page.route('**/v1/streams/s/mutations', (route) => {
      const body = route.request().postDataJSON() as {
        operationId: string;
        command: unknown;
      };
      commands.push(body.command);
      return route.fulfill({
        json: {
          operationId: body.operationId,
          outcome: 'applied',
          precondition: 'p2',
          undo: null,
        },
      });
    });
    await page.goto('/');
    const composer = page.getByRole('region', { name: 'Composer' });
    const input = composer.locator('textarea');
    const select = page.getByRole('button', {
      name: 'Einträge auswählen',
      exact: true,
    });
    await expect(select).toBeEnabled();
    await composer
      .getByRole('button', { name: 'Überschrift hinzufügen' })
      .click();
    await expect(select).toBeEnabled();
    await composer
      .getByRole('button', { name: 'Zurück zum Listeneintrag' })
      .click();
    await expect(select).toBeEnabled();
    await input.fill('Mein Entwurf');
    const toggle = composer.getByRole('button', {
      name: 'Überschrift hinzufügen',
    });
    await expect(toggle).toBeEnabled();
    await toggle.click();
    await expect(input).toHaveValue('Mein Entwurf');
    await expect(input).toBeFocused();
    await expect(
      composer.getByRole('button', { name: 'Zurück zum Listeneintrag' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await composer
      .getByRole('button', { name: 'Überschrift hinzufügen' })
      .click();
    await expect.poll(() => commands.length).toBe(1);
    expect(commands[0]).toMatchObject({
      kind: 'create',
      type: 'heading',
      content: { text: 'Mein Entwurf' },
    });
    await expect(
      page.getByText('Gespeichert – vom Server bestätigt.'),
    ).toBeVisible();
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();
    await expect(
      composer.getByRole('button', { name: 'Eintrag hinzufügen' }),
    ).toBeVisible();
    await input.fill('Zweite Zeile');
    await input.press('Enter');
    await expect.poll(() => commands.length).toBe(2);
    expect(commands[1]).toMatchObject({
      kind: 'create',
      type: 'item',
      content: { text: 'Zweite Zeile', checked: false },
    });
    await expect(page.getByTestId('write-status')).toHaveText(
      'Gespeichert – vom Server bestätigt.',
    );
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();
    await composer
      .getByRole('button', { name: 'Überschrift hinzufügen' })
      .click();
    await expect(
      composer.getByRole('button', { name: 'Zurück zum Listeneintrag' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(select).toBeEnabled();
    await input.fill('Leere Auswahl');
    await composer.locator('.composer-add').click();
    await expect.poll(() => commands.length).toBe(3);
    expect(commands[2]).toMatchObject({
      kind: 'create',
      type: 'heading',
      content: { text: 'Leere Auswahl' },
    });
  });
}
