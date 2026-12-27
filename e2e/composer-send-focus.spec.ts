import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

test('sending keeps the composer focused and shows the new entry (390px)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 640 });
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
  const entries = Array.from({ length: 30 }, (_, index) => ({
    entryId: `e${index}`,
    streamId: 's',
    type: 'item',
    createdAt: '2026-01-01',
    content: { text: `Eintrag ${index}`, checked: false },
  }));
  let revision = 0;
  await page.route('**/v1/streams/s/entries', (route) =>
    route.fulfill({
      json: {
        precondition: `p${revision}`,
        revision: String(revision),
        orderRevision: String(revision),
        order: entries.map((entry) => entry.entryId),
        entries,
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as {
      operationId: string;
      command: { content: { text: string } };
    };
    // Slow enough that the "saving" phase is observable.
    await new Promise((resolve) => setTimeout(resolve, 300));
    revision += 1;
    entries.push({
      entryId: 'new',
      streamId: 's',
      type: 'item',
      createdAt: '2026-01-02',
      content: { text: body.command.content.text, checked: false },
    });
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: `p${revision}`,
        undo: null,
      },
    });
  });
  await page.goto('/');
  await openOnlyStream(page);
  const composer = page.getByRole('region', { name: 'Composer' });
  const input = composer.getByRole('textbox', { name: 'Neuer Eintrag' });
  await expect(page.getByText('Eintrag 29')).toBeVisible();
  await input.click();
  await input.fill('Frisch gesendet');
  // Count focus losses of the composer: each one closes the phone keyboard.
  await input.evaluate((element) => {
    (window as unknown as { blurs: number }).blurs = 0;
    element.addEventListener('blur', () => {
      (window as unknown as { blurs: number }).blurs += 1;
    });
  });
  await input.press('Enter');
  await expect(
    page.getByText('Frisch gesendet', { exact: true }),
  ).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  expect(
    await page.evaluate(() => (window as unknown as { blurs: number }).blurs),
  ).toBe(0);
  const row = page.getByText('Frisch gesendet', { exact: true });
  const viewport = page.getByLabel('Stream-Scrollbereich');
  const rowBox = (await row.boundingBox())!;
  const viewportBox = (await viewport.boundingBox())!;
  expect(rowBox.y).toBeGreaterThanOrEqual(viewportBox.y);
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(
    viewportBox.y + viewportBox.height + 1,
  );
});
