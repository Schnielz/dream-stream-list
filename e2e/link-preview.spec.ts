import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

const article = 'https://www.chefkoch.de/rezepte/123/Apfelkuchen.html';
const second = 'https://www.ikea.com/de/de/p/billy-00263850/';
// 1×1 transparent PNG.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

async function mock(page: Page, previews: string[]) {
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
        order: ['link'],
        entries: [
          {
            entryId: 'link',
            streamId: 's',
            type: 'item',
            createdAt: '2026-01-01',
            content: {
              text: `Kuchen backen ${article} und ${second}`,
              checked: false,
            },
          },
        ],
      },
    }),
  );
  await page.route('**/v1/link-preview', async (route) => {
    const { url } = route.request().postDataJSON() as { url: string };
    previews.push(url);
    await route.fulfill({
      json: {
        url,
        title: url.includes('chefkoch')
          ? 'Apfelkuchen vom Blech'
          : 'Billy Bücherregal',
        description: 'Saftig und schnell gemacht.',
        siteName: url.includes('chefkoch') ? 'Chefkoch' : 'IKEA',
        image: {
          id: 'a'.repeat(32),
          kind: 'photo',
          width: 960,
          height: 540,
        },
      },
    });
  });
  await page.route('**/v1/link-preview/images/*', (route) =>
    route.fulfill({ contentType: 'image/png', body: png }),
  );
}

for (const width of [390, 1200]) {
  test(`an entry shows a preview card for its first link at ${width}px (ADR-25)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const previews: string[] = [];
    await mock(page, previews);
    await page.goto('/');
    await openOnlyStream(page);
    const row = page.locator('li[data-entry-id="link"]');
    const card = row.getByRole('link', {
      name: `Link öffnen: Apfelkuchen vom Blech (${article})`,
    });
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('href', article);
    await expect(card).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(card).toContainText('Saftig und schnell gemacht.');
    await expect(card).toContainText('Chefkoch');
    await expect(card.locator('img')).toHaveAttribute(
      'src',
      `/v1/link-preview/images/${'a'.repeat(32)}`,
    );
    // Further links stay chips; only the first link is previewed.
    await expect(
      row.getByRole('link', { name: `Link öffnen: ${second}` }),
    ).toHaveText('ikea.com↗');
    expect(previews).toEqual([article]);
  });
}

test('the composer previews a pasted link at once and a typed one after 2 s', async ({
  page,
}) => {
  const previews: string[] = [];
  await mock(page, previews);
  await page.goto('/');
  await openOnlyStream(page);
  const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
  const zone = page.locator('.composer-zone');

  // Typed: nothing during typing pauses shorter than 2 s.
  await composer.pressSequentially('Regal https://www.ikea.com/de/x', {
    delay: 20,
  });
  await page.waitForTimeout(1_000);
  await expect(zone.locator('.preview-card')).toHaveCount(0);
  await expect(zone.locator('.preview-card')).toBeVisible({ timeout: 3_000 });
  await expect(zone.locator('.preview-card')).toContainText(
    'Billy Bücherregal',
  );

  // Pasted: at once.
  await composer.fill('');
  await composer.focus();
  await page.evaluate((url) => {
    const field = document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Neuer Eintrag"]',
    )!;
    field.value = `Kuchen ${url}`;
    field.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste' }),
    );
  }, article);
  await expect(zone.locator('.preview-card')).toContainText(
    'Apfelkuchen vom Blech',
    { timeout: 1_000 },
  );
});

test('without a connection only the link chip is shown and nothing is asked', async ({
  page,
  context,
}) => {
  const previews: string[] = [];
  await mock(page, previews);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(
    page.locator('li[data-entry-id="link"] .preview-card'),
  ).toBeVisible();
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  const row = page.locator('li[data-entry-id="link"]');
  await expect(row.locator('.preview-card')).toHaveCount(0);
  await expect(
    row.getByRole('link', { name: `Link öffnen: ${article}` }),
  ).toHaveText('chefkoch.de↗');
  await context.setOffline(false);
});
