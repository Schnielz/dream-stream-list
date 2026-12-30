import sharp from 'sharp';
import type { Entry, PersonalRemindersResponse } from '@dream-stream/contracts';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openOnlyStream } from './open.js';
import { composerAction } from './composer.js';

// #273 (ADR-34) against the real API/SQLite with two browser contexts (two
// accounts) and a shared stream: „Verschieben“ of selected items into the
// shared stream and the source, an editor moving out of the shared stream,
// and a stale target refused without any change. Isolated test accounts
// only; no real user data. No sleeps: waits are on visible state.
const POLL = { timeout: 20_000 };

async function account(
  browser: Browser,
  username: string,
  width = 390,
  denyCacheClaim = false,
) {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('baseURL missing');
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    serviceWorkers: 'block',
    viewport: { width, height: 844 },
  });
  if (denyCacheClaim)
    await context.addInitScript(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- fault injection preserves the dynamic receiver via apply
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (
        ...args: Parameters<IDBObjectStore['put']>
      ) {
        if (this.name === 'meta' && args[1] === 'owner')
          throw new DOMException('write denied', 'QuotaExceededError');
        return put.apply(this, args);
      };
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

/** A JSON call with the page's own cookies, Origin and CSRF header. */
async function api<T>(
  page: Page,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<T> {
  const baseURL = test.info().project.use.baseURL!;
  const csrf = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'dream_stream_csrf',
  )?.value;
  const response = await page.request.fetch(path, {
    method,
    headers: {
      origin: baseURL,
      'x-dream-stream-csrf': csrf ?? '',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { data: body }),
  });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return (await response.json()) as T;
}

/** Owner creates „Haus“ and the member accepts a fresh invitation. */
async function share(owner: Page, member: Page): Promise<string> {
  const { stream } = await api<{ stream: { streamId: string } }>(
    owner,
    'POST',
    '/v1/streams',
    { name: 'Haus' },
  );
  const { token } = await api<{ token: string }>(
    owner,
    'POST',
    `/v1/streams/${stream.streamId}/invitations`,
    {},
  );
  await api(member, 'POST', '/v1/invitations/accept', { token });
  return stream.streamId;
}

async function createEntry(page: Page, text: string) {
  const composer = page.getByRole('region', { name: 'Composer' });
  await composer.locator('textarea').fill(text);
  await composer.locator('.composer-add').click();
  // #304: the status line still shows the previous entry's „Gespeichert“
  // until this write renders, so it alone does not prove this save. Only the
  // confirmed row does; typing earlier lands while the composer is blocked
  // and the app discards the text (#134).
  await expect.poll(() => texts(page)).toContain(text);
  await expect(page.getByTestId('write-status')).toContainText('Gespeichert');
}

const confirmed = (page: Page) =>
  page.getByRole('list', { name: 'Bestätigte Einträge' });
const texts = async (page: Page) =>
  (await confirmed(page).locator('.entry-text').allInnerTexts())
    .map((text) => text.trim())
    .filter(Boolean);

async function openStream(page: Page, name: RegExp) {
  if (await page.locator('.stream-title').isVisible())
    await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name })
    .click();
  await expect(page.locator('.stream-title')).toHaveText(name);
}

async function select(page: Page, ...entryTexts: string[]) {
  const [first, ...rest] = entryTexts;
  const firstRow = confirmed(page)
    .getByRole('listitem')
    .filter({ hasText: first! });
  await firstRow.getByRole('button', { name: /^Menü für/u }).click();
  await page
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Auswählen', exact: true })
    .click();
  for (const text of rest)
    await page.getByRole('button', { name: `${text} auswählen` }).click();
  await expect(
    page.locator('.selection-bar').getByText(`${entryTexts.length} ausgewählt`),
  ).toBeVisible();
}

async function moveTo(page: Page, targets: RegExp[]) {
  await page.getByRole('button', { name: 'Auswahl verschieben' }).click();
  const dialog = page.getByRole('dialog', { name: 'Verschieben' });
  const list = dialog.getByRole('list', { name: 'Ziel-Streams' });
  await expect(list).toBeVisible();
  for (const name of targets)
    await list.getByRole('checkbox', { name }).click();
  await dialog.getByRole('button', { name: 'Weiter' }).click();
  await dialog.getByTestId('transfer-confirm').click();
  return dialog;
}

