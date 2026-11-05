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
  const picker = page.getByRole('combobox', { name: 'Streams' });
  await expect(picker).toHaveValue('private-id-one');
  await expect(picker.locator('option')).toHaveText(['Stream 1', 'Stream 2']);
  await expect(page.getByRole('main')).not.toContainText('private-id-one');
  await expect(page.getByRole('main')).not.toContainText('private-id-two');
  await expect(page.getByTestId('scroll-spike-viewport')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Dein Stream' })).toHaveCount(
    0,
  );
  await expect(
    page.getByText('Onlinebearbeitung:', { exact: false }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Einträge auswählen' }),
  ).toHaveCount(0);
  const refresh = page.getByRole('button', { name: 'Aktuellen Stand laden' });
  const bounds = await Promise.all([
    picker.boundingBox(),
    refresh.boundingBox(),
  ]);
  expect(bounds[0]).not.toBeNull();
  expect(bounds[1]).not.toBeNull();
  expect(bounds[1]!.x).toBeGreaterThan(bounds[0]!.x + bounds[0]!.width - 1);
  for (const width of [320, 390, 1200]) {
    await page.setViewportSize({ width, height: 740 });
    const toolbar = page.locator('.titleline');
    const toolbarBox = (await toolbar.boundingBox())!;
    const profileBox = (await page
      .getByRole('button', { name: 'Konto öffnen' })
      .boundingBox())!;
    expect(toolbarBox.x).toBeGreaterThanOrEqual(0);
    expect(profileBox.x + profileBox.width).toBeLessThanOrEqual(width);
    expect(toolbarBox.height).toBeGreaterThanOrEqual(44);
  }
  await picker.selectOption('private-id-two');
  await expect(picker).toHaveValue('private-id-two');
  expect(requested).toContain('/v1/streams/private-id-two/entries');
  await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          '/v1/streams/private-id-two/entries' && response.ok(),
    ),
    refresh.click(),
  ]);
  expect(
    requested.filter((path) => path === '/v1/streams/private-id-two/entries'),
  ).toHaveLength(2);
  await expect(page.getByText('Einträge werden geladen …')).toHaveCount(0);
  const composer = page.getByRole('region', { name: 'Composer' });
  const heading = composer.getByRole('button', {
    name: 'Überschrift hinzufügen',
  });
  const style = await heading.evaluate((button) => ({
    background: getComputedStyle(button).backgroundColor,
    fontSize: Number.parseFloat(getComputedStyle(button).fontSize),
    height: button.getBoundingClientRect().height,
  }));
  expect(style.background).toBe('rgba(0, 0, 0, 0)');
  expect(style.fontSize).toBeLessThanOrEqual(13);
  expect(style.height).toBeGreaterThanOrEqual(44);
  await composer
    .getByRole('textbox', { name: 'Neuer Eintrag' })
    .fill('Entwurf');
  await expect(picker).toBeDisabled();
});
