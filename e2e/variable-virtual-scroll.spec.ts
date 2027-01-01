import { expect, test } from '@playwright/test';

test('measures the local Chromium CDK variable-height spike', async ({
  page,
}) => {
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
    route.fulfill({ json: { streams: [] } }),
  );
  // ADR-30: the signed-in app also reads the sharing overview.
  await page.route('**/v1/sharing', (route) =>
    route.fulfill({ json: { streams: [] } }),
  );
  // ADR-36 (#283 part 2): the signed-in app also reads the folder overview.
  await page.route('**/v1/archived-streams', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
  );
  await page.route('**/v1/stream-previews', (route) =>
    route.fulfill({ json: { previews: [] } }),
  );
  await page.route('**/v1/hidden-open-counts', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
  );
  await page.route('**/v1/pinned-streams', (route) =>
    route.fulfill({ json: { streamIds: [] } }),
  );
  await page.route('**/v1/folders', (route) =>
    route.fulfill({ json: { revision: '0', folders: [], assignments: [] } }),
  );
  await page.route('**/v1/stream-icons', (route) =>
    route.fulfill({ json: { icons: [] } }),
  );
  // #352 (ADR-39 §3): the signed-in app reads the account language once.
  await page.route('**/v1/preferences', (route) =>
    route.fulfill({ json: { language: 'de' } }),
  );
  // #262: the signed-in app reads whether this server sends push.
  await page.route('**/v1/push/config', (route) =>
    route.fulfill({ json: { available: false } }),
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto('/?diagnose=scroll');
  await expect(page.getByLabel('Streams und Einträge')).toHaveCount(0);
  const viewport = page.getByTestId('scroll-spike-viewport');
  await expect(viewport).toHaveAttribute('data-record-count', '10000');
  const initialMeasurement = await viewport.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
  }));
  console.log(
    `[local-chromium-initial-bottom] ${JSON.stringify(initialMeasurement)}`,
  );
  await expect(
    page.locator('[data-stream-record-id="spike-record-9999"]'),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Zu Eintrag 5000 springen' }).click();
  console.log(
    `[local-chromium-target-jump] ${JSON.stringify(
      await viewport.evaluate((element) => ({
        scrollTop: element.scrollTop,
        scrollHeight: element.scrollHeight,
        renderedRows: element.querySelectorAll('[data-stream-record-id]')
          .length,
        firstRenderedId:
          element
            .querySelector('[data-stream-record-id]')
            ?.getAttribute('data-stream-record-id') ?? null,
      })),
    )}`,
  );
  const target = page.locator('[data-stream-record-id="spike-record-5000"]');
  await expect(target).toBeVisible();

  const resizeBefore = await viewport.evaluate((element) => {
    const viewportTop = element.getBoundingClientRect().top;
    const record = element.querySelector(
      '[data-stream-record-id="spike-record-5000"]',
    );
    return {
      relativeTop:
        record === null
          ? null
          : record.getBoundingClientRect().top - viewportTop,
      scrollHeight: element.scrollHeight,
      targetHeight: record?.getBoundingClientRect().height ?? null,
    };
  });
  await page.setViewportSize({ width: 400, height: 800 });
  await expect
    .poll(async () => {
      return viewport.evaluate((element) => element.scrollHeight);
    })
    .toBeGreaterThan(resizeBefore.scrollHeight);
  const resizeAfter = await viewport.evaluate((element) => {
    const viewportTop = element.getBoundingClientRect().top;
    const record = element.querySelector(
      '[data-stream-record-id="spike-record-5000"]',
    );
    return {
      relativeTop:
        record === null
          ? null
          : record.getBoundingClientRect().top - viewportTop,
      scrollHeight: element.scrollHeight,
      targetHeight: record?.getBoundingClientRect().height ?? null,
    };
  });
  expect(resizeBefore.targetHeight).not.toBeNull();
  expect(resizeAfter.targetHeight).not.toBeNull();
  expect(resizeAfter.targetHeight).toBeGreaterThan(
    resizeBefore.targetHeight ?? 0,
  );
  expect(resizeAfter.relativeTop).toBe(resizeBefore.relativeTop);

  const anchorBeforeInsert = await viewport.evaluate((element) => {
    const viewportTop = element.getBoundingClientRect().top;
    const record = element.querySelector(
      '[data-stream-record-id="spike-record-5000"]',
    );
    return {
      recordTop: record?.getBoundingClientRect().top ?? null,
      relativeTop:
        record === null
          ? null
          : record.getBoundingClientRect().top - viewportTop,
      scrollTop: element.scrollTop,
    };
  });
  await page
    .getByRole('button', { name: 'Eintrag oberhalb des Leseankers ergänzen' })
    .click();
  await expect(viewport).toHaveAttribute('data-record-count', '10001');
  await expect(target).toBeVisible();
  const anchorAfterInsert = await viewport.evaluate((element) => {
    const viewportTop = element.getBoundingClientRect().top;
    const record = element.querySelector(
      '[data-stream-record-id="spike-record-5000"]',
    );
    return {
      recordTop: record?.getBoundingClientRect().top ?? null,
      relativeTop:
        record === null
          ? null
          : record.getBoundingClientRect().top - viewportTop,
      scrollTop: element.scrollTop,
    };
  });
  expect(anchorBeforeInsert.recordTop).not.toBeNull();
  expect(anchorAfterInsert.recordTop).not.toBeNull();
  expect(anchorAfterInsert.relativeTop).toBe(anchorBeforeInsert.relativeTop);
  expect(anchorAfterInsert.scrollTop).toBeGreaterThan(
    anchorBeforeInsert.scrollTop,
  );

  const measurement = await viewport.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    scrollTop: element.scrollTop,
    renderedRows: element.querySelectorAll('[data-stream-record-id]').length,
  }));
  const targetMeasurement = await target.evaluate((element) => ({
    height: element.getBoundingClientRect().height,
    textLength: element.textContent?.length ?? 0,
    hasNewline: element.textContent?.includes('\n') ?? false,
  }));

  console.log(
    `[local-chromium-geometry] ${JSON.stringify({
      userAgent: await page.evaluate(() => navigator.userAgent),
      ...measurement,
      anchorBeforeInsert,
      anchorAfterInsert,
      target: targetMeasurement,
    })}\n`,
  );

  expect(targetMeasurement.textLength).toBe(2_000);
  expect(targetMeasurement.hasNewline).toBe(true);
  expect(targetMeasurement.height).toBeGreaterThan(44);
  expect(errors).toEqual([]);
});
