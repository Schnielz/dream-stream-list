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
  const first = page.getByRole('button', { name: 'Stream 1', exact: true });
  const second = page.getByRole('button', { name: 'Stream 2', exact: true });
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main')).not.toContainText('private-id-one');
  await expect(page.getByRole('main')).not.toContainText('private-id-two');
  await expect(page.getByTestId('scroll-spike-viewport')).toHaveCount(0);
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  expect(requested).toContain('/v1/streams/private-id-two/entries');
});
