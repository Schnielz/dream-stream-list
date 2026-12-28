import { expect, test } from '@playwright/test';
import { openStreamEditor } from './helpers/stream-editor.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

interface MockStream {
  streamId: string;
  name: string;
  createdAt: string;
  lastActivityAt: string;
  role: 'owner';
  revision: string;
  orderRevision: string;
}
const make = (streamId: string, name: string): MockStream => ({
  streamId,
  name,
  createdAt: '2030-01-01T00:00:00Z',
  lastActivityAt: '2030-01-01T00:00:00.000Z',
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
  const list = page.getByRole('list', { name: 'Streams' });
  await openOnlyStream(page);
  await expect(page.locator('.stream-title')).toHaveText('Standardstream');
  const title = page.locator('.stream-title');
  // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
  await openStreamEditor(page);
  const dialog = page.getByRole('dialog', { name: 'Stream bearbeiten' });
  await expect(dialog).toBeVisible();
  // ADR-44: every owned stream can be deleted, also the first one.
  await expect(
    dialog.getByRole('button', { name: 'Stream löschen …' }),
  ).toBeVisible();
  // #293: no creating of another stream in „Stream bearbeiten“.
  await expect(
    dialog.getByRole('textbox', { name: 'Neuer Stream' }),
  ).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Anlegen' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();

  // Creating happens on the list; afterwards the new stream's view shows.
  await page
    .getByRole('button', { name: 'Zurück zur Streamliste', exact: true })
    .click();
  await page.getByRole('button', { name: 'Neuer Stream' }).click();
  const manager = page.getByRole('dialog', { name: 'Neuer Stream' });
  await manager.getByRole('textbox', { name: 'Neuer Stream' }).fill('Filme');
  await manager.getByRole('button', { name: 'Anlegen' }).click();
  await expect(title).toHaveText('Filme');
  await expect(manager).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await openStreamEditor(page);
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole('textbox', { name: 'Name des aktiven Streams' })
    .fill('Serien');
  await dialog.getByRole('button', { name: 'Umbenennen' }).click();
  await expect(title).toHaveText('Serien');

  // #293: „Stream löschen“ instead of „Aktiven Stream löschen“.
  await expect(dialog.getByText(/Aktiven Stream/u)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Stream löschen …' }).click();
  await expect(
    dialog.getByText('Stream „Serien“ mit 0 Einträgen wirklich löschen?', {
      exact: false,
    }),
  ).toBeVisible();
  expect(deletes).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
  await expect(list.locator('button.row')).toHaveText([/Standardstream/]);
  expect(deletes).toEqual([{ precondition: 'p-fresh' }]);
});

// #297: „Neuer Stream“ is gone with the list, so the focus must not end on
// <body>; the composer would open the phone keyboard.
for (const width of [390, 1280])
  test(`#297: focus lands on the new stream's title, Back once leads to the list (${width}px)`, async ({
    page,
  }) => {
    const streams = [make('home', 'Standardstream'), make('b', 'Zweiter')];
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/v1/auth/session', (route) =>
      route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2999-01-01T00:00:00Z',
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
    await page.route('**/v1/streams/*/entries', (route) =>
      route.fulfill({
        json: {
          precondition: 'p',
          revision: '0',
          orderRevision: '0',
          order: [],
          entries: [],
        },
      }),
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Neuer Stream' }).click();
    const manager = page.getByRole('dialog', { name: 'Neuer Stream' });
    await manager.getByRole('textbox', { name: 'Neuer Stream' }).fill('Filme');
    await manager.getByRole('button', { name: 'Anlegen' }).click();
    await expect(page.locator('.stream-title')).toHaveText('Filme');
    await expect(manager).toBeHidden();
    await expect(page.locator('.title-button')).toBeFocused();
    await page.goBack();
    await expect(
      page.getByRole('list', { name: 'Streams' }).locator('button.row'),
    ).toHaveCount(3);
  });
