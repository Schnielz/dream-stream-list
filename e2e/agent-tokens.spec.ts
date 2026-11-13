import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

// #180 / ADR-28 Phase 1: settings „Agenten-Tokens“ – create, copy the
// one-time plaintext, revoke. Mock API; the real endpoints have API tests.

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
    await expect(page.locator('.stream-title')).toHaveText('Einkauf');

    await page.getByRole('button', { name: 'Konto öffnen' }).click();
    await page.getByRole('button', { name: 'Agenten-Tokens' }).click();
    const dialog = page.getByRole('dialog', { name: 'Agenten-Tokens' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Noch keine Tokens.')).toBeVisible();

    await dialog.getByRole('button', { name: 'Neuer Token' }).click();
    // Phase 1: only „Lesen“ can be chosen; delete is off.
    await expect(
      dialog.getByRole('checkbox', { name: 'Lesen und suchen' }),
    ).toBeChecked();
    await expect(
      dialog.getByRole('checkbox', { name: /Löschen/ }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole('checkbox', { name: /Löschen/ }),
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
