import { expect, test, type Page } from '@playwright/test';

test('explicit keyboard save returns focus to the edited row', async ({
  page,
}) => {
  await setup(page);
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as { operationId: string };
    await new Promise((resolve) => setTimeout(resolve, 200));
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: 'p2',
        undo: null,
      },
    });
  });
  await page.goto('/');
  const row = page.locator('li[data-entry-id="one"]');
  await row.getByRole('button', { name: 'Menü für Original' }).click();
  await row.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByLabel('Text bearbeiten').fill('Explizit gespeichert');
  const save = page.getByRole('button', { name: 'Speichern', exact: true });
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('write-status')).toHaveText(
    'Gespeichert – vom Server bestätigt.',
  );
  await expect(row.locator('[data-edit]')).toBeFocused();
});

async function setup(page: Page) {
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
        order: ['one'],
        entries: [
          {
            entryId: 'one',
            streamId: 's',
            type: 'item',
            createdAt: '2026-01-01',
            content: { text: 'Original', checked: true },
          },
        ],
      },
    }),
  );
}

test('outside pointer saves an inline edit once and preserves its content', async ({
  page,
}) => {
  await setup(page);
  const commands: unknown[] = [];
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as {
      operationId: string;
      command: unknown;
    };
    commands.push(body.command);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: 'p2',
        undo: null,
      },
    });
  });
  await page.goto('/');
  const row = page.locator('li[data-entry-id="one"]');
  await row.getByRole('button', { name: 'Menü für Original' }).click();
  await row.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByLabel('Text bearbeiten').fill('Änderung');
  await page.getByRole('heading', { name: 'Dream Stream List' }).click();
  await expect.poll(() => commands.length).toBe(1);
  expect(commands[0]).toMatchObject({
    kind: 'edit',
    entryId: 'one',
    content: { text: 'Änderung', checked: true },
  });
  await expect(page.getByTestId('write-status')).toHaveText(
    'Gespeichert – vom Server bestätigt.',
  );
  expect(commands).toHaveLength(1);
});

for (const status of ['rejected', 'uncertain'] as const) {
  test(`outside save ${status} retains draft and blocks repeat writes`, async ({
    page,
  }) => {
    await setup(page);
    let writes = 0;
    await page.route('**/v1/streams/s/mutations', async (route) => {
      writes++;
      if (status === 'rejected')
        await route.fulfill({ status: 409, json: { error: 'stale' } });
      else await route.abort('failed');
    });
    await page.goto('/');
    const row = page.locator('li[data-entry-id="one"]');
    await row.getByRole('button', { name: 'Menü für Original' }).click();
    await row.getByRole('button', { name: 'Bearbeiten' }).click();
    const editor = page.getByLabel('Text bearbeiten');
    await editor.fill('Unbestätigter Entwurf');
    await page.getByRole('heading', { name: 'Dream Stream List' }).click();
    await expect.poll(() => writes).toBe(1);
    await expect(page.getByTestId('write-status')).toContainText(
      status === 'rejected' ? 'Änderung abgelehnt' : 'Ausgang unklar',
    );
    await expect(editor).toHaveValue('Unbestätigter Entwurf');
    await page.getByRole('heading', { name: 'Dream Stream List' }).click();
    await page.getByRole('heading', { name: 'Dream Stream List' }).click();
    expect(writes).toBe(1);
  });
}

test('tab within edit form does not save; focus leaving it does', async ({
  page,
}) => {
  await setup(page);
  let writes = 0;
  await page.route('**/v1/streams/s/mutations', async (route) => {
    writes++;
    const body = route.request().postDataJSON() as { operationId: string };
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: 'p2',
        undo: null,
      },
    });
  });
  await page.goto('/');
  const row = page.locator('li[data-entry-id="one"]');
  await row.getByRole('button', { name: 'Menü für Original' }).click();
  await row.getByRole('button', { name: 'Bearbeiten' }).click();
  const editor = page.getByLabel('Text bearbeiten');
  await editor.fill('Tab-Änderung');
  await editor.press('Tab');
  await expect(
    page.locator('.inline-edit').getByRole('checkbox', { name: 'Erledigt' }),
  ).toBeFocused();
  expect(writes).toBe(0);
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.textContent = 'Focus destination';
    document.querySelector('.inline-edit')!.after(button);
  });
  // Save is the last control in the form (right-aligned since 11.11.).
  await page.getByRole('button', { name: 'Speichern', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect.poll(() => writes).toBe(1);
  await expect(page.getByTestId('write-status')).toHaveText(
    'Gespeichert – vom Server bestätigt.',
  );
  await expect(
    page.getByRole('button', { name: 'Focus destination' }),
  ).toBeFocused();
});