test('moves selected items into a shared stream and the source; the member sees the copies', async ({
  browser,
}) => {
  const owner = await account(browser, 'transfer-owner');
  const member = await account(browser, 'transfer-member');
  await share(owner, member);
  await owner.reload();
  await openStream(owner, /^Standardstream/u);
  for (const text of ['Milch', 'Brot', 'Käse']) await createEntry(owner, text);
  await select(owner, 'Käse', 'Milch');
  const dialog = await moveTo(owner, [/^Haus/u, /^Standardstream/u]);
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'vom Server bestätigt',
  );
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  // Source as target: originals once at the end, in source order.
  await expect.poll(() => texts(owner)).toEqual(['Brot', 'Milch', 'Käse']);
  // The member sees independent copies at the end of the shared stream.
  await member.reload();
  await openStream(member, /^Haus/u);
  await expect.poll(() => texts(member), POLL).toEqual(['Milch', 'Käse']);

  // The member (editor) moves one copy out of the shared stream into
  // their own stream: it disappears there for the owner, too.
  await select(member, 'Milch');
  const memberDialog = await moveTo(member, [/^Standardstream/u]);
  await expect(memberDialog.getByTestId('transfer-message')).toContainText(
    'vom Server bestätigt',
  );
  await memberDialog.getByRole('button', { name: 'Fertig' }).click();
  await expect.poll(() => texts(member)).toEqual(['Käse']);
  await openStream(owner, /^Haus/u);
  await expect.poll(() => texts(owner), POLL).toEqual(['Käse']);
  await openStream(member, /^Standardstream/u);
  await expect.poll(() => texts(member)).toEqual(['Milch']);
  await owner.context().close();
  await member.context().close();
});

test('a target written in between is refused without any change', async ({
  browser,
}) => {
  const owner = await account(browser, 'transfer-stale-owner', 1200);
  const member = await account(browser, 'transfer-stale-member', 320);
  await share(owner, member);
  await owner.reload();
  await openStream(owner, /^Standardstream/u);
  await createEntry(owner, 'Tomaten');
  await select(owner, 'Tomaten');
  await owner.getByRole('button', { name: 'Auswahl verschieben' }).click();
  const dialog = owner.getByRole('dialog', { name: 'Verschieben' });
  await dialog
    .getByRole('list', { name: 'Ziel-Streams' })
    .getByRole('checkbox', { name: /^Haus/u })
    .click();
  // Meanwhile the member writes into the target: its token is stale.
  await member.reload();
  await openStream(member, /^Haus/u);
  await createEntry(member, 'Vom Mitglied');
  await dialog.getByRole('button', { name: 'Weiter' }).click();
  await dialog.getByTestId('transfer-confirm').click();
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'Nichts verschoben',
  );
  await dialog.getByRole('button', { name: 'Neu laden' }).click();
  await expect.poll(() => texts(owner)).toEqual(['Tomaten']);
  // The selection stays for a new confirmation; Back ends it first (#271).
  await expect(owner.locator('.selection-bar')).toBeVisible();
  await owner.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(owner.locator('.selection-bar')).toBeHidden();
  await openStream(owner, /^Haus/u);
  await expect.poll(() => texts(owner), POLL).toEqual(['Vom Mitglied']);
  await owner.context().close();
  await member.context().close();
});

test('confirmed transfer never restores obsolete source cache after a failed reload', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await account(browser, 'transfer-cache-owner');
  const member = await account(browser, 'transfer-cache-member');
  await share(owner, member);
  await owner.reload();
  await openStream(owner, /^Standardstream/u);
  await createEntry(owner, 'CacheOriginal');
  await select(owner, 'CacheOriginal');
  await owner.getByRole('button', { name: 'Auswahl verschieben' }).click();
  const dialog = owner.getByRole('dialog', { name: 'Verschieben' });
  await dialog.getByRole('checkbox', { name: /^Haus/u }).click();
  await dialog.getByRole('button', { name: 'Weiter' }).click();
  // Only post-commit reads fail; writes and the second account use real SQLite.
  await owner.route('**/v1/streams/*/scoped-entries**', (route) =>
    route.abort('failed'),
  );
  await owner.route('**/v1/streams/*/entries', (route) =>
    route.request().method() === 'GET'
      ? route.abort('failed')
      : route.continue(),
  );
  await dialog.getByTestId('transfer-confirm').click();
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'vom Server bestätigt',
  );
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await member.reload();
  await openStream(member, /^Haus/u);
  await expect.poll(() => texts(member), POLL).toEqual(['CacheOriginal']);
  expect(
    await texts(owner),
    'Deleted original must not reappear from stale source cache',
  ).toEqual([]);
  await expect(
    owner
      .locator('span.text')
      .filter({ hasText: 'Einträge konnten nicht geladen werden.' }),
  ).toBeVisible();
  await owner.context().close();
  await member.context().close();
});

