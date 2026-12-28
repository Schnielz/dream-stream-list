import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

// #180 / ADR-28: settings „Agenten-Tokens“ – create, copy the one-time
// plaintext, revoke (Phase 1); write scopes and delete only with the
// confirmed warning, marked in the list (Phase 2). Mock API; the real
// endpoints have API tests.

interface Summary {
  tokenId: string;
  name: string;
  scopes: string[];
  streamIds: string[] | null;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

const stream = {
  streamId: 'home',
  name: 'Einkauf',
  createdAt: '2030-01-01T00:00:00Z',
  role: 'owner',
  revision: '0',
  orderRevision: '0',
};

async function mockApi(page: Page) {
  // Generated per run: never a token literal in the repository (ADR-28 §7).
  const plaintext = `dsl_at_${randomBytes(32).toString('base64url')}`;
  const tokens: Summary[] = [];
  const creates: Record<string, unknown>[] = [];
  const revokes: string[] = [];
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: 'home',
        authenticationGeneration: '1',
        sessionExpiresAt: '2099-01-01T00:00:00Z',
        username: 'nils',
      },
    }),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({ json: { streams: [stream] } }),
  );
  await page.route('**/v1/streams/*/entries', (route) =>
    route.fulfill({
      json: {
        precondition: 'p-home',
        revision: '0',
        orderRevision: '0',
        order: [],
        entries: [],
      },
    }),
  );
  await page.route('**/v1/account/agent-tokens', (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      creates.push(body);
      const agentToken: Summary = {
        tokenId: 'tok_e2e',
        name: body['name'] as string,
        scopes: body['scopes'] as string[],
        streamIds: body['streamIds'] as string[] | null,
        createdAt: new Date().toISOString(),
        expiresAt: body['expiresAt'] as string | null,
        lastUsedAt: null,
      };
      tokens.push(agentToken);
      return route.fulfill({
        status: 201,
        json: { agentToken, token: plaintext },
      });
    }
    return route.fulfill({ json: { agentTokens: tokens } });
  });
  await page.route('**/v1/account/agent-tokens/*', (route) => {
    const tokenId = new URL(route.request().url()).pathname.split('/').pop()!;
    revokes.push(tokenId);
    tokens.splice(
      tokens.findIndex((token) => token.tokenId === tokenId),
      1,
    );
    return route.fulfill({ json: { revoked: true, tokenId } });
  });
  return { plaintext, creates, revokes };
}

for (const width of [320, 390, 1200]) {
  test(`creates a token, shows and copies it once, then revokes it at ${width} px`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width, height: 800 });
    const api = await mockApi(page);
    await page.goto('/');
    await openOnlyStream(page);
    await expect(page.locator('.stream-title')).toHaveText('Einkauf');

    await page.getByRole('button', { name: 'Konto öffnen' }).click();
    await page.getByRole('button', { name: 'Agenten-Tokens' }).click();
    const dialog = page.getByRole('dialog', { name: 'Agenten-Tokens' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Noch keine Tokens.')).toBeVisible();

    await dialog.getByRole('button', { name: 'Neuer Token' }).click();
    // Only „Lesen“ is preselected; delete is available but off (ADR-28 §5).
    await expect(
      dialog.getByRole('checkbox', { name: 'Lesen und suchen' }),
    ).toBeChecked();
    await expect(
      dialog.getByRole('checkbox', { name: 'Löschen', exact: true }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole('checkbox', { name: 'Löschen', exact: true }),
    ).not.toBeChecked();
    await expect(
      dialog.getByRole('combobox', { name: 'Gültig für' }),
    ).toHaveValue('180');
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Hermann');
    await dialog
      .getByLabel('Passwort zur Bestätigung')
      .fill('fixture password');
    await dialog.getByRole('button', { name: 'Token anlegen' }).click();

    const field = dialog.getByRole('textbox', { name: 'Neuer Token' });
    await expect(field).toHaveValue(api.plaintext);
    // The submit button is gone; focus lands on the one-time token section.
    await expect(
      dialog.getByRole('heading', { name: 'Token für „Hermann“' }),
    ).toBeFocused();
    await expect(field).toHaveAttribute('readonly', '');
    await expect(
      dialog.getByText('wird nur jetzt angezeigt', { exact: false }),
    ).toBeVisible();
    expect(api.creates).toHaveLength(1);
    expect(api.creates[0]).toMatchObject({
      name: 'Hermann',
      scopes: ['read'],
      streamIds: null,
      password: 'fixture password',
    });
    expect(api.creates[0]).not.toHaveProperty('deleteAcknowledged');

    await dialog.getByRole('button', { name: 'Kopieren' }).click();
    await expect(dialog.getByText('Kopiert.')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      api.plaintext,
    );

    // Layout: nothing overflows horizontally, the dialog fits the viewport.
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - window.innerWidth,
      dialog: (() => {
        const element = document.querySelector(
          'app-agent-token-manager dialog',
        );
        return element ? element.scrollWidth - element.clientWidth : 0;
      })(),
    }));
    expect(overflow.page).toBeLessThanOrEqual(0);
    expect(overflow.dialog).toBeLessThanOrEqual(0);
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);

    await dialog.getByRole('button', { name: 'Fertig' }).click();
    await expect(field).toHaveCount(0);
    const list = dialog.getByRole('list', { name: 'Aktive Tokens' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('Hermann');
    await expect(list).toContainText('Alle Streams (auch künftige)');
    await expect(list).toContainText('Noch nie benutzt');

    // Reopening shows the list, never the plaintext again.
    await dialog.getByRole('button', { name: 'Schließen' }).click();
    await page.getByRole('button', { name: 'Konto öffnen' }).click();
    await page.getByRole('button', { name: 'Agenten-Tokens' }).click();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(
      dialog.getByRole('textbox', { name: 'Neuer Token' }),
    ).toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toContain(api.plaintext);

    const trigger = list.getByRole('button', { name: '„Hermann“ widerrufen' });
    await trigger.click();
    expect(api.revokes).toEqual([]);
    const confirm = dialog.getByRole('group', { name: /widerrufen\?/ });
    await expect(confirm).toContainText('verliert sofort den Zugriff');
    const confirmButton = confirm.getByRole('button', {
      name: 'Widerrufen',
      exact: true,
    });
    await expect(confirmButton).toBeFocused();
    await confirm.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(trigger).toBeFocused();
    expect(api.revokes).toEqual([]);
    await trigger.click();
    await expect(confirmButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(list.getByRole('listitem')).toHaveCount(0);
    await expect(
      dialog.getByRole('heading', { name: 'Aktive Tokens' }),
    ).toBeFocused();
    await expect(dialog.getByText('Noch keine Tokens.')).toBeVisible();
    expect(api.revokes).toEqual(['tok_e2e']);
  });
}

