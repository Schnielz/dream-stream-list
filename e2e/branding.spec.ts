import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';

const logo = '/icons/dream-stream-list-logo-purple-v2.svg';

for (const width of [320, 390, 1440]) {
  test(`approved branding stays compact and accessible at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/v1/auth/session', (route) =>
      route.fulfill({ status: 401, json: {} }),
    );
    await page.goto('/');
    const heading = page.getByRole('heading', {
      level: 1,
      name: 'Dream Stream List',
      exact: true,
    });
    await expect(heading).toBeVisible();
    const image = heading.locator('img');
    await expect(image).toHaveAttribute('src', logo);
    await expect(image).toHaveJSProperty('naturalWidth', 940);
    await expect(image).toHaveAttribute('alt', '');
    await page.getByLabel('Benutzername').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Passwort')).toBeFocused();
    await page.getByLabel('Benutzername').fill('branding-test');
    await page.getByLabel('Passwort').fill('example-only-password');
    await expect(
      page.getByRole('button', { name: 'Registrieren', exact: true }),
    ).toBeEnabled();
    await page.screenshot({
      path: testInfo.outputPath(`branding-auth-${width}.png`),
    });

    await page.route('**/v1/auth/session', (route) =>
      route.fulfill({
        json: {
          accountId: 'a',
          username: 'branding-test',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      }),
    );
    await page.route('**/v1/streams', (route) =>
      route.fulfill({
        json: {
          streams: ['home', 'work'].map((streamId) => ({
            streamId,
            name: streamId === 'home' ? 'Einkauf' : 'Arbeit',
            role: 'owner',
            revision: '0',
            orderRevision: '0',
          })),
        },
      }),
    );
    await page.route('**/v1/streams/*/entries', (route) =>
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
    await page.reload();
    const streams = page.getByRole('list', { name: 'Streams', exact: true });
    await expect(streams).toBeVisible();
    await expect(heading).toBeVisible();
    expect((await heading.boundingBox())!.height).toBeLessThanOrEqual(36);
    await expect(page.locator('main')).toHaveJSProperty(
      'scrollWidth',
      await page.locator('main').evaluate((el) => el.clientWidth),
    );
    await page.screenshot({
      path: testInfo.outputPath(`branding-streams-${width}.png`),
    });
    await streams.getByRole('button', { name: /^Einkauf/ }).click();
    await expect(
      page.getByRole('button', { name: 'Zurück zur Streamliste' }),
    ).toBeVisible();
    await expect(heading).toBeVisible();
    await expect(
      page.getByRole('textbox', { name: 'Neuer Eintrag' }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`branding-editor-${width}.png`),
    });
    // #420: phones have the account button in the overview only.
    if (width <= 600)
      await page
        .getByRole('button', { name: 'Zurück zur Streamliste' })
        .click();
    const profile = page.locator('button.account');
    for (let tap = 0; tap < 5; tap++) await profile.click();
    const surprise = page.getByRole('dialog', {
      name: 'Ein Blick in die Weihnachtswerkstatt',
    });
    await expect(surprise).toBeVisible();
    await expect(surprise.getByRole('img')).toHaveAttribute(
      'src',
      '/illustrations/santa-workshop.png',
    );
    await page.screenshot({
      path: testInfo.outputPath(`branding-christmas-${width}.png`),
    });
    await page.keyboard.press('Escape');
    await expect(profile).toBeFocused();
  });
}

test('install metadata uses versioned purple icons with separate padded maskable artwork', async ({
  page,
  request,
}) => {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.goto('/');
  await expect(page).toHaveTitle('Dream Stream List');
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    'content',
    '#6E4FC1',
  );
  await expect(
    page.locator('link[rel="icon"][type="image/svg+xml"]'),
  ).toHaveAttribute('href', 'icons/dream-stream-list-icon-purple-v2.svg');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    'icons/apple-touch-icon-purple-v2.png',
  );
  const response = await request.get('/manifest.webmanifest');
  const manifest = (await response.json()) as {
    name: string;
    theme_color: string;
    icons: Array<{ src: string; purpose: string; sizes: string }>;
  };
  expect(manifest.name).toBe('Dream Stream List');
  expect(manifest.theme_color).toBe('#6E4FC1');
  for (const size of [192, 512]) {
    for (const purpose of ['any', 'maskable']) {
      const icon = manifest.icons.find(
        (entry) =>
          entry.sizes === `${size}x${size}` && entry.purpose === purpose,
      );
      expect(icon).toBeDefined();
      expect(icon!.src).toBe(`icons/icon-${size}-${purpose}-purple-v2.png`);
      const png = await request.get(`/${icon!.src}`);
      expect(png.ok()).toBe(true);
      const bytes = await png.body();
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
    }
  }
  for (const [path, size] of [
    ['favicon-purple-v2.png', 32],
    ['apple-touch-icon-purple-v2.png', 180],
  ] as const) {
    const png = await request.get(`/icons/${path}`);
    expect(png.ok()).toBe(true);
    const bytes = await png.body();
    expect(bytes.readUInt32BE(16)).toBe(size);
    expect(bytes.readUInt32BE(20)).toBe(size);
  }
  const svg = await (await request.get(logo)).text();
  expect(svg).not.toMatch(/<text\b|font-family|https?:\/\/(?!www\.w3\.org)/);
  const mark = await (
    await request.get('/icons/dream-stream-list-icon-purple-v2.svg')
  ).text();
  // Fingerprint of the user-approved original, not a recreated approximation.
  expect(createHash('sha256').update(mark).digest('hex')).toBe(
    '7741e21d0d01f4ba2076f7adaf0fa653c8008da745e844b9bbb6a80db7ed3be3',
  );
  const sameMark = await page.evaluate(
    ({ svg, mark }) => {
      const parser = new DOMParser();
      const original = parser.parseFromString(mark, 'image/svg+xml');
      const full = parser.parseFromString(svg, 'image/svg+xml');
      return [...original.querySelectorAll('rect, path')].every((node, index) =>
        node.isEqualNode(full.querySelector('g')!.children[index]!),
      );
    },
    { svg, mark },
  );
  expect(sameMark).toBe(true);
  for (const size of [192, 512]) {
    const pixels = await page.evaluate(async (size) => {
      const image = new Image();
      image.src = `/icons/icon-${size}-maskable-purple-v2.png`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, size, size).data;
      let transparent = 0,
        outsideSafeCircle = 0,
        foreground = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const offset = (y * size + x) * 4;
          if (data[offset + 3] !== 255) transparent++;
          const isForeground =
            Math.abs(data[offset]! - 110) +
              Math.abs(data[offset + 1]! - 79) +
              Math.abs(data[offset + 2]! - 193) >
            24;
          if (isForeground) {
            foreground++;
            if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) > size * 0.4)
              outsideSafeCircle++;
          }
        }
      }
      return { transparent, outsideSafeCircle, foreground };
    }, size);
    expect(pixels.transparent).toBe(0);
    expect(pixels.outsideSafeCircle).toBe(0);
    expect(pixels.foreground).toBeGreaterThan(size * size * 0.05);
  }
});
