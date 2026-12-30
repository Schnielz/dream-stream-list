import { expect, test } from '@playwright/test';

test('product labels hide stream IDs while retaining selection', async ({
  page,
}) => {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: 'private-id-one',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({
      json: {
        streams: [
          {
            streamId: 'private-id-one',
            role: 'owner',
            revision: '0',
            orderRevision: '0',
          },
          {
            streamId: 'private-id-two',
            role: 'owner',
            revision: '0',
            orderRevision: '0',
          },
        ],
      },
    }),
  );
  const requested: string[] = [];
  await page.route('**/v1/streams/*/entries', (route) => {
    requested.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      json: {
        precondition: 'p1',
        revision: '0',
        orderRevision: '0',
        order: [],
        entries: [],
      },
    });
  });
  await page.goto('/');
  // Two streams: the app opens on the searchable stream list, no raw IDs.
  const list = page.getByRole('list', { name: 'Streams' });
  await expect(list.locator('button.row')).toHaveText([/Stream 1/, /Stream 2/]);
  await expect(page.getByRole('main')).not.toContainText('private-id-one');
  await expect(page.getByRole('main')).not.toContainText('private-id-two');
  await expect(page.getByTestId('scroll-spike-viewport')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Dein Stream' })).toHaveCount(
    0,
  );
  await page
    .getByRole('searchbox', { name: 'Streams und Einträge durchsuchen' })
    .fill('2');
  await expect(list.locator('button.row')).toHaveCount(1);
  await page
    .getByRole('searchbox', { name: 'Streams und Einträge durchsuchen' })
    .fill('');
  await list.getByRole('button', { name: /^Stream 2/ }).click();
  await expect(page.locator('.stream-title')).toHaveText('Stream 2');
  expect(requested).toContain('/v1/streams/private-id-two/entries');
  for (const width of [320, 390, 1200]) {
    await page.setViewportSize({ width, height: 740 });
    const toolbarBox = (await page.locator('.titleline').boundingBox())!;
    expect(toolbarBox.x).toBeGreaterThanOrEqual(0);
    expect(toolbarBox.x + toolbarBox.width).toBeLessThanOrEqual(width);
    // #420: the account button is in the stream header above 600 px only.
    const account = page.getByRole('button', { name: 'Konto öffnen' });
    if (width > 600) {
      const profileBox = (await account.boundingBox())!;
      expect(profileBox.x + profileBox.width).toBeLessThanOrEqual(width);
    } else await expect(account).toHaveCount(0);
    expect(toolbarBox.height).toBeGreaterThanOrEqual(44);
  }
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer
    .getByRole('textbox', { name: 'Neuer Eintrag' })
    .fill('Entwurf');
  // First back closes the keyboard, then the draft still locks navigation.
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(composer.locator('textarea')).not.toBeFocused();
  await expect(composer.locator('textarea')).toHaveValue('Entwurf');
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(page.locator('app-snackbar .snackbar')).toContainText(
    'Zurück erst möglich',
  );
  await expect(page.locator('.stream-title')).toBeVisible();
  await composer.getByRole('button', { name: 'Eingabe löschen' }).click();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  // First back closes the focused composer; the next leaves the stream.
  await expect(composer.locator('textarea')).not.toBeFocused();
  await expect(page.locator('.stream-title')).toBeVisible();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(list).toBeVisible();
  // The phone back button does the same: open again, then history back.
  await list.getByRole('button', { name: /^Stream 1/ }).click();
  await expect(page.locator('.stream-title')).toBeVisible();
  await page.goBack();
  await expect(list).toBeVisible();
});