test('unclear applied transfer remains resolvable after leaving and reopening source without retransmission', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await account(browser, 'transfer-unclear-owner');
  const member = await account(browser, 'transfer-unclear-member');
  await share(owner, member);
  await owner.reload();
  await openStream(owner, /^Standardstream/u);
  await createEntry(owner, 'UnclearOriginal');
  await select(owner, 'UnclearOriginal');
  const commits: string[] = [];
  const resolutions: string[] = [];
  // Commit really applies; only its response is lost.
  await owner.route('**/item-transfers/commit', async (route) => {
    commits.push(
      (route.request().postDataJSON() as { operationId: string }).operationId,
    );
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    expect(((await response.json()) as { outcome: string }).outcome).toBe(
      'applied',
    );
    await route.abort('connectionreset');
  });
  await owner.route('**/item-transfers/resolve', async (route) => {
    resolutions.push(
      (route.request().postDataJSON() as { operationId: string }).operationId,
    );
    await route.continue();
  });
  const dialog = await moveTo(owner, [/^Haus/u]);
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'Ausgang unklar',
  );
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(
    owner.getByRole('button', { name: 'Klären', exact: true }),
  ).toBeVisible();
  // Selection is a layer, then the source view is destroyed.
  await owner.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await owner.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(
    owner.getByRole('list', { name: 'Streams', exact: true }),
  ).toBeVisible();
  await openStream(owner, /^Standardstream/u);
  await member.reload();
  await openStream(member, /^Haus/u);
  await expect.poll(() => texts(member), POLL).toEqual(['UnclearOriginal']);
  await createEntry(owner, 'Nachher');
  await select(owner, 'Nachher');
  await expect(
    owner.getByRole('button', { name: 'Auswahl verschieben', exact: true }),
  ).toBeDisabled();
  await expect(
    owner.getByRole('button', { name: 'Klären', exact: true }),
  ).toBeVisible();
  await owner.getByRole('button', { name: 'Klären', exact: true }).click();
  await expect(
    dialog.getByText('1 Eintrag aus „Standardstream“', { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole('button', { name: 'Ausgang klären', exact: true })
    .click();
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'vom Server bestätigt',
  );
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await expect(
    owner.getByRole('button', { name: 'Klären', exact: true }),
  ).toBeHidden();
  await expect.poll(() => texts(owner), POLL).toEqual(['Nachher']);
  await select(owner, 'Nachher');
  await expect(
    owner.getByRole('button', { name: 'Auswahl verschieben', exact: true }),
  ).toBeEnabled();
  expect(commits).toHaveLength(1);
  expect(resolutions).toEqual(commits);
  await member.reload();
  await openStream(member, /^Haus/u);
  await expect.poll(() => texts(member), POLL).toEqual(['UnclearOriginal']);
  await owner.context().close();
  await member.context().close();
});

async function recoveryRows(page: Page) {
  return page.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const request = indexedDB.open('dream-stream-offline');
        request.onerror = () =>
          reject(request.error ?? new Error('IndexedDB request failed'));
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('transferFences', 'readonly');
          const records = tx.objectStore('transferFences').getAll();
          tx.oncomplete = () => {
            resolve(records.result as unknown[]);
            db.close();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error ?? new Error('IndexedDB transaction aborted'));
          };
        };
      }),
  );
}

