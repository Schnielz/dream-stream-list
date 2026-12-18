import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';

async function openApp(page: import('@playwright/test').Page) {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        username: 'test',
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
          {
            streamId: 's',
            name: 'Testliste',
            role: 'owner',
            revision: '0',
            orderRevision: '0',
          },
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
  await expect(page.locator('button.account')).toBeVisible();
}

for (const width of [320, 390, 1200]) {
  test(`Christmas surprise is lazy, modal and isolated at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const requests: string[] = [];
    page.on('request', (request) =>
      requests.push(`${request.method()} ${new URL(request.url()).pathname}`),
    );
    await openApp(page);
    const profile = page.locator('button.account');
    const dialog = page.getByRole('dialog', {
      name: 'Ein Blick in die Weihnachtswerkstatt',
    });
    expect(requests.some((request) => request.includes('santa-workshop'))).toBe(
      false,
    );
    await expect(page.locator('.santa-art')).toHaveCount(0);
    await profile.click();
    await expect(
      page.getByRole('button', { name: 'Abmelden', exact: true }),
    ).toBeVisible();
    for (let n = 0; n < 3; n++) {
      await profile.click();
      await expect(dialog).not.toBeVisible();
    }
    await profile.click();
    await expect(dialog).toBeVisible();
    await expect(profile).toHaveAttribute('aria-expanded', 'false');
    const close = dialog.getByRole('button', {
      name: 'Weihnachtsillustration schließen',
    });
    await expect(close).toBeFocused();
    const image = dialog.getByRole('img');
    await expect(image).toHaveAttribute(
      'src',
      '/illustrations/santa-workshop.png',
    );
    await expect(image).toHaveJSProperty('complete', true);
    await expect(image).toHaveJSProperty('naturalWidth', 941);
    await expect(image).toHaveJSProperty('naturalHeight', 1672);
    await expect(image).toHaveAttribute(
      'alt',
      /Weihnachtsmann von hinten.*Wunschliste.*RuhrTop Card/,
    );
    const response = await page.request.get(
      '/illustrations/santa-workshop.png',
    );
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toBe('image/png');
    const bytes = await response.body();
    expect(bytes.byteLength).toBe(2132910);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      'b137f01fb6a83c2cc5a4c32c8da878e571dce9b37a4538ea5ba959c024127610',
    );
    expect(bytes.readUInt32BE(16)).toBe(941);
    expect(bytes.readUInt32BE(20)).toBe(1672);
    const imageBox = (await image.boundingBox())!;
    expect(imageBox.width / imageBox.height).toBeCloseTo(941 / 1672, 3);
    // The original portrait stays intact; a tall dialog scrolls to its bottom.
    await dialog.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const imageBottom = (await image.boundingBox())!;
    const dialogBottom = (await dialog.boundingBox())!;
    expect(imageBottom.y + imageBottom.height).toBeLessThanOrEqual(
      dialogBottom.y + dialogBottom.height,
    );
    await expect(close).toBeInViewport();
    await dialog.evaluate((element) => {
      element.scrollTop = 0;
    });
    const box = await dialog.evaluate((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return {
        left,
        right,
        top,
        bottom,
        overflow: element.scrollWidth - element.clientWidth,
      };
    });
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(width);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(844);
    expect(box.overflow).toBe(0);
    // Click the backdrop, including where underlying controls could receive it.
    await page.mouse.click(2, 2);
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.screenshot({
      path: testInfo.outputPath(`santa-dialog-${width}.png`),
    });
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(profile).toBeFocused();
    await expect(page.locator('.santa-art')).toHaveCount(0);
    await profile.click();
    await expect(
      page.getByRole('button', { name: 'Abmelden', exact: true }),
    ).toBeVisible();
    for (let n = 0; n < 4; n++) await profile.click();
    await expect(dialog).toBeVisible();
    await close.click();
    await expect(profile).toBeFocused();
    await expect(dialog).not.toBeVisible();
    expect(
      requests.filter((request) => /^(POST|PUT|PATCH|DELETE) /.test(request)),
    ).toEqual([]);
    await expect(page.locator('app-roadmap')).toHaveCount(0);
  });
}

test('Christmas surprise is unavailable before login', async ({ page }) => {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.goto('/');
  await expect(
    page.locator('button.account, .santa-dialog, .santa-art'),
  ).toHaveCount(0);
});
