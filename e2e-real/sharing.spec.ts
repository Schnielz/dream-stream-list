import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';

// ADR-30 Phase 1 against the real API with two browser contexts (two
// accounts): link, consent, parallel work, polling, roles, leave, remove.
// No sleeps: every wait is on visible state (the poll runs every 5 s).
const POLL = { timeout: 20_000 };

async function account(browser: Browser, username: string) {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('baseURL missing');
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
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
  return page;
}

async function openManager(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  await page.getByRole('button', { name: 'Streams verwalten' }).click();
  const dialog = page.getByRole('dialog', { name: 'Streams verwalten' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function createEntry(page: Page, text: string) {
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.locator('textarea').fill(text);
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}

const confirmed = (page: Page) =>
  page.getByRole('list', { name: 'Bestätigte Einträge' });
const row = (page: Page, text: string) =>
  confirmed(page).getByRole('listitem').filter({ hasText: text });

async function noHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

async function createLink(page: Page): Promise<string> {
  const dialog = await openManager(page);
  await dialog
    .getByRole('button', { name: 'Einladungslink erstellen' })
    .click();
  await expect(
    dialog.getByText('Wer den Link hat, kann beitreten.'),
  ).toBeVisible();
  const field = dialog.getByRole('textbox', { name: /^Einladungslink/u });
  await expect(field).toHaveValue(/\/einladung#dsl_inv_[A-Za-z0-9_-]{43}$/u);
  const link = await field.inputValue();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  return link;
}

async function acceptLink(page: Page, link: string, owner: string) {
  await page.goto(link);
  const panel = page.getByRole('dialog', { name: 'Einladung' });
  await expect(panel).toContainText(`${owner} lädt dich zu ‚Einkauf‘ ein.`);
  // The token left the address bar at once and is nowhere in the history.
  expect(page.url()).not.toContain('dsl_inv_');
  expect(page.url()).not.toContain('#');
  await expect(panel.locator('.panel')).toBeFocused();
  // Keyboard: Tab to „Annehmen“, Enter.
  await page.keyboard.press('Tab');
  await expect(panel.getByRole('button', { name: 'Annehmen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel).toBeHidden();
  await expect(page.locator('.stream-title')).toHaveText('Einkauf');
}

test('owner shares a stream by link; both work in parallel; member leaves, owner removes', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const anna = await account(browser, 'AnnaShare');
  const ben = await account(browser, 'BenShare');

  // Anna creates „Einkauf“ and a link (owner view: „Teilen“).
  let dialog = await openManager(anna);
  await dialog.getByRole('textbox', { name: 'Neuer Stream' }).fill('Einkauf');
  await dialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(anna.locator('.stream-title')).toHaveText('Einkauf');
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await createEntry(anna, 'Milch');
  const link = await createLink(anna);

  // Ben opens the link: name + inviter, explicit consent, at 320/390/1200 px.
  // The token never appears in any request URL the browser sends.
  const requested: string[] = [];
  ben.on('request', (request) => requested.push(request.url()));
  await ben.goto(link);
  const panel = ben.getByRole('dialog', { name: 'Einladung' });
  await expect(panel).toContainText('AnnaShare lädt dich zu ‚Einkauf‘ ein.');
  expect(ben.url()).not.toContain('dsl_inv_');
  for (const width of [320, 390, 1200]) {
    await ben.setViewportSize({ width, height: 800 });
    await expect(panel.getByRole('button', { name: 'Annehmen' })).toBeVisible();
    await noHorizontalScroll(ben);
  }
  await ben.setViewportSize({ width: 390, height: 844 });
  await expect(panel.locator('.panel')).toBeFocused();
  await ben.keyboard.press('Tab');
  await expect(panel.getByRole('button', { name: 'Annehmen' })).toBeFocused();
  await ben.keyboard.press('Enter');
  await expect(panel).toBeHidden();
  await expect(ben.locator('.stream-title')).toHaveText('Einkauf');
  await expect(ben.locator('.title-block')).toContainText(
    'geteilt von AnnaShare',
  );
  await expect(row(ben, 'Milch')).toBeVisible();
  expect(requested.some((url) => url.includes('/v1/invitations/'))).toBe(true);
  expect(requested.filter((url) => url.includes('dsl_inv_'))).toEqual([]);

  // Changes of the other one appear without reload (polling).
  await createEntry(ben, 'Brot');
  await expect(row(anna, 'Brot')).toBeVisible(POLL);
  await createEntry(anna, 'Käse');
  await expect(row(ben, 'Käse')).toBeVisible(POLL);

  // Parallel work: Ben edits „Brot“ while Anna changes „Milch“. Ben's save
  // gets 409; his target is unchanged, so „Erneut speichern“ is offered.
  await row(ben, 'Brot')
    .getByRole('button', { name: /^Menü für/u })
    .click();
  await ben
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  const editor = ben.getByLabel('Text bearbeiten');
  await expect(editor).toBeFocused();
  await editor.fill('Vollkornbrot');
  await row(anna, 'Milch')
    .locator('input[type="checkbox"][aria-label]')
    .click();
  await expect(anna.getByTestId('write-status')).toContainText('Gespeichert');
  await editor.press('Enter');
  const retry = ben.getByRole('button', { name: 'Erneut speichern' });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(ben.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(row(anna, 'Vollkornbrot')).toBeVisible(POLL);
  await expect(
    row(ben, 'Milch').locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked(POLL);

  // Roles: Ben can neither rename nor delete; Anna sees the member.
  dialog = await openManager(ben);
  await expect(dialog.getByRole('button', { name: 'Umbenennen' })).toHaveCount(
    0,
  );
  await expect(
    dialog.getByRole('button', { name: 'Aktiven Stream löschen …' }),
  ).toHaveCount(0);
  await expect(dialog).toContainText('Eigentümer: AnnaShare');
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  // The sharing overview is read every 60 s and at once on focus (ADR-30 §5).
  await anna.bringToFront();
  await anna.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(anna.locator('.title-block')).toContainText(
    'mit 1 Person geteilt',
    POLL,
  );

  // List and markers at 320/390/1200 px without horizontal scrolling.
  await ben.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  const listed = ben.getByRole('list', { name: 'Streams' });
  await expect(listed).toContainText('geteilt von AnnaShare');
  for (const width of [320, 390, 1200]) {
    await ben.setViewportSize({ width, height: 800 });
    await noHorizontalScroll(ben);
  }
  await ben.setViewportSize({ width: 390, height: 844 });

  // Ben leaves; the stream disappears from his list.
  await listed.getByRole('button', { name: /Einkauf/u }).click();
  dialog = await openManager(ben);
  await dialog.getByRole('button', { name: 'Stream verlassen …' }).click();
  await dialog.getByRole('button', { name: 'Verlassen', exact: true }).click();
  await expect(listed.getByRole('button', { name: /Einkauf/u })).toHaveCount(0);

  // A new link, a new membership; then Anna removes Ben and he loses
  // access at the next poll, without reload.
  await acceptLink(ben, await createLink(anna), 'AnnaShare');
  dialog = await openManager(anna);
  await dialog.getByRole('button', { name: 'BenShare entfernen' }).click();
  await expect(
    dialog.getByRole('checkbox', { name: 'Offene Links zurückziehen' }),
  ).toBeChecked();
  await dialog.getByRole('button', { name: 'Entfernen', exact: true }).click();
  await expect(dialog).toContainText('Noch niemand ist beigetreten.');
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(
    ben.getByRole('heading', { name: 'Kein Zugriff mehr auf ‚Einkauf‘' }),
  ).toBeVisible(POLL);
  await expect(ben.locator('.stream-title')).toHaveText('Standardstream');

  await anna.context().close();
  await ben.context().close();
});