test('lost applied commit survives an ordinary reload and resolves the original ID without replay', async ({
  browser,
}) => {
  const owner = await account(browser, 'durable-transfer-reload');
  await api(owner, 'POST', '/v1/streams', { name: 'Reloadziel' });
  await owner.reload();
  await openStream(owner, /^Standardstream/u);
  await createEntry(owner, 'DurableOriginal');
  await select(owner, 'DurableOriginal');
  const commits: string[] = [];
  const resolves: string[] = [];
  await owner.route('**/item-transfers/commit', async (route) => {
    commits.push(
      (route.request().postDataJSON() as { operationId: string }).operationId,
    );
    const response = await route.fetch();
    expect(((await response.json()) as { outcome: string }).outcome).toBe(
      'applied',
    );
    await route.abort('connectionreset');
  });
  await owner.route('**/item-transfers/resolve', async (route) => {
    resolves.push(
      (route.request().postDataJSON() as { operationId: string }).operationId,
    );
    await route.continue();
  });
  const dialog = await moveTo(owner, [/^Reloadziel/u]);
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'Ausgang unklar',
  );
  await expect
    .poll(() => recoveryRows(owner))
    .toEqual([expect.objectContaining({ operationId: commits[0] })]);
  await owner.reload();
  // Discovery is eager in the shell, before opening a stream/editor/dialog.
  await expect(
    owner.getByRole('button', { name: 'Klären', exact: true }),
  ).toBeVisible();
  await owner.getByRole('button', { name: 'Klären', exact: true }).click();
  await expect.poll(() => recoveryRows(owner)).toEqual([]);
  expect(commits).toHaveLength(1);
  expect(resolves).toEqual(commits);
  await openStream(owner, /^Reloadziel/u);
  await expect.poll(() => texts(owner)).toEqual(['DurableOriginal']);
  await owner.context().close();
});

test('denied durable fence installation sends zero prepare requests and preserves selection', async ({
  browser,
}) => {
  const owner = await account(browser, 'durable-transfer-denied');
  await createEntry(owner, 'StorageOriginal');
  await select(owner, 'StorageOriginal');
  let prepares = 0;
  owner.on('request', (request) => {
    if (request.url().endsWith('/item-transfers/prepare')) prepares++;
  });
  await owner.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- fault injection preserves the dynamic receiver via apply
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (
      ...args: Parameters<IDBObjectStore['add']>
    ) {
      if (this.name === 'transferFences')
        throw new DOMException('denied', 'QuotaExceededError');
      return original.apply(this, args);
    };
  });
  const dialog = await moveTo(owner, [/^Standardstream/u]);
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'Speicher',
  );
  expect(prepares).toBe(0);
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(owner.locator('.selection-bar')).toContainText('1 ausgewählt');
  expect(await texts(owner)).toEqual(['StorageOriginal']);
  await owner.context().close();
});

test('normal online use remains available when cache ownership cannot be persisted', async ({
  browser,
}) => {
  const owner = await account(
    browser,
    'durable-transfer-no-cache-owner',
    390,
    true,
  );
  await createEntry(owner, 'UncachedOriginal');
  expect(await texts(owner)).toEqual(['UncachedOriginal']);
  await select(owner, 'UncachedOriginal');
  let prepares = 0;
  owner.on('request', (request) => {
    if (request.url().endsWith('/item-transfers/prepare')) prepares++;
  });
  const dialog = await moveTo(owner, [/^Standardstream/u]);
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'Speicher',
  );
  expect(prepares).toBe(0);
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  expect(await texts(owner)).toEqual(['UncachedOriginal']);
  await owner.context().close();
});

test('failed atomic cleanup plus failed server reads never exposes the original after reload', async ({
  browser,
}) => {
  const owner = await account(browser, 'durable-transfer-cleanup');
  await api(owner, 'POST', '/v1/streams', { name: 'Cleanupziel' });
  await owner.reload();
  await openStream(owner, /^Standardstream/u);
  await createEntry(owner, 'CleanupOriginal');
  await select(owner, 'CleanupOriginal');
  await owner.addInitScript(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- fault injection preserves the dynamic receiver via call
    const original = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key: IDBValidKey) {
      if (this.name === 'entries')
        throw new DOMException('disk failure', 'UnknownError');
      return original.call(this, key);
    };
  });
  await owner.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- fault injection preserves the dynamic receiver via call
    const original = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key: IDBValidKey) {
      if (this.name === 'entries')
        throw new DOMException('disk failure', 'UnknownError');
      return original.call(this, key);
    };
  });
  await owner.route('**/v1/streams/*/scoped-entries**', (route) =>
    route.abort('failed'),
  );
  await owner.route('**/v1/streams/*/entries', (route) =>
    route.request().method() === 'GET'
      ? route.abort('failed')
      : route.continue(),
  );
  const dialog = await moveTo(owner, [/^Cleanupziel/u]);
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'Speicher',
  );
  await expect
    .poll(() => recoveryRows(owner))
    .toEqual([expect.objectContaining({ outcome: 'applied' })]);
  expect(await texts(owner)).toEqual([]);
  await owner.reload();
  await expect(
    owner.getByRole('button', { name: 'Klären', exact: true }),
  ).toBeVisible();
  await openStream(owner, /^Standardstream/u);
  await expect(
    owner
      .locator('span.text')
      .filter({ hasText: 'Einträge konnten nicht geladen werden.' }),
  ).toBeVisible();
  expect(await texts(owner)).toEqual([]);
  expect(await recoveryRows(owner)).toHaveLength(1);
  await owner.context().close();
});

