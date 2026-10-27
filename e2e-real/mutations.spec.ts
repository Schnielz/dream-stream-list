import type {
  StreamsListResponse,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import { expect, test, type Page } from '@playwright/test';
async function enter(page: Page, username: string) {
  await page.goto('/');
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
}
async function create(page: Page, text: string, heading = false) {
  await page
    .getByRole('button', {
      name: heading ? 'Neue Überschrift' : 'Neuer Eintrag',
      exact: true,
    })
    .click();
  await page.getByLabel('Entwurfstext').fill(text);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}
test('lost commit ACK stays unconfirmed until identity resolution, including undo', async ({
  page,
}) => {
  await enter(page, 'B2LostAck');
  await page.route('**/mutations', async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  await page
    .getByRole('button', { name: 'Neuer Eintrag', exact: true })
    .click();
  await page.getByLabel('Entwurfstext').fill('ACK example');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Ausgang unklar',
  );
  await expect(page.getByLabel('Entwurfstext')).toHaveValue('ACK example');
  await expect(
    page.getByRole('button', { name: 'Speichern', exact: true }),
  ).toBeDisabled();
  await page.unroute('**/mutations');
  await page.getByRole('button', { name: 'Ergebnis aufklären' }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  const row = page.getByRole('listitem').filter({ hasText: 'ACK example' });
  await expect(row).toHaveCount(1);
  await page.route('**/mutations', async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  await row.getByRole('checkbox').click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Ausgang unklar',
  );
  await expect(row.getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByLabel('Erledigt im Entwurf')).toBeChecked();
  await page.unroute('**/mutations');
  await page.getByRole('button', { name: 'Ergebnis aufklären' }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(row.getByRole('checkbox')).toBeChecked();
  await row.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByRole('button', { name: /^Rückgängig/ })).toBeVisible();
  await page.route('**/mutations', async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Ausgang unklar',
  );
  await page.unroute('**/mutations');
  await page.getByRole('button', { name: 'Ergebnis aufklären' }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(row).toHaveCount(1);
});
test('loss before commit cancels safely, keeps draft, and never replays on reconnection', async ({
  page,
  context,
}) => {
  await enter(page, 'B2BeforeCommit');
  await page
    .getByRole('button', { name: 'Neuer Eintrag', exact: true })
    .click();
  await page.getByLabel('Entwurfstext').fill('Preserved draft');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('write-status')).toContainText('Offline');
  await context.setOffline(false);
  await expect(page.getByLabel('Entwurfstext')).toHaveValue('Preserved draft');
  await page.route('**/mutations', (route) => route.abort('failed'));
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Ausgang unklar',
  );
  await page.unroute('**/mutations');
  await page.getByRole('button', { name: 'Ergebnis aufklären' }).click();
  await expect(page.getByTestId('write-status')).toContainText(
    'nicht ausgeführt',
  );
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await expect(page.getByLabel('Entwurfstext')).toHaveValue('Preserved draft');
  await page
    .getByRole('button', { name: 'Aktuellen Stand geprüft', exact: false })
    .click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(page.getByRole('listitem')).toHaveCount(1);
});

for (const recovery of ['stale rejection', 'manual reload'] as const) {
  test(`${recovery} preserves external text and checkbox until explicit draft review`, async ({
    page,
  }) => {
    await enter(
      page,
      recovery === 'manual reload' ? 'B2ManualReload' : 'B2Stale',
    );
    await create(page, 'Original');
    await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
    await page.getByLabel('Entwurfstext').fill('My stale draft');
    const status = await page.evaluate(async () => {
      const streams = (await (
        await fetch('/v1/streams')
      ).json()) as StreamsListResponse;
      const id = streams.streams[0]!.streamId;
      const current = (await (
        await fetch(`/v1/streams/${id}/entries`)
      ).json()) as StreamEntriesResponse;
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith('dream_stream_csrf='))!
        .split('=')[1]!;
      return (
        await fetch(`/v1/streams/${id}/mutations`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-dream-stream-csrf': decodeURIComponent(csrf),
          },
          body: JSON.stringify({
            operationId: crypto.randomUUID(),
            precondition: current.precondition,
            command: {
              kind: 'edit',
              entryId: current.entries[0]!.entryId,
              type: 'item',
              content: { text: 'Other client', checked: true },
            },
          }),
        })
      ).status;
    });
    expect(status).toBe(200);
    if (recovery === 'manual reload') {
      await page
        .getByRole('button', { name: 'Aktuellen Stand laden', exact: true })
        .click();
    } else {
      await page
        .getByRole('button', { name: 'Speichern', exact: true })
        .click();
      await expect(page.getByTestId('write-status')).toContainText('abgelehnt');
    }
    await expect(
      page.getByRole('listitem').getByText('Other client', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('listitem').getByRole('checkbox'),
    ).toBeChecked();
    await expect(page.getByLabel('Erledigt im Entwurf')).not.toBeChecked();
    await expect(page.getByLabel('Entwurfstext')).toHaveValue('My stale draft');
    // Form submission also must not bypass the SessionState review gate.
    await page.getByLabel('Entwurfstext').evaluate((element) => {
      element.closest('form')!.requestSubmit();
    });
    const current = await page.evaluate(async () => {
      const streams = (await (
        await fetch('/v1/streams')
      ).json()) as StreamsListResponse;
      return (await (
        await fetch(`/v1/streams/${streams.streams[0]!.streamId}/entries`)
      ).json()) as StreamEntriesResponse;
    });
    expect(current.entries[0]?.content).toEqual({
      text: 'Other client',
      checked: true,
    });
    await expect(
      page.getByRole('button', { name: 'Speichern', exact: true }),
    ).toBeDisabled();
    await page
      .getByRole('button', { name: 'Aktuellen Stand geprüft', exact: false })
      .click();
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
    await expect(
      page.getByRole('listitem').getByText('My stale draft', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('listitem').getByRole('checkbox'),
    ).not.toBeChecked();
  });
}
test('delete undo expires visibly after five seconds', async ({ page }) => {
  await enter(page, 'B2UndoExpiry');
  await create(page, 'Expires');
  await page
    .getByRole('listitem')
    .getByRole('button', { name: 'Löschen' })
    .click();
  await expect(page.getByRole('button', { name: /^Rückgängig/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Rückgängig/ })).toHaveCount(
    0,
    { timeout: 7000 },
  );
  await expect(
    page.getByText('Rückgängig-Frist abgelaufen.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(0);
});

test('real API creates, edits, checks, deletes and undoes with reload persistence', async ({
  page,
}) => {
  await enter(page, 'B2Browser');
  await create(page, 'Online item');
  const row = page.getByRole('listitem').filter({ hasText: 'Online item' });
  await row.getByRole('checkbox').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(row.getByRole('checkbox')).toBeChecked();
  await row.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByLabel('Entwurfstext').fill('Edited item');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await create(page, 'Visual heading', true);
  await expect(
    page.getByRole('heading', { name: 'Visual heading' }),
  ).toBeVisible();
  const edited = page.getByRole('listitem').filter({ hasText: 'Edited item' });
  await edited.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByText('Edited item', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(edited.getByRole('checkbox')).toBeChecked();
  await page.reload();
  await page.getByLabel('Benutzername').fill('B2Browser');
  await page.getByLabel('Passwort').fill('test password');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(edited.getByRole('checkbox')).toBeChecked();
  await expect(
    page.getByRole('heading', { name: 'Visual heading' }),
  ).toBeVisible();
});
