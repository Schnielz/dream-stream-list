import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #271: editing happens in a modal dialog. A tap beside it (backdrop), Back
 * and Escape save like the former outside tap (D1); unchanged they just
 * close. Focus stays trapped in the dialog and returns to the row.
 */
const backdropTap = (page: Page) => page.mouse.click(8, 8);
const editDialog = (page: Page) => page.locator('dialog.edit-dialog');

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
  await openOnlyStream(page);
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

test('a tap beside the dialog saves the edit once and preserves its content', async ({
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
  await openOnlyStream(page);
  const row = page.locator('li[data-entry-id="one"]');
  await row.getByRole('button', { name: 'Menü für Original' }).click();
  await row.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByLabel('Text bearbeiten').fill('Änderung');
  await backdropTap(page);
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
  await expect(editDialog(page)).not.toBeVisible();
  await expect(row.locator('.text-action, [data-edit]').first()).toBeVisible();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(false);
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
    await openOnlyStream(page);
    const row = page.locator('li[data-entry-id="one"]');
    await row.getByRole('button', { name: 'Menü für Original' }).click();
    await row.getByRole('button', { name: 'Bearbeiten' }).click();
    const editor = page.getByLabel('Text bearbeiten');
    await editor.fill('Unbestätigter Entwurf');
    await backdropTap(page);
    await expect.poll(() => writes).toBe(1);
    await expect(page.getByTestId('write-status')).toContainText(
      status === 'rejected' ? 'Änderung abgelehnt' : 'Ausgang unklar',
    );
    // The dialog stays open with the draft and the notice inside it.
    await expect(editDialog(page)).toBeVisible();
    await expect(editor).toHaveValue('Unbestätigter Entwurf');
    const alert = editDialog(page).getByTestId('edit-write-alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(
      status === 'rejected' ? 'Änderung abgelehnt' : 'Ausgang unklar',
    );
    await expect(
      editDialog(page).getByRole('button', {
        name:
          status === 'uncertain'
            ? 'Ergebnis aufklären'
            : 'Aktuellen Stand geprüft – Entwurf erneut bearbeiten',
      }),
    ).toBeVisible();
    await backdropTap(page);
    await page.keyboard.press('Escape');
    await backdropTap(page);
    expect(writes).toBe(1);
    await expect(editDialog(page)).toBeVisible();
  });
}

test('Tab stays inside the dialog and never saves; Escape saves a change (D1)', async ({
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
  await openOnlyStream(page);
  const row = page.locator('li[data-entry-id="one"]');
  await row.getByRole('button', { name: 'Menü für Original' }).click();
  await row.getByRole('button', { name: 'Bearbeiten' }).click();
  const editor = page.getByLabel('Text bearbeiten');
  await editor.fill('Tab-Änderung');
  await editor.press('Tab');
  await expect(
    editDialog(page).getByRole('checkbox', { name: 'Erledigt' }),
  ).toBeFocused();
  // The last control, then onwards: focus never leaves the modal dialog –
  // not even to the body or the browser (#271 review: Tab wraps).
  const inDialog = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      return (
        !!active &&
        active !== document.body &&
        document.hasFocus() &&
        !!active.closest('dialog.edit-dialog')
      );
    });
  const save = page.getByRole('button', { name: 'Speichern', exact: true });
  await save.focus();
  await page.keyboard.press('Tab');
  expect(await inDialog()).toBe(true);
  await expect(page.getByLabel('Text bearbeiten')).toBeFocused();
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('Tab');
    expect(await inDialog()).toBe(true);
  }
  // Backwards from the first control lands on the last one.
  await page.getByLabel('Text bearbeiten').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(save).toBeFocused();
  expect(writes).toBe(0);
  await page.keyboard.press('Escape');
  await expect.poll(() => writes).toBe(1);
  await expect(page.getByTestId('write-status')).toHaveText(
    'Gespeichert – vom Server bestätigt.',
  );
  await expect(editDialog(page)).not.toBeVisible();
  await expect(row.locator('[data-edit]')).toBeFocused();

  // Unchanged: Escape only closes, nothing is written.
  await row.getByRole('button', { name: 'Menü für Original' }).click();
  await row.getByRole('button', { name: 'Bearbeiten' }).click();
  await expect(editDialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editDialog(page)).not.toBeVisible();
  expect(writes).toBe(1);
});
