import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { expandEditRow } from './helpers/edit-dialog.js';

/**
 * #262 (ADR-33 §1, §3, §7) against the real API and a real SQLite file,
 * two accounts in one shared stream at 390 px: the shared reminder
 * (`content.remind`) and a personal one are set in the edit dialog and
 * survive a reload; the member sees the shared one but never the owner's
 * personal reminder (neither in the UI nor in any answer); an entry created
 * from the composer with a due in its text gets no reminder. The test server
 * runs without a push relay (`available: false`), so nothing is sent.
 */
const POLL = { timeout: 20_000 };
const PASSWORD = 'test password';

async function account(browser: Browser, username: string): Promise<Page> {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('baseURL missing');
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    serviceWorkers: 'block',
    timezoneId: 'Europe/Berlin',
    locale: 'de-DE',
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill(PASSWORD);
  await page.getByRole('button', { name: 'Registrieren' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  await page.getByLabel('Passwort').fill(PASSWORD);
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
  return page;
}

async function openManager(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Konto öffnen' }).click();
  // #271 D2 / #328: only shown as „Stream bearbeiten“ inside an open
  // stream (the overview has no stream-manager entry in the menu).
  const name = 'Stream bearbeiten';
  await page.locator('#account-panel').getByRole('button', { name }).click();
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** #293: streams are created on the list; the new stream opens directly. */
async function createStream(page: Page, name: string): Promise<void> {
  if (await page.locator('.stream-title').count()) {
    // #252: Back with a focused composer only closes the keyboard.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    });
    await page
      .getByRole('button', { name: 'Zurück zur Streamliste', exact: true })
      .click();
  }
  await page.getByRole('button', { name: 'Neuer Stream' }).click();
  const dialog = page.getByRole('dialog', { name: 'Neuer Stream' });
  await dialog.getByRole('textbox', { name: 'Neuer Stream' }).fill(name);
  await dialog.getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.locator('.stream-title')).toHaveText(name);
  await expect(dialog).toBeHidden();
}

async function createLink(page: Page): Promise<string> {
  const dialog = await openManager(page);
  await dialog
    .getByRole('button', { name: 'Einladungslink erstellen' })
    .click();
  const field = dialog.getByRole('textbox', { name: /^Einladungslink/u });
  await expect(field).toHaveValue(/\/einladung#dsl_inv_[A-Za-z0-9_-]{43}$/u);
  const link = await field.inputValue();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  return link;
}

async function acceptLink(page: Page, link: string) {
  await page.goto(link);
  const panel = page.getByRole('dialog', { name: 'Einladung' });
  await panel.getByRole('button', { name: 'Annehmen' }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator('.stream-title')).toHaveText('Termine');
}

async function createEntry(page: Page, text: string) {
  const composer = page.getByRole('region', { name: 'Composer' });
  const input = composer.locator('textarea');
  // Accepting an invitation selects the stream before its entry read settles.
  await expect(input).not.toHaveAttribute('aria-busy', 'true');
  await input.fill(text);
  await expect(input).toHaveValue(text);
  await composer.locator('.composer-add').click();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}

const row = (page: Page, text: string): Locator =>
  page
    .getByRole('list', { name: 'Bestätigte Einträge' })
    .getByRole('listitem')
    .filter({ hasText: text });

async function openEditor(page: Page, text: string): Promise<Locator> {
  await row(page, text)
    .getByRole('button', { name: /^Menü für/u })
    .click();
  await page
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  const form = page.locator('dialog.edit-dialog');
  await expandEditRow(page, 'Termin');
  await expect(form.getByLabel('Fällig am')).toBeVisible();
  return form;
}

async function save(page: Page, form: Locator) {
  await form.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(form).not.toBeVisible();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}

async function discard(form: Locator) {
  await form.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(form).not.toBeVisible();
}

const unit = (form: Locator, label: string) =>
  form.getByRole('combobox', { name: `${label}: Einheit` });
const amount = (form: Locator, label: string) =>
  form.getByRole('textbox', { name: `${label} Anzahl` });
const bell = (page: Page, text: string) =>
  row(page, text).getByTestId('due-badge').getByTestId('reminder-bell');
const bellText = (page: Page, text: string) =>
  row(page, text).getByTestId('due-badge').locator('.sr-only').last();

async function noHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

test('shared and personal reminders persist; the personal one stays private; the composer never sets one', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const anna = await account(browser, 'AnnaRemind');
  const ben = await account(browser, 'BenRemind');

  // Anna creates „Termine“, shares it with Ben by link.
  await createStream(anna, 'Termine');
  await createEntry(anna, 'Zahnarzt');
  await acceptLink(ben, await createLink(anna));
  await createEntry(ben, 'Brot');
  await expect(row(anna, 'Brot')).toBeVisible(POLL);

  // Composer with a due in the text: the due is detected, no reminder.
  const created: unknown[] = [];
  anna.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /\/(?:scoped-)?mutations$/u.test(request.url())
    )
      created.push(request.postDataJSON());
  });
  await createEntry(anna, 'Friseur morgen 14 Uhr');
  await expect(row(anna, 'Friseur').getByTestId('due-badge')).toBeVisible();
  await expect(bell(anna, 'Friseur')).toHaveCount(0);
  const createContents = created
    .map(
      (body) =>
        (body as { command?: { kind?: string; content?: object } }).command,
    )
    .filter((command) => command?.kind === 'create')
    .map((command) => command?.content);
  expect(createContents).toHaveLength(1);
  expect(createContents[0]).toHaveProperty('due');
  expect(createContents[0]).not.toHaveProperty('remind');
  let form = await openEditor(anna, 'Friseur');
  await expect(unit(form, 'Für alle Mitglieder')).toHaveValue('none');
  await expect(unit(form, 'Nur für mich')).toHaveValue('none');
  await discard(form);

  // Anna sets a due, a shared reminder (1 day) and her own (30 minutes).
  form = await openEditor(anna, 'Zahnarzt');
  await expect(form.getByTestId('remind-needs-due')).toBeVisible();
  await form.getByLabel('Fällig am').fill('15.01.2027');
  await form.getByLabel('Uhrzeit (optional)').fill('14:30');
  await expect(form.getByTestId('remind-needs-due')).toHaveCount(0);
  await unit(form, 'Für alle Mitglieder').selectOption('days');
  await expect(amount(form, 'Für alle Mitglieder')).toHaveValue('1');
  await expect(form.getByTestId('remind-shared-preview')).toHaveText(
    'Erinnerung Do 14.01., 14:30 Uhr',
  );
  await unit(form, 'Nur für mich').selectOption('minutes');
  await amount(form, 'Nur für mich').fill('30');
  await expect(form.getByTestId('remind-personal-preview')).toHaveText(
    'Erinnerung Fr 15.01., 14:00 Uhr',
  );
  await noHorizontalScroll(anna);
  await save(anna, form);
  await expect(bell(anna, 'Zahnarzt')).toBeVisible();
  await expect(bellText(anna, 'Zahnarzt')).toHaveText(
    ', Erinnerungen: für alle 1 Tag vorher, für dich 30 Minuten vorher',
  );

  // Both values persist across a reload.
  await anna.reload();
  // Multiple streams restore the stream list, not the previously open stream.
  await anna
    .getByRole('button', { name: 'Termine mit 1 Person geteilt' })
    .click();
  await expect(bellText(anna, 'Zahnarzt')).toHaveText(
    ', Erinnerungen: für alle 1 Tag vorher, für dich 30 Minuten vorher',
  );
  form = await openEditor(anna, 'Zahnarzt');
  await expect(form.getByLabel('Fällig am')).toHaveValue('15.01.2027');
  await expect(unit(form, 'Für alle Mitglieder')).toHaveValue('days');
  await expect(amount(form, 'Für alle Mitglieder')).toHaveValue('1');
  await expect(unit(form, 'Nur für mich')).toHaveValue('minutes');
  await expect(amount(form, 'Nur für mich')).toHaveValue('30');
  await noHorizontalScroll(anna);
  await discard(form);

  // Ben sees the shared reminder only – not in the UI, not on the wire.
  const bodies: string[] = [];
  const reads: Promise<void>[] = [];
  ben.on('response', (response: Response) => {
    if (!response.url().includes('/v1/')) return;
    reads.push(
      response.text().then(
        (text) => void bodies.push(`${response.url()} ${text}`),
        () => undefined,
      ),
    );
  });
  const personalRead = ben.waitForResponse((response) =>
    response.url().endsWith('/personal-reminders'),
  );
  await ben.reload();
  await ben.getByRole('button', { name: /^Termine\b/u }).click();
  const personal = await personalRead;
  expect(personal.status()).toBe(200);
  expect(await personal.json()).toEqual({ reminders: [] });
  await expect(bellText(ben, 'Zahnarzt')).toHaveText(
    ', Erinnerung 1 Tag vorher',
    POLL,
  );
  form = await openEditor(ben, 'Zahnarzt');
  await expect(unit(form, 'Für alle Mitglieder')).toHaveValue('days');
  await expect(amount(form, 'Für alle Mitglieder')).toHaveValue('1');
  await expect(unit(form, 'Nur für mich')).toHaveValue('none');
  await discard(form);
  await Promise.all(reads);
  expect(bodies.length).toBeGreaterThan(0);
  for (const body of bodies) {
    expect(body).not.toContain('"unit":"minutes"');
    expect(body).not.toContain('"value":30');
  }
  // Both accounts use manually created contexts (see `account`); unlike the
  // fixture-provided default page, those are not auto-closed by Playwright.
  // With `workers: 1` (playwright.real.config.ts) an unclosed context keeps
  // its Angular app instance running and polling for the rest of the whole
  // real-E2E run in the same browser process, starving later tests of CPU/
  // event-loop time (#304: intermittent item-transfer.spec.ts timeouts).
  await anna.context().close();
  await ben.context().close();
});