for (const width of [390, 1200]) {
  test(`creates a token with delete only after the confirmed warning and marks it at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const api = await mockApi(page);
    await page.goto('/');
    await openOnlyStream(page);
    await expect(page.locator('.stream-title')).toHaveText('Einkauf');
    await page.getByRole('button', { name: 'Konto öffnen' }).click();
    await page.getByRole('button', { name: 'Agenten-Tokens' }).click();
    const dialog = page.getByRole('dialog', { name: 'Agenten-Tokens' });
    await dialog.getByRole('button', { name: 'Neuer Token' }).click();

    await dialog.getByRole('textbox', { name: 'Name' }).fill('Hermann');
    await dialog.getByRole('checkbox', { name: 'Einträge anlegen' }).check();
    await dialog
      .getByLabel('Passwort zur Bestätigung')
      .fill('fixture password');
    const submit = dialog.getByRole('button', { name: 'Token anlegen' });
    await expect(submit).toBeEnabled();

    // Choosing delete shows the warning and blocks until it is confirmed.
    const remove = dialog.getByRole('checkbox', {
      name: 'Löschen',
      exact: true,
    });
    await remove.check();
    const warning = dialog.getByRole('alert');
    await expect(warning).toContainText(
      'Was dieser Agent löscht, kannst du 7 Tage lang unter „Stream bearbeiten → Gelöschte Einträge“ wiederherstellen.',
    );
    await expect(warning).not.toContainText('Backup');
    const confirm = warning.getByRole('checkbox', {
      name: 'Verstanden, der Agent darf löschen',
    });
    // Submitting unconfirmed explains why and sends nothing.
    await submit.click();
    await expect(warning.locator('#token-delete-error')).toHaveText(
      'Bitte bestätige den Hinweis zum Löschen.',
    );
    await expect(confirm).toBeFocused();
    expect(api.creates).toHaveLength(0);
    await confirm.check();
    await expect(warning.locator('#token-delete-error')).toHaveCount(0);
    // Unticking delete drops the confirmation; ticking again asks anew.
    await remove.uncheck();
    await expect(warning).toHaveCount(0);
    await remove.check();
    await expect(confirm).not.toBeChecked();

    // Layout of the open warning: nothing overflows horizontally.
    const overflow = await page.evaluate(() => {
      const element = document.querySelector('app-agent-token-manager dialog');
      return {
        page: document.documentElement.scrollWidth - window.innerWidth,
        dialog: element ? element.scrollWidth - element.clientWidth : 0,
      };
    });
    expect(overflow.page).toBeLessThanOrEqual(0);
    expect(overflow.dialog).toBeLessThanOrEqual(0);

    await confirm.check();
    await submit.click();
    await expect(
      dialog.getByRole('heading', { name: 'Token für „Hermann“' }),
    ).toBeFocused();
    expect(api.creates).toHaveLength(1);
    expect(api.creates[0]).toMatchObject({
      scopes: ['read', 'create', 'delete'],
      deleteAcknowledged: true,
    });
    await dialog.getByRole('button', { name: 'Fertig' }).click();

    const item = dialog
      .getByRole('list', { name: 'Aktive Tokens' })
      .getByRole('listitem');
    await expect(item).toHaveCount(1);
    await expect(item).toHaveClass(/can-delete/);
    const badge = item.locator('.danger-badge');
    await expect(badge).toHaveText(/Darf löschen/);
    await expect(badge).toBeVisible();
    await expect(item).toContainText('Lesen, Anlegen, Löschen');
    const box = await item.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  });
}

test('reports an empty name inline and sends nothing at 390 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const api = await mockApi(page);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.locator('.stream-title')).toHaveText('Einkauf');
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Agenten-Tokens' }).click();
  const dialog = page.getByRole('dialog', { name: 'Agenten-Tokens' });
  await dialog.getByRole('button', { name: 'Neuer Token' }).click();

  const name = dialog.getByRole('textbox', { name: 'Name' });
  await dialog.getByLabel('Passwort zur Bestätigung').fill('fixture password');
  const submit = dialog.getByRole('button', { name: 'Token anlegen' });
  // Phone test 13.11.: the button is tappable and explains what is missing.
  await expect(submit).toBeEnabled();
  await submit.click();
  const error = dialog.locator('#token-name-error');
  await expect(error).toHaveText('Bitte gib einen Namen ein.');
  await expect(error).toBeVisible();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription('Bitte gib einen Namen ein.');
  expect(api.creates).toHaveLength(0);

  // Layout with the message: nothing overflows horizontally.
  const overflow = await page.evaluate(() => {
    const element = document.querySelector('app-agent-token-manager dialog');
    return {
      page: document.documentElement.scrollWidth - window.innerWidth,
      dialog: element ? element.scrollWidth - element.clientWidth : 0,
    };
  });
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.dialog).toBeLessThanOrEqual(0);

  // Whitespace only is still empty.
  await name.fill('   ');
  await submit.click();
  await expect(error).toBeVisible();
  expect(api.creates).toHaveLength(0);

  await name.fill('Hermann');
  await expect(error).toHaveCount(0);
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await submit.click();
  await expect(
    dialog.getByRole('heading', { name: 'Token für „Hermann“' }),
  ).toBeFocused();
  expect(api.creates).toHaveLength(1);
  expect(api.creates[0]).toMatchObject({ name: 'Hermann' });
});

test('offers photos only together with read, with the data notice at 390 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const api = await mockApi(page);
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.locator('.stream-title')).toHaveText('Einkauf');
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Agenten-Tokens' }).click();
  const dialog = page.getByRole('dialog', { name: 'Agenten-Tokens' });
  await dialog.getByRole('button', { name: 'Neuer Token' }).click();

  const read = dialog.getByRole('checkbox', { name: 'Lesen und suchen' });
  const images = dialog.getByRole('checkbox', { name: 'Bilder ansehen' });
  const hint = dialog.getByText(
    'Bilder gehen an das KI-Modell des Agenten, auch Fotos anderer Mitglieder geteilter Streams.',
  );
  await expect(images).toBeEnabled();
  await expect(images).not.toBeChecked();
  await expect(hint).toHaveCount(0);
  await images.check();
  await expect(hint).toBeVisible();

  await read.uncheck();
  await expect(images).toBeDisabled();
  await expect(images).not.toBeChecked();
  await expect(hint).toHaveCount(0);
  await read.check();
  await expect(images).not.toBeChecked();
  await images.check();

  const overflow = await page.evaluate(() => {
    const element = document.querySelector('app-agent-token-manager dialog');
    return {
      page: document.documentElement.scrollWidth - window.innerWidth,
      dialog: element ? element.scrollWidth - element.clientWidth : 0,
    };
  });
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.dialog).toBeLessThanOrEqual(0);

  await dialog.getByRole('textbox', { name: 'Name' }).fill('Hermann');
  await dialog.getByLabel('Passwort zur Bestätigung').fill('fixture password');
  await dialog.getByRole('button', { name: 'Token anlegen' }).click();
  await expect(
    dialog.getByRole('heading', { name: 'Token für „Hermann“' }),
  ).toBeFocused();
  expect(api.creates[0]).toMatchObject({ scopes: ['read', 'images'] });
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await expect(
    dialog.getByRole('list', { name: 'Aktive Tokens' }),
  ).toContainText('Lesen, Bilder');
});