test('a second tab discards a server read started before fencing and completed after settlement', async ({
  browser,
}) => {
  const owner = await account(browser, 'durable-transfer-old-read');
  await api(owner, 'POST', '/v1/streams', { name: 'Lateziel' });
  await owner.reload();
  await openStream(owner, /^Standardstream/u);
  await createEntry(owner, 'LateOriginal');
  const other = await owner.context().newPage();
  await other.goto('/');
  await openStream(other, /^Standardstream/u);
  await expect.poll(() => texts(other)).toEqual(['LateOriginal']);
  let arrived!: () => void, release!: () => void;
  const captured = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await other.route(
    '**/v1/streams/*/scoped-entries**',
    async (route) => {
      const response = await route.fetch();
      arrived();
      await gate;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  // #340: no reload button; reopening the stream always reads its entries.
  // The read is held by the route above, so the stream view may not be
  // shown yet – only start the reopen here (no `openStream` assertion).
  await other.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await other
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /^Standardstream/u })
    .click();
  await captured;
  await select(owner, 'LateOriginal');
  const dialog = await moveTo(owner, [/^Lateziel/u]);
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'vom Server bestätigt',
  );
  release();
  await expect.poll(() => texts(other)).toEqual([]);
  // #340: a fresh, complete read (reopen) shows the empty-stream text.
  await openStream(other, /^Standardstream/u);
  await expect(
    other.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
  await owner.context().close();
});

