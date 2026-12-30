import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import { composerIdle } from './sync.js';
import { createStream } from './helpers/create-stream.js';
import { openStreamEditor } from './helpers/stream-editor.js';
import { openOnlyStream } from './open.js';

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
  await openOnlyStream(page);
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
  return page;
}

async function openManager(page: Page): Promise<Locator> {
  // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
  await openStreamEditor(page);
  const name = 'Stream bearbeiten';
  const dialog = page.getByRole('dialog', { name });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * `shown` is the text the row shows: a detected price leaves the entry text
 * for its own chip (#211/#202), so „Butter 2,49 €“ shows as „Butter“.
 */
async function createEntry(page: Page, text: string, shown = text) {
  const composer = page.getByRole('region', { name: 'Composer' });
  // #311: input typed while the composer is busy (e.g. a stream still
  // loading after joining or switching) is discarded; wait until it is idle.
  await composerIdle(page);
  await composer.locator('textarea').fill(text);
  await composer.locator('.composer-add').click();
  // #311: write-status can still show the previous write's „Gespeichert“,
  // and a row count read while the stream loads is stale; wait for the
  // confirmed row this exact write produces.
  await expect(
    confirmed(page).getByRole('button', { name: shown, exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}

const confirmed = (page: Page) =>
  page.getByRole('list', { name: 'Bestätigte Einträge' });
const row = (page: Page, text: string) =>
  confirmed(page).getByRole('listitem').filter({ hasText: text });

async function beginEdit(page: Page, text: string): Promise<Locator> {
  await row(page, text)
    .getByRole('button', { name: /^Menü für/u })
    .click();
  await page
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  // #271: the edit dialog opens with its title focused, not the field.
  await expect(page.locator('#edit-title')).toBeFocused();
  const editor = page.getByLabel('Text bearbeiten');
  await expect(editor).not.toBeFocused();
  return editor;
}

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
  await createStream(anna, 'Einkauf');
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

  // ADR-30 Phase 2 (#223): parallel edits of different entries both save
  // without 409 – Ben edits „Brot“ while Anna checks „Milch“.
  const editor = await beginEdit(ben, 'Brot');
  await editor.fill('Vollkornbrot');
  const milk = row(anna, 'Milch').locator('input[type="checkbox"][aria-label]');
  await milk.click();
  await expect(milk).toBeChecked();
  await expect(anna.getByTestId('write-status')).toContainText('Gespeichert');
  await editor.press('Enter');
  await expect(ben.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(
    ben.getByRole('button', { name: 'Erneut speichern' }),
  ).toHaveCount(0);
  await expect(row(anna, 'Vollkornbrot')).toBeVisible(POLL);
  await expect(
    row(ben, 'Milch').locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked(POLL);

  // The same entry is still a conflict: Anna checks and unchecks „Käse“
  // while Ben edits it. Ben's save gets 409; the text he started from is
  // unchanged, so „Erneut speichern“ is offered as a deliberate step.
  const cheeseEditor = await beginEdit(ben, 'Käse');
  await cheeseEditor.fill('Bergkäse');
  const cheese = row(anna, 'Käse').locator(
    'input[type="checkbox"][aria-label]',
  );
  await cheese.click();
  await expect(cheese).toBeChecked();
  await cheese.click();
  await expect(cheese).not.toBeChecked();
  await expect(anna.getByTestId('write-status')).toContainText('Gespeichert');
  await cheeseEditor.press('Enter');
  const retry = ben.getByRole('button', { name: 'Erneut speichern' });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(ben.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(row(anna, 'Bergkäse')).toBeVisible(POLL);

  // Undo stays possible while the other member changes another entry.
  await row(anna, 'Vollkornbrot')
    .getByRole('button', { name: /^Menü für/u })
    .click();
  await anna
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Löschen', exact: true })
    .click();
  const undo = anna.getByRole('button', { name: /^Rückgängig/u });
  await expect(undo).toBeVisible();
  const bergkaese = row(ben, 'Bergkäse').locator(
    'input[type="checkbox"][aria-label]',
  );
  await bergkaese.click();
  await expect(bergkaese).toBeChecked();
  await expect(ben.getByTestId('write-status')).toContainText('Gespeichert');
  await undo.click();
  await expect(row(anna, 'Vollkornbrot')).toBeVisible();
  await expect(anna.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(
    row(anna, 'Bergkäse').locator('input[type="checkbox"][aria-label]'),
  ).toBeChecked(POLL);

  // Roles: Ben can neither rename nor delete; Anna sees the member.
  let dialog = await openManager(ben);
  await expect(dialog.getByRole('button', { name: 'Umbenennen' })).toHaveCount(
    0,
  );
  await expect(
    dialog.getByRole('button', { name: 'Stream löschen …' }),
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
  await listed.getByRole('button', { name: /^Einkauf/u }).click();
  dialog = await openManager(ben);
  await dialog.getByRole('button', { name: 'Stream verlassen …' }).click();
  await dialog.getByRole('button', { name: 'Verlassen', exact: true }).click();
  await expect(listed.getByRole('button', { name: /^Einkauf/u })).toHaveCount(
    0,
  );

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
  // ADR-44: back on the overview, not in another stream.
  await expect(ben.getByRole('list', { name: 'Streams' })).toBeVisible();
  await expect(ben.locator('.stream-title')).toHaveCount(0);

  await anna.context().close();
  await ben.context().close();
});

/** Box of an element in viewport coordinates. */
const box = async (locator: Locator) => {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('not visible');
  return rect;
};
const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
/** #237: the check sits 44 × 44 at the top right corner of every item bubble. */
async function expectCheckTopRight(item: Locator) {
  const bubble = await box(item.locator('.bubble'));
  const check = await box(item.locator('.check-target'));
  expect(check.width).toBeGreaterThanOrEqual(44);
  expect(check.height).toBeGreaterThanOrEqual(44);
  // #420: 2 px inside the corner, like the mock.
  expect(Math.abs(check.y - bubble.y - 2)).toBeLessThan(1);
  expect(
    Math.abs(bubble.x + bubble.width - (check.x + check.width) - 2),
  ).toBeLessThan(1);
}
/** Painted background of an item bubble. */
const background = (item: Locator) =>
  item
    .locator('.bubble')
    .evaluate((bubble) => getComputedStyle(bubble).backgroundColor);
/** #420: own runs end at the list's right edge, foreign ones start left. */
async function side(item: Locator): Promise<'left' | 'right' | 'full'> {
  const list = await box(item.locator('xpath=..'));
  const bubble = await box(item.locator('.bubble'));
  const left = bubble.x - list.x;
  const right = list.x + list.width - (bubble.x + bubble.width);
  if (left < 1 && right < 1) return 'full';
  return left > right ? 'right' : 'left';
}

test('#232/#420: foreign entries sit left as cards with the creator once above; own entries sit right and tinted in shared streams; private streams use the full width', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  // 32 characters: the longest possible username, ellipsised at 320 px.
  const longName = 'BenMitEinemSehrLangenNamen123456';
  const anna = await account(browser, 'AnnaForeign');
  const ben = await account(browser, longName);

  // A private entry in Anna's standard stream (never shared).
  await createEntry(anna, 'Privat');
  await createStream(anna, 'Einkauf');
  await createEntry(anna, 'Milch');
  await acceptLink(ben, await createLink(anna), 'AnnaForeign');

  // Ben adds an entry with a price; Anna checks it later (tinted bubble).
  await createEntry(ben, 'Butter 2,49 €', 'Butter');
  const butter = row(anna, 'Butter');
  await expect(butter).toBeVisible(POLL);

  // Anna: Ben's entry is foreign – left, his name above the run and as the
  // entry's description; her own entry is on the right.
  await expect(butter).toHaveClass(/\bforeign\b/u);
  expect(await side(butter)).toBe('left');
  await expect(butter.locator('.run-author')).toHaveText(longName);
  const name = butter.locator('.creator-name');
  await expect(name).toHaveText(`von ${longName}`);
  await expect(name).toHaveAttribute('aria-hidden', 'true');
  const check = butter.locator('input[type="checkbox"]');
  await expect(check).toHaveAccessibleName('Butter');
  await expect(check).toHaveAccessibleDescription(`von ${longName}`);
  await expect(
    butter.getByRole('button', { name: /^Butter/u }).first(),
  ).toHaveAccessibleDescription(`von ${longName}`);
  const milk = row(anna, 'Milch');
  await expect(milk).not.toHaveClass(/\bforeign\b/u);
  await expect(milk.locator('.creator-name')).toHaveCount(0);
  expect(await side(milk)).toBe('right');
  await expect(milk.locator('input[type="checkbox"]')).not.toHaveAttribute(
    'aria-describedby',
  );
  // #420: her own name is not shown; side and tinted tone mark her entry.
  await expect(anna.locator('.own-name')).toHaveCount(0);
  await expect(
    milk.locator('input[type="checkbox"]'),
  ).toHaveAccessibleDescription('');
  const ownOpen = await background(milk);
  expect(await background(butter)).not.toBe(ownOpen);

  // Checked (tinted) and at every width: the name is cut with an ellipsis
  // and never meets the check or the price chip.
  await check.click();
  await expect(check).toBeChecked();
  await expect(anna.getByTestId('write-status')).toContainText('Gespeichert');
  await expect(butter).toHaveClass(/\bdone\b/u);
  const author = butter.locator('.run-author');
  for (const width of [320, 390, 1200]) {
    await anna.setViewportSize({ width, height: 800 });
    const nameBox = await box(author);
    expect(overlaps(nameBox, await box(butter.locator('.check-target')))).toBe(
      false,
    );
    expect(overlaps(nameBox, await box(butter.getByTestId('price-chip')))).toBe(
      false,
    );
    for (const item of [butter, milk]) await expectCheckTopRight(item);
    expect(await side(butter)).toBe('left');
    expect(await side(milk)).toBe('right');
    expect(
      await author.evaluate((element) => getComputedStyle(element).whiteSpace),
    ).toBe('nowrap');
    await noHorizontalScroll(anna);
  }
  await anna.setViewportSize({ width: 320, height: 800 });
  expect(
    await author.evaluate(
      (element) =>
        element.scrollWidth <= element.parentElement!.clientWidth &&
        getComputedStyle(element).textOverflow === 'ellipsis',
    ),
  ).toBe(true);
  await anna.setViewportSize({ width: 390, height: 844 });

  // Details name the creator of a foreign entry only.
  await butter.getByRole('button', { name: /^Menü für/u }).click();
  await anna
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Details anzeigen' })
    .click();
  const details = anna.getByRole('dialog', { name: 'Eintragsdetails' });
  await expect(details).toContainText(`Hinzugefügt von${longName}`);
  await details.getByRole('button', { name: 'Details schließen' }).click();

  // Ben sees it the other way round.
  await expect(row(ben, 'Butter')).not.toHaveClass(/\bforeign\b/u);
  expect(await side(row(ben, 'Butter'))).toBe('right');
  expect(await side(row(ben, 'Milch'))).toBe('left');
  await expect(row(ben, 'Milch').locator('.creator-name')).toHaveText(
    'von AnnaForeign',
  );

  // The private stream shows no foreign marking at all.
  await anna.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await anna
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /^Standardstream/u })
    .click();
  await expect(row(anna, 'Privat')).toBeVisible();
  expect(await side(row(anna, 'Privat'))).toBe('full');
  await expect(
    anna.locator('li.foreign, .creator-name, li.own-named, .run-author'),
  ).toHaveCount(0);
  // Private streams: plain cards, not the tinted tone.
  expect(await background(row(anna, 'Privat'))).not.toBe(ownOpen);
  for (const width of [320, 390, 1200]) {
    await anna.setViewportSize({ width, height: 800 });
    await expectCheckTopRight(row(anna, 'Privat'));
  }
  await anna.setViewportSize({ width: 390, height: 844 });

  // Ben leaves; his name stays at his entry.
  const dialog = await openManager(ben);
  await dialog.getByRole('button', { name: 'Stream verlassen …' }).click();
  await dialog.getByRole('button', { name: 'Verlassen', exact: true }).click();
  await anna.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await anna
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /^Einkauf/u })
    .click();
  await expect(row(anna, 'Butter').locator('.creator-name')).toHaveText(
    `von ${longName}`,
  );

  await anna.context().close();
  await ben.context().close();
});
