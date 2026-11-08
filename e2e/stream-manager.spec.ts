import { expect, test } from '@playwright/test';

interface MockStream {
  streamId: string;
  name: string;
  createdAt: string;
  role: 'owner';
  revision: string;
  orderRevision: string;
}
const make = (streamId: string, name: string): MockStream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
});

test('streams can be created, renamed and deleted after confirmation', async ({
  page,
}) => {
  const streams = [make('home', 'Standardstream')];
  const deletes: unknown[] = [];
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: 'home',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  await page.route('**/v1/streams', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { name: string };
      const created = make('fresh', body.name);
      streams.push(created);
      return route.fulfill({ status: 201, json: { stream: created } });
    }
    return route.fulfill({ json: { streams } });
  });
  await page.route('**/v1/streams/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const index = streams.findIndex((s) => s.streamId === id);
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { name: string };
      streams[index] = { ...streams[index]!, name: body.name };
      return route.fulfill({ json: { stream: streams[index] } });
    }
    deletes.push(route.request().postDataJSON());
    streams.splice(index, 1);
    return route.fulfill({ json: { deleted: true, streamId: id } });
  });
  await page.route('**/v1/streams/*/entries', (route) => {
    const id = new URL(route.request().url()).pathname.split('/')[3]!;
    return route.fulfill({
      json: {
        precondition: `p-${id}`,
        revision: '0',
        orderRevision: '0',
        order: [],
        entries: [],
      },
    });
  });

  await page.goto('/');
  const picker = page.getByRole('combobox', { name: 'Streams' });
  await expect(picker).toHaveValue('home');
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Streams verwalten' }).click();
  const dialog = page.getByRole('dialog', { name: 'Streams verwalten' });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText('Der Standardstream kann nicht gelöscht werden.'),
  ).toBeVisible();

  await dialog.getByRole('textbox', { name: 'Neuer Stream' }).fill('Filme');
  await dialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(picker).toHaveValue('fresh');
  await expect(picker.locator('option')).toHaveText([
    'Standardstream',
    'Filme',
  ]);

  await dialog
    .getByRole('textbox', { name: 'Name des aktiven Streams' })
    .fill('Serien');
  await dialog.getByRole('button', { name: 'Umbenennen' }).click();
  await expect(picker.locator('option')).toHaveText([
    'Standardstream',
    'Serien',
  ]);

  await dialog
    .getByRole('button', { name: 'Aktiven Stream löschen …' })
    .click();
  await expect(
    dialog.getByText('wirklich löschen?', { exact: false }),
  ).toBeVisible();
  expect(deletes).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
  await expect(picker).toHaveValue('home');
  await expect(picker.locator('option')).toHaveText(['Standardstream']);
  expect(deletes).toEqual([{ precondition: 'p-fresh' }]);
});
