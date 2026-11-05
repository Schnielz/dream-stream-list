import type {
  StreamsListResponse,
  StreamEntriesResponse,
  OnlineMutationRequest,
} from '@dream-stream/contracts';
import { expect, test, type Page, type Locator } from '@playwright/test';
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
  const composer = page.getByRole('region', { name: 'Composer' });
  if (heading) {
    await composer
      .getByRole('button', { name: 'Überschrift hinzufügen' })
      .click();
  }
  const input = composer.locator('textarea');
  await input.fill(text);
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}
async function beginEdit(rowLocator: Locator) {
  await rowLocator.getByRole('button', { name: /^Menü für/ }).click();
  await rowLocator
    .page()
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
}
async function deleteRow(rowLocator: Locator) {
  await rowLocator.getByRole('button', { name: /^Menü für/ }).click();
  await rowLocator
    .page()
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Löschen', exact: true })
    .click();
}
test('lost commit ACK stays unconfirmed until identity resolution, including undo', async ({
  page,
}) => {
  await enter(page, 'B2LostAck');
  await page.route('**/mutations', async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  const composer = page.getByRole('region', { name: 'Composer' });
  const input = composer.locator('textarea');
  await input.fill('ACK example');
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Ausgang unklar',
  );
  await expect(input).toHaveValue('ACK example');
  await expect(composer.locator('.composer-add')).toBeDisabled();
  await page.unroute('**/mutations');
  await page.getByRole('button', { name: 'Ergebnis aufklären' }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  const row = page.getByRole('listitem').filter({ hasText: 'ACK example' });
  await expect(row).toHaveCount(1);
  await page.route('**/mutations', async (route) => {
    await route.fetch();
    await route.abort('failed');
  });
  await row.locator('input[type="checkbox"][aria-label]').click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Ausgang unklar',
  );
  await expect(
    row.locator('input[type="checkbox"][aria-label]'),
  ).not.toBeChecked();
  await expect(
    page.locator('.inline-edit').getByRole('checkbox', { name: 'Erledigt' }),
  ).toBeChecked();
  await page.unroute('**/mutations');
  await page.getByRole('button', { name: 'Ergebnis aufklären' }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(row.locator('input[type="checkbox"][aria-label]')).toBeChecked();
  await deleteRow(row);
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
  const composer = page.getByRole('region', { name: 'Composer' });
  const input = composer.locator('textarea');
  await input.fill('Preserved draft');
  await context.setOffline(true);
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Offline');
  await context.setOffline(false);
  await expect(input).toHaveValue('Preserved draft');
  await page.route('**/mutations', (route) => route.abort('failed'));
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText(
    'Ausgang unklar',
  );
  await page.unroute('**/mutations');
  await page.getByRole('button', { name: 'Ergebnis aufklären' }).click();
  await expect(page.getByTestId('write-status')).toContainText(
    'nicht ausgeführt',
  );
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await expect(input).toHaveValue('Preserved draft');
  await page
    .getByRole('button', { name: 'Aktuellen Stand geprüft', exact: false })
    .click();
  await composer.locator('.composer-add').click();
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
    await beginEdit(page.getByRole('listitem').filter({ hasText: 'Original' }));
    await page.getByLabel('Text bearbeiten').fill('My stale draft');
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
      page.getByRole('listitem').locator('input[type="checkbox"][aria-label]'),
    ).toBeChecked();
    await expect(
      page.locator('.inline-edit').getByRole('checkbox', { name: 'Erledigt' }),
    ).not.toBeChecked();
    await expect(page.getByLabel('Text bearbeiten')).toHaveValue(
      'My stale draft',
    );
    // Form submission also must not bypass the SessionState review gate.
    await page.getByLabel('Text bearbeiten').evaluate((element) => {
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
      page.getByRole('listitem').locator('input[type="checkbox"][aria-label]'),
    ).not.toBeChecked();
  });
}
for (const recovery of ['manual reload', 'stale rejection'] as const) {
  test(`${recovery} recovers an orphaned inline draft without resurrecting the deleted entry`, async ({
    page,
  }) => {
    await enter(
      page,
      recovery === 'manual reload' ? 'B3DeletedReload' : 'B3DeletedStale',
    );
    await create(page, 'Externally deleted target');
    await beginEdit(
      page
        .getByRole('listitem')
        .filter({ hasText: 'Externally deleted target' }),
    );
    const text = 'Preserved <draft>\nSecond line';
    await page.getByLabel('Text bearbeiten').fill(text);
    await page
      .locator('.inline-edit')
      .getByRole('checkbox', { name: 'Erledigt' })
      .check();
    const deleted = await page.evaluate(async () => {
      const streams = (await (
        await fetch('/v1/streams')
      ).json()) as StreamsListResponse;
      const streamId = streams.streams[0]!.streamId;
      const current = (await (
        await fetch(`/v1/streams/${streamId}/entries`)
      ).json()) as StreamEntriesResponse;
      const entryId = current.entries[0]!.entryId;
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith('dream_stream_csrf='))!
        .split('=')[1]!;
      const response = await fetch(`/v1/streams/${streamId}/mutations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-dream-stream-csrf': decodeURIComponent(csrf),
        },
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          precondition: current.precondition,
          command: { kind: 'delete', entryId },
        }),
      });
      return { status: response.status, entryId, streamId };
    });
    expect(deleted.status).toBe(200);
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/mutations'))
        writes.push(request.postData()!);
    });
    const readEntries = () =>
      page.evaluate(async (streamId) => {
        const response = await fetch(`/v1/streams/${streamId}/entries`);
        if (!response.ok) throw new Error('Entry read failed');
        return (await response.json()) as StreamEntriesResponse;
      }, deleted.streamId);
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
    await expect(page.getByRole('listitem')).toHaveCount(0);
    const panel = page.getByRole('region', {
      name: 'Entwurf für gelöschten Eintrag',
    });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('wurde gelöscht');
    const preserved = panel.getByLabel('Entwurfstext');
    await expect(preserved).toHaveValue(text);
    await expect(preserved).toBeEnabled();
    await expect(preserved).toHaveAttribute('readonly', '');
    expect(
      await preserved.evaluate((element: HTMLTextAreaElement) => {
        element.focus();
        element.select();
        return element.value.slice(
          element.selectionStart,
          element.selectionEnd,
        );
      }),
    ).toBe(text);
    await expect(panel.getByLabel('Erledigt im Entwurf')).toBeChecked();
    await expect(panel.getByLabel('Erledigt im Entwurf')).toBeDisabled();
    await expect(panel.locator('form')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Speichern', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: 'Composer' }).locator('textarea'),
    ).toHaveCount(0);
    expect((await readEntries()).entries).toEqual([]);
    const expectedWrites = 1;
    expect(writes).toHaveLength(expectedWrites);
    expect((JSON.parse(writes[0]!) as OnlineMutationRequest).command.kind).toBe(
      'edit',
    );
    await page
      .getByRole('button', { name: 'Aktuellen Stand geprüft', exact: false })
      .click();
    await expect(preserved).toHaveValue(text);
    await expect(panel.getByLabel('Erledigt im Entwurf')).toBeChecked();
    await expect(
      page.getByRole('region', { name: 'Composer' }).locator('textarea'),
    ).toHaveCount(0);
    expect((await readEntries()).entries).toEqual([]);
    await panel.getByRole('button', { name: 'Entwurf verwerfen' }).click();
    await expect(panel).toHaveCount(0);
    const composer = page.getByRole('region', { name: 'Composer' });
    const input = composer.locator('textarea');
    await expect(input).toBeEnabled();
    await page
      .getByRole('button', { name: 'Aktuellen Stand laden', exact: true })
      .click();
    await expect(input).toBeEnabled();
    expect((await readEntries()).entries).toEqual([]);
    expect(writes).toHaveLength(expectedWrites);
    await input.fill(text);
    await expect(composer.locator('textarea')).toHaveCount(1);
    expect((await readEntries()).entries).toEqual([]);
    expect(writes).toHaveLength(expectedWrites);
    await composer.locator('.composer-add').click();
    await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
    const recreated = await readEntries();
    expect(recreated.entries).toHaveLength(1);
    expect(recreated.entries[0]!.entryId).not.toBe(deleted.entryId);
    expect(recreated.entries[0]!.content).toEqual({ text, checked: false });
    expect(writes).toHaveLength(expectedWrites + 1);
    expect(
      (JSON.parse(writes.at(-1)!) as OnlineMutationRequest).command.kind,
    ).toBe('create');
    await page.getByRole('listitem').getByRole('checkbox').click();
    await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
    expect((await readEntries()).entries[0]!.content).toEqual({
      text,
      checked: true,
    });
  });
}

test('delete undo expires visibly after five seconds', async ({ page }) => {
  await enter(page, 'B2UndoExpiry');
  await create(page, 'Expires');
  await deleteRow(page.getByRole('listitem'));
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
  await row.locator('input[type="checkbox"][aria-label]').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(row.locator('input[type="checkbox"][aria-label]')).toBeChecked();
  await beginEdit(row);
  await page.getByLabel('Text bearbeiten').fill('Edited item');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await create(page, 'Visual heading', true);
  await expect(
    page.getByRole('heading', { name: 'Visual heading' }),
  ).toBeVisible();
  const edited = page.getByRole('listitem').filter({ hasText: 'Edited item' });
  await deleteRow(edited);
  await expect(page.getByText('Edited item', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Rückgängig/ }).click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(
    edited.locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked();
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
  await expect(
    edited.locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked();
  await expect(
    page.getByRole('heading', { name: 'Visual heading' }),
  ).toBeVisible();
});
