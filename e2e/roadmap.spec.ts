import { expect, test } from '@playwright/test';

async function openAuthenticatedApp(page: import('@playwright/test').Page) {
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
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
}

for (const width of [320, 390, 1200]) {
  test(`five profile taps open the roadmap without breaking account controls at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 760 });
    await openAuthenticatedApp(page);
    const profile = page.locator('button.account');
    const roadmap = page.getByRole('dialog', { name: 'Entwicklungs-Roadmap' });
    for (let tap = 0; tap < 4; tap++) {
      await profile.click();
      await expect(roadmap).not.toBeVisible();
    }
    await expect(
      page.getByRole('button', { name: 'Konto öffnen' }),
    ).toBeVisible();
    await profile.click();
    await expect(roadmap).toBeVisible();
    await expect(roadmap).toContainText('Stand: 06.11.2026');
    await expect(roadmap).toContainText('kein Live-Status');
    await expect(
      roadmap.getByRole('region', { name: 'Statusübersicht' }),
    ).toContainText(/1\s*pausierte Teile/);
    const onlineEpic = roadmap.locator('.epic').first();
    await onlineEpic
      .getByRole('button', { name: /Privat nutzbare Online-Liste/ })
      .click();
    await expect(onlineEpic.getByText('V1-B3')).toBeVisible();
    await expect(onlineEpic.getByText('V1-B4')).toBeVisible();
    await expect(onlineEpic.getByRole('link', { name: '#107' })).toHaveCount(0);
    await expect(onlineEpic.getByRole('link', { name: '#45' })).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Konto öffnen' }),
    ).toHaveAttribute('aria-expanded', 'false');

    await roadmap
      .getByRole('navigation', { name: 'Roadmap-Phasen' })
      .getByRole('button', { name: /Nach MVP/ })
      .click();
    await expect(
      roadmap.getByRole('heading', { name: 'Produktideen nach MVP' }),
    ).toBeVisible();
    await expect(
      roadmap.getByRole('heading', { name: 'Mehr Streams & visuelles Finish' }),
    ).toHaveCount(0);
    await roadmap
      .getByRole('button', { name: /Produktideen nach MVP/ })
      .click();
    await expect(roadmap.getByRole('link', { name: '#125' })).toHaveAttribute(
      'href',
      'https://github.com/Schnielz/dream-stream-list/issues/125',
    );
    await expect(roadmap.getByRole('link', { name: '#126' })).toBeVisible();
    const geometry = await roadmap.evaluate((dialog) => {
      const rect = dialog.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        clientWidth: dialog.clientWidth,
        scrollWidth: dialog.scrollWidth,
      };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(width);
    expect(geometry.top).toBeGreaterThanOrEqual(0);
    expect(geometry.bottom).toBeLessThanOrEqual(760);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);

    await page.keyboard.press('Escape');
    await expect(roadmap).not.toBeVisible();
    await expect(profile).toBeFocused();
    await profile.click();
    await expect(page.getByRole('button', { name: 'Abmelden' })).toBeVisible();
  });
}

test('roadmap is not available before authentication', async ({ page }) => {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({ status: 401, json: { error: 'unauthorized' } }),
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Konto öffnen' })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('dialog', { name: 'Entwicklungs-Roadmap' }),
  ).toHaveCount(0);
});