test('image transfer uses independent authorized thumbnails and fences a late source image read', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await account(browser, 'durable-transfer-image-owner');
  const member = await account(browser, 'durable-transfer-image-member');
  const target = await share(owner, member);
  const session = await api<{ defaultStreamId: string }>(
    owner,
    'GET',
    '/v1/auth/session',
  );
  await owner.reload();
  await openStream(owner, /^Standardstream/u);
  const composer = owner.getByRole('region', { name: 'Composer' });
  await (await composerAction(composer, 'Bilder auswählen')).click();
  const picker = composer.getByRole('dialog', { name: 'Bilder auswählen' });
  const image = await sharp({
    create: { width: 80, height: 40, channels: 3, background: '#9257bd' },
  })
    .png()
    .toBuffer();
  await picker.locator('input[type=file]:not([capture])').setInputFiles({
    name: 'synthetic.png',
    mimeType: 'image/png',
    buffer: image,
  });
  await expect(picker.locator('figure')).toHaveCount(1);
  await picker.getByRole('button', { name: 'Übernehmen' }).click();
  await composer.locator('textarea').fill('ImageOriginal');
  await composer.locator('.composer-add').click();
  await expect(confirmed(owner).locator('.thumbnail img')).toBeVisible();
  // The new image flow and edit dialog must feed the unchanged transfer contract:
  // preserve full content and the mover's personal reminder alongside image copies.
  await confirmed(owner)
    .getByRole('button', { name: /^Menü für/u })
    .click();
  await owner
    .getByRole('group', { name: 'Eintragsaktionen' })
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  const edit = owner.locator('dialog.edit-dialog');
  // A new timed due uses the browser's device zone, not the runner's UTC.
  const expectedDue = await owner.evaluate(() => ({
    at: new Date(2031, 2, 2, 14, 30).toISOString().replace('.000Z', 'Z'),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  await expandEditRow(owner, 'Preis');
  await edit.getByLabel('Preis', { exact: true }).fill('3,49');
  await expandEditRow(owner, 'Termin');
  await edit.getByLabel('Fällig am').fill('02.03.2031');
  await edit.getByLabel('Uhrzeit (optional)').fill('14:30');
  await edit
    .getByRole('combobox', { name: 'Erinnerung: Einheit' })
    .selectOption('hours');
  await edit.getByRole('textbox', { name: 'Erinnerung Anzahl' }).fill('2');
  await edit.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(owner.getByTestId('write-status')).toContainText('Gespeichert');
  const original = (
    await api<{ entries: Entry[] }>(
      owner,
      'GET',
      `/v1/streams/${session.defaultStreamId}/scoped-entries`,
    )
  ).entries[0]!;
  expect(original.content).toMatchObject({
    price: { amountMinor: 349, currency: 'EUR' },
    due: expectedDue,
  });
  const ownReminder = await api<PersonalRemindersResponse>(
    owner,
    'GET',
    `/v1/streams/${session.defaultStreamId}/personal-reminders`,
  );
  expect(ownReminder.reminders).toHaveLength(1);
  const sourceImages = await api<{ images: { imageId: string }[] }>(
    owner,
    'GET',
    `/v1/streams/${session.defaultStreamId}/images`,
  );
  const originalId = sourceImages.images[0]!.imageId;
  // Focus/resume legitimately refreshes the first tab. Keep that tab from
  // warming the shared thumbnail cache while the late reader starts its GET.
  await owner.route(`**/images/${originalId}?variant=thumb`, (route) =>
    route.abort('failed'),
  );
  // Drop the shared read cache so the second tab actually starts an image GET.
  await owner.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('dream-stream-offline');
        request.onerror = () =>
          reject(request.error ?? new Error('IndexedDB request failed'));
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('thumbnails', 'readwrite');
          tx.objectStore('thumbnails').clear();
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
        };
      }),
  );
  const late = await owner.context().newPage();
  let arrived!: () => void, release!: () => void;
  const captured = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await late.route(`**/images/${originalId}?variant=thumb`, async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    arrived();
    await gate;
    await route.fulfill({ response });
  });
  await late.goto('/');
  await openStream(late, /^Standardstream/u);
  await captured;
  await select(owner, 'ImageOriginal');
  const dialog = await moveTo(owner, [/^Haus/u]);
  await expect(dialog.getByTestId('transfer-message')).toContainText(
    'vom Server bestätigt',
  );
  release();
  await expect(confirmed(late).locator('.thumbnail img')).toHaveCount(0);
  await member.reload();
  await openStream(member, /^Haus/u);
  await expect.poll(() => texts(member), POLL).toEqual(['ImageOriginal']);
  await expect(confirmed(member).locator('.thumbnail img')).toBeVisible();
  const targetEntry = (
    await api<{ entries: Entry[] }>(
      member,
      'GET',
      `/v1/streams/${target}/scoped-entries`,
    )
  ).entries[0]!;
  expect(targetEntry.content).toEqual(original.content);
  const targetReminders = await api<PersonalRemindersResponse>(
    owner,
    'GET',
    `/v1/streams/${target}/personal-reminders`,
  );
  expect(targetReminders.reminders).toEqual([
    { ...ownReminder.reminders[0], entryId: targetEntry.entryId },
  ]);
  expect(
    (
      await api<PersonalRemindersResponse>(
        member,
        'GET',
        `/v1/streams/${target}/personal-reminders`,
      )
    ).reminders,
  ).toEqual([]);
  const copied = await api<{ images: { imageId: string }[] }>(
    member,
    'GET',
    `/v1/streams/${target}/images`,
  );
  expect(copied.images).toHaveLength(1);
  expect(copied.images[0]!.imageId).not.toBe(originalId);
  const thumb = await member.request.get(
    `/v1/streams/${target}/images/${copied.images[0]!.imageId}?variant=thumb`,
  );
  expect(thumb.status()).toBe(200);
  expect((await thumb.body()).length).toBeGreaterThan(0);
  expect(
    (
      await member.request.get(
        `/v1/streams/${session.defaultStreamId}/images/${originalId}?variant=thumb`,
      )
    ).status(),
  ).toBe(403);
  expect(
    (
      await owner.request.get(
        `/v1/streams/${target}/images/${originalId}?variant=thumb`,
      )
    ).status(),
  ).toBe(404);
  await owner.context().close();
  await member.context().close();
});
