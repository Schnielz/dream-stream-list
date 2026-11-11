import { expect, test } from '@playwright/test';
import { tokenColor } from './theme.js';

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 390, height: 360 },
]) {
  test(`responsive shell keeps account controls reachable at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.route('**/v1/auth/session', (route) =>
      route.fulfill({ status: 401, json: {} }),
    );
    await page.goto('/');
    const shell = page.locator('main');
    await expect(page.getByLabel('Benutzername')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Anmelden', exact: true }),
    ).toBeVisible();
    await expect(shell).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('body')).toHaveCSS(
      'color',
      await tokenColor(page, '--ink'),
    );
    const bounds = await shell.boundingBox();
    expect(bounds).not.toBeNull();
    if (viewport.width > 600) {
      expect(bounds!.width).toBe(780);
      expect(bounds!.y).toBe(32);
    } else {
      expect(bounds!.width).toBe(viewport.width);
      expect(bounds!.y).toBe(0);
    }
    await expect(page.getByTestId('scroll-spike-viewport')).toHaveCount(0);
    await expect(page.getByText('Risikospitze', { exact: false })).toHaveCount(
      0,
    );
  });
}
