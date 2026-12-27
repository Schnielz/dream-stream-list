import { test, expect, type Browser, type Page } from '@playwright/test';
import sharp from 'sharp';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openOnlyStream } from './open.js';

async function account(browser: Browser, username: string) {
  const context = await browser.newContext({
    baseURL: test.info().project.use.baseURL!,
    ignoreHTTPSErrors: true,
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill('synthetic password');
  await page.getByRole('button', { name: 'Registrieren', exact: true }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  await page.getByLabel('Passwort').fill('synthetic password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await openOnlyStream(page);
  await expect(
    page.getByText('Keine Einträge.', { exact: true }),
  ).toBeVisible();
  return page;
}
async function api(
  page: Page,
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<unknown> {
  return page.evaluate(
    async ({ path, method, body }) => {
      const csrf =
        document.cookie
          .split('; ')
          .find((part) => part.startsWith('dream_stream_csrf='))
          ?.split('=')[1] ?? '';
      const response = await fetch(path, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-dream-stream-csrf': decodeURIComponent(csrf),
          'ngsw-bypass': 'true',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.status === 204
        ? null
        : ((await response.json()) as unknown);
    },
    { path, method, body },
  );
}
const rows = (page: Page) =>
  page.getByRole('list', { name: 'Bestätigte Einträge' }).getByRole('listitem');
const composer = (page: Page) => page.getByRole('region', { name: 'Composer' });
/** #286 AC6: image creates in progress, at the end of their own stream. */
const placeholders = (page: Page) =>
  page.getByRole('list', { name: 'Einträge mit Bildern in Arbeit' });
async function choose(page: Page, buffer: Buffer, mimeType = 'image/png') {
  await composer(page)
    .getByRole('button', { name: 'Bilder auswählen', exact: true })
    .click();
  const picker = composer(page).getByRole('dialog', {
    name: 'Bilder auswählen',
  });
  await picker
    .locator('input[type=file]:not([capture])')
    .setInputFiles({ name: 'synthetic-image', mimeType, buffer });
  await expect(picker.locator('figure')).toHaveCount(1);
  await expect(
    picker.getByRole('button', { name: 'Übernehmen' }),
  ).toBeEnabled();
  return picker;
}
async function uploadAndCreate(page: Page, buffer: Buffer, text: string) {
  const picker = await choose(page, buffer);
  await picker.getByRole('button', { name: 'Übernehmen' }).click();
  await composer(page).getByRole('textbox').fill(text);
  await composer(page)
    .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
    .click();
  await expect(
    rows(page).filter({ hasText: text }).locator('.thumbnail img'),
  ).toBeVisible();
}
async function thumbnails(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ count: number; bytes: number; stores: string[] }>(
        (resolve, reject) => {
          const open = indexedDB.open('dream-stream-offline');
          open.onerror = reject;
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('thumbnails', 'readonly');
            const read = tx.objectStore('thumbnails').getAll();
            read.onsuccess = () => {
              resolve({
                count: read.result.length,
                bytes: (read.result as { blob: Blob }[]).reduce(
                  (sum, row) => sum + row.blob.size,
                  0,
                ),
                stores: Array.from(db.objectStoreNames),
              });
              db.close();
            };
          };
        },
      ),
  );
}

test('real two-account image create/attach/read/detach, keyboard/back, layouts and access cleanup', async ({
  browser,
}) => {
  test.setTimeout(180000);
  const anna = await account(browser, 'AnnaImages');
  const ben = await account(browser, 'BenImages');
  try {
    const session = (await api(anna, '/v1/auth/session')) as {
      defaultStreamId: string;
    };
    const stream = session.defaultStreamId;
    const invitation = (await api(
      anna,
      `/v1/streams/${stream}/invitations`,
      'POST',
      {},
    )) as { token: string };
    await ben.goto(`/einladung#${invitation.token}`);
    await ben.getByRole('button', { name: 'Annehmen', exact: true }).click();
    await expect(ben.getByRole('dialog', { name: 'Einladung' })).toBeHidden();
    const image = await sharp({
      create: { width: 3000, height: 1600, channels: 3, background: '#9257bd' },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    // Observe the actual outgoing Blob; Chromium omits streamed Blob bodies
    // from Playwright Request.postDataBuffer(). No response is synthesized.
    await anna.evaluate(() => {
      const target = window as unknown as { uploadedImages: number[][] };
      target.uploadedImages = [];
      const original = window.fetch.bind(window);
      window.fetch = async (...args: Parameters<typeof fetch>) => {
        if (args[1]?.method === 'PUT' && args[1].body instanceof Blob)
          target.uploadedImages.push(
            Array.from(new Uint8Array(await args[1].body.arrayBuffer())),
          );
        return original(...args);
      };
    });
    await uploadAndCreate(anna, image, 'Geteiltes Foto');
    const uploads = await anna.evaluate(
      () =>
        (window as unknown as { uploadedImages: number[][] }).uploadedImages,
    );
    expect(uploads).toHaveLength(1);
    const metadata = await sharp(Buffer.from(uploads[0]!)).metadata();
    expect(metadata.width).toBe(1092);
    expect(metadata.height).toBe(2048);
    expect(metadata.exif).toBeUndefined();
    await expect(
      rows(ben).filter({ hasText: 'Geteiltes Foto' }).locator('.thumbnail img'),
    ).toBeVisible({ timeout: 20000 });
    const row = rows(ben).filter({ hasText: 'Geteiltes Foto' });
    // #286 AC2: posted entries get images only through the edit dialog.
    await expect(
      row.getByRole('button', { name: 'Bild hinzufügen', exact: true }),
    ).toHaveCount(0);
    await row.getByRole('button', { name: /^Menü für/u }).click();
    const actions = ben.getByRole('group', { name: 'Eintragsaktionen' });
    await expect(
      actions.getByRole('button', { name: 'Bild hinzufügen', exact: true }),
    ).toHaveCount(0);
    await actions
      .getByRole('button', { name: 'Bearbeiten', exact: true })
      .click();
    await expandEditRow(ben, 'Bilder');
    await ben
      .locator('dialog.edit-dialog')
      .getByTestId('edit-images-add')
      .click();
    const picker = row.getByRole('dialog', { name: 'Bilder auswählen' });
    const small = await sharp({
      create: { width: 80, height: 40, channels: 4, background: '#37aa99' },
    })
      .png()
      .toBuffer();
    await picker.locator('input[type=file]:not([capture])').setInputFiles({
      name: 'small.png',
      mimeType: 'image/png',
      buffer: small,
    });
    await expect(picker.locator('figure')).toHaveCount(1);
    await picker
      .getByRole('button', { name: 'Speichern', exact: true })
      .click();
    await expect(row.locator('.thumbnail img')).toHaveCount(2);
    await expect(picker).toBeHidden();
    await expect(rows(anna).locator('.thumbnail img')).toHaveCount(2, {
      timeout: 20000,
    });
    for (const width of [320, 390, 1200]) {
      await anna.setViewportSize({ width, height: 900 });
      await rows(anna).locator('.thumbnail').first().click();
      const viewer = anna.getByRole('dialog', { name: 'Bildansicht' });
      await expect(viewer.locator('[data-slide="0"] img')).toBeVisible();
      expect(
        await anna.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const box = await viewer.boundingBox();
      expect(box?.width).toBeLessThanOrEqual(width);
      await anna.keyboard.press('ArrowRight');
      await expect(viewer).toContainText('Bild 2 von 2');
      await expect(viewer.locator('[data-slide="1"] img')).toBeVisible();
      // #286 AC8: the dialog keeps its size across aspect ratios.
      expect(await viewer.boundingBox()).toEqual(box);
      await anna.keyboard.press('Escape');
      await expect(viewer).toBeHidden();
    }
    await rows(anna).locator('.thumbnail').first().click();
    await expect(
      anna.getByRole('dialog', { name: 'Bildansicht' }),
    ).toBeVisible();
    await anna.goBack();
    await expect(
      anna.getByRole('dialog', { name: 'Bildansicht' }),
    ).toBeHidden();
    await expect(rows(anna)).toHaveCount(1);
    // Detach via the edit dialog's own tile; no click-through checkbox/selection.
    await row
      .getByRole('button', { name: 'Geteiltes Foto', exact: true })
      .click();
    const editDialog = ben.locator('dialog.edit-dialog');
    await expect(editDialog).toBeVisible();
    await expandEditRow(ben, 'Bilder');
    await editDialog
      .getByRole('button', { name: 'Bild entfernen', exact: true })
      .first()
      .click();
    await ben
      .getByRole('dialog', { name: 'Bild löschen?' })
      .getByRole('button', { name: 'Löschen', exact: true })
      .click();
    await expect(editDialog.getByTestId('edit-images')).toBeVisible();
    await expect(
      editDialog.locator('[data-testid="edit-images"] .edit-image-tile'),
    ).toHaveCount(1);
    await editDialog
      .getByRole('button', { name: 'Abbrechen', exact: true })
      .click();
    await expect(editDialog).toBeHidden();
    await expect(row.locator('.thumbnail img')).toHaveCount(1);
    await expect(row.locator('input[type=checkbox]')).not.toBeChecked();
    await row.getByRole('button', { name: /^Menü für/u }).click();
    await ben
      .getByRole('group', { name: 'Eintragsaktionen' })
      .getByRole('button', { name: 'Löschen', exact: true })
      .click();
    await expect(rows(ben)).toHaveCount(0);
    await ben.getByRole('button', { name: /^Rückgängig/u }).click();
    await expect(rows(ben).locator('.thumbnail img')).toHaveCount(1);
    await expect
      .poll(async () => (await thumbnails(ben)).count)
      .toBeGreaterThan(0);
    const cached = await thumbnails(ben);
    expect(cached.stores).not.toContain('full');
    // A fresh list without the shared stream removes all its image records.
    await api(anna, `/v1/streams/${stream}/members/BenImages`, 'DELETE', {});
    await expect(
      ben.getByRole('heading', { name: /Kein Zugriff mehr/ }),
    ).toBeVisible({ timeout: 20000 });
    await expect.poll(async () => (await thumbnails(ben)).count).toBe(0);
    await anna.getByRole('button', { name: 'Konto öffnen' }).click();
    await anna.getByRole('button', { name: 'Abmelden', exact: true }).click();
    await expect(anna.getByLabel('Benutzername')).toBeVisible();
    expect((await thumbnails(anna)).count).toBe(0);
    await anna.getByLabel('Benutzername').fill('BenImages');
    await anna.getByLabel('Passwort').fill('synthetic password');
    await anna.getByRole('button', { name: 'Anmelden', exact: true }).click();
    await openOnlyStream(anna);
    await expect(
      anna.getByText('Keine Einträge.', { exact: true }),
    ).toBeVisible();
    await expect(anna.locator('.thumbnail')).toHaveCount(0);
    expect((await thumbnails(anna)).count).toBe(0);
  } finally {
    await anna.context().close();
    await ben.context().close();
  }
});

test('#271 edit dialog: unchanged draft hands over to the focused row picker; Back closes picker, dialog and full view one at a time, the stream stays', async ({
  browser,
}) => {
  test.setTimeout(120000);
  const page = await account(browser, 'ImagesEditDialog');
  try {
    await composer(page).getByRole('textbox').fill('Dialogfoto');
    await composer(page)
      .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
      .click();
    const row = rows(page).filter({ hasText: 'Dialogfoto' });
    await expect(row).toHaveCount(1);
    const dialog = page.locator('dialog.edit-dialog');
    const images = dialog.getByTestId('edit-images');
    const add = dialog.getByTestId('edit-images-add');
    const openEdit = async () => {
      await row.getByRole('button', { name: /^Menü für/u }).click();
      await page
        .getByRole('group', { name: 'Eintragsaktionen' })
        .getByRole('button', { name: 'Bearbeiten', exact: true })
        .click();
      await expect(dialog).toBeVisible();
      await expandEditRow(page, 'Bilder');
    };
    await openEdit();
    await expect(images.locator('.edit-image-tile')).toHaveCount(0);
    // A changed text draft never runs beside an image write (revision).
    await dialog.getByLabel('Text bearbeiten').fill('Dialogfoto neu');
    await expect(add).toBeDisabled();
    await expect(images).toContainText('Erst speichern oder abbrechen');
    await dialog.getByLabel('Text bearbeiten').fill('Dialogfoto');
    await expect(add).toBeEnabled();
    await add.click();
    await expect(dialog).toBeHidden();
    const picker = row.getByRole('dialog', { name: 'Bilder auswählen' });
    await expect(picker).toBeVisible();
    // AC6: the hand-over lands in the picker, not on the row or the body.
    await expect(
      picker.getByRole('button', { name: /Galerie/u }),
    ).toBeFocused();
    // Back closes the picker layer (no lock notice), focus returns to the row.
    await page.goBack();
    await expect(picker).toBeHidden();
    await expect(page.locator('.stream-title')).toBeVisible();
    await expect(page.getByText(/Zurück erst möglich/u)).toHaveCount(0);
    await expect(row.getByRole('button', { name: /^Menü für/u })).toBeFocused();
    await openEdit();
    await add.click();
    await expect(dialog).toBeHidden();
    await expect(
      picker.getByRole('button', { name: /Galerie/u }),
    ).toBeFocused();
    const small = await sharp({
      create: { width: 60, height: 40, channels: 3, background: '#aa5533' },
    })
      .png()
      .toBuffer();
    await picker.locator('input[type=file]:not([capture])').setInputFiles({
      name: 'dialog.png',
      mimeType: 'image/png',
      buffer: small,
    });
    await expect(picker.locator('figure')).toHaveCount(1);
    await picker
      .getByRole('button', { name: 'Speichern', exact: true })
      .click();
    await expect(row.locator('.thumbnail img')).toHaveCount(1);
    await expect(picker).toBeHidden();
    // Save closes before the first thumbnail arrives, so focus returns to
    // the pre-existing row menu.
    await expect(row.getByRole('button', { name: /^Menü für/u })).toBeFocused();
    // The entry text is unchanged: no text write came from the dialog.
    await expect(row.locator('.entry-text')).toHaveText('Dialogfoto');
    await openEdit();
    await expect(images.locator('.edit-image-tile')).toHaveCount(1);
    // Back closes only the dialog (unchanged: no write), the stream stays.
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.stream-title')).toBeVisible();
    // Back closes the full view first, the stream stays open.
    await row.locator('.thumbnail').first().click();
    const viewer = page.getByRole('dialog', { name: 'Bildansicht' });
    await expect(viewer.locator('img')).toBeVisible();
    await page.goBack();
    await expect(viewer).toBeHidden();
    await expect(page.locator('.stream-title')).toBeVisible();
    await expect(row.locator('.thumbnail img')).toHaveCount(1);
  } finally {
    await page.context().close();
  }
});

test('generated image captions retain their date as text, not a detected due date; the 390 px composer shrinks back after create', async ({
  browser,
}) => {
  const page = await account(browser, 'ImagesCaption');
  try {
    const height = async () => (await composer(page).boundingBox())!.height;
    const closed = await height();
    const image = await sharp({
      create: { width: 50, height: 30, channels: 3, background: '#4477aa' },
    })
      .png()
      .toBuffer();
    const picker = await choose(page, image);
    await expect(picker).toBeVisible();
    const caption = await composer(page).getByRole('textbox').inputValue();
    expect(caption).toMatch(/^Bild vom /u);
    await picker
      .getByRole('button', { name: 'Übernehmen', exact: true })
      .click();
    await composer(page)
      .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
      .click();
    await expect(rows(page)).toHaveCount(1);
    // #272 review: the picker closes after the confirmed create.
    await expect(picker).toBeHidden();
    await expect.poll(height).toBeLessThanOrEqual(closed + 1);
    // Its own close control works too, focus back on the toggle.
    const toggle = composer(page).getByRole('button', {
      name: 'Bilder auswählen',
      exact: true,
    });
    await toggle.click();
    await expect(
      picker.getByRole('button', { name: /Galerie/u }),
    ).toBeFocused();
    await picker.getByRole('button', { name: 'Bildauswahl schließen' }).click();
    await expect(picker).toBeHidden();
    await expect(toggle).toBeFocused();
    await expect.poll(height).toBeLessThanOrEqual(closed + 1);
    const session = (await api(page, '/v1/auth/session')) as {
      defaultStreamId: string;
    };
    const result = (await api(
      page,
      `/v1/streams/${session.defaultStreamId}/scoped-entries`,
    )) as { entries: { content: { text: string; due?: unknown } }[] };
    expect(result.entries[0]?.content.text).toBe(caption);
    expect(result.entries[0]?.content.due).toBeUndefined();
  } finally {
    await page.context().close();
  }
});

test('a time typed with images is lifted into the due, images picked before or after the text (#292)', async ({
  browser,
}) => {
  const page = await account(browser, 'ImagesTimeDue');
  try {
    const image = await sharp({
      create: { width: 50, height: 30, channels: 3, background: '#aa7744' },
    })
      .png()
      .toBuffer();
    const send = () =>
      composer(page)
        .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
        .click();
    // Images first: the typed text replaces the generated caption.
    let picker = await choose(page, image);
    await picker.getByRole('button', { name: 'Übernehmen' }).click();
    await composer(page).getByRole('textbox').fill('Termin 15 Uhr');
    await send();
    await expect(
      rows(page).filter({ hasText: 'Termin' }).locator('.thumbnail img'),
    ).toBeVisible();
    // Text first, then images.
    await composer(page).getByRole('textbox').fill('Anruf 3:15 Uhr');
    picker = await choose(page, image);
    await picker.getByRole('button', { name: 'Übernehmen' }).click();
    await send();
    await expect(
      rows(page).filter({ hasText: 'Anruf' }).locator('.thumbnail img'),
    ).toBeVisible();
    for (const text of ['Termin', 'Anruf'])
      await expect(
        rows(page).filter({ hasText: text }).getByTestId('due-badge'),
      ).toBeVisible();
    const session = (await api(page, '/v1/auth/session')) as {
      defaultStreamId: string;
    };
    const result = (await api(
      page,
      `/v1/streams/${session.defaultStreamId}/scoped-entries`,
    )) as {
      entries: {
        content: { text: string; due?: { at?: string; zone?: string } };
      }[];
    };
    const wallClock = (due: { at?: string; zone?: string } | undefined) =>
      due?.at && due.zone
        ? new Intl.DateTimeFormat('de-DE', {
            timeZone: due.zone,
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date(due.at))
        : null;
    expect(
      result.entries.map((entry) => [
        entry.content.text,
        wallClock(entry.content.due),
      ]),
    ).toEqual([
      ['Termin', '15:00'],
      ['Anruf', '03:15'],
    ]);
  } finally {
    await page.context().close();
  }
});

test('ACK loss resolves one image create, keeps selection, and cached thumbnails survive an API-offline reload', async ({
  browser,
}) => {
  const page = await account(browser, 'ImagesAck');
  try {
    const image = await sharp({
      create: { width: 80, height: 40, channels: 3, background: '#ffaa11' },
    })
      .webp()
      .toBuffer();
    const picker = await choose(page, image, 'image/webp');
    await picker.getByRole('button', { name: 'Übernehmen' }).click();
    await composer(page).getByRole('textbox').fill('Einmaliges Foto');
    await expect(rows(page)).toHaveCount(0);
    let writes = 0;
    await page.route('**/image-mutations', async (route) => {
      writes++;
      await route.fetch();
      await route.abort('failed');
    });
    await composer(page)
      .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
      .click();
    const operation = placeholders(page);
    await expect(operation).toContainText(
      'Unklar, ob die Bilder gespeichert wurden',
    );
    await expect(picker).toBeHidden();
    // The file stays with its placeholder; no global status.
    await expect(operation.locator('.tile img')).toHaveCount(1);
    await expect(
      page.getByRole('region', { name: 'Bildvorgänge' }),
    ).toHaveCount(0);
    await operation
      .getByRole('button', { name: 'Ergebnis aufklären', exact: true })
      .click();
    await expect(rows(page).locator('.thumbnail img')).toHaveCount(1);
    await expect(operation).toHaveCount(0);
    expect(writes).toBe(1);
    await expect.poll(async () => (await thumbnails(page)).count).toBe(1);
    await page.route('**/v1/**', (route) =>
      route.abort('internetdisconnected'),
    );
    await page.reload();
    await openOnlyStream(page);
    await expect(rows(page).locator('.thumbnail img')).toHaveCount(1);
    await expect(
      composer(page).getByRole('button', {
        name: 'Bilder auswählen',
        exact: true,
      }),
    ).toBeDisabled();
  } finally {
    await page.context().close();
  }
});

test('synthetic transport errors preserve files; uncertain uploads are checked, a never-landed one is resent explicitly with the same ID', async ({
  browser,
}) => {
  const page = await account(browser, 'ImagesErrors');
  try {
    const image = await sharp({
      create: { width: 50, height: 30, channels: 3, background: '#4477aa' },
    })
      .png()
      .toBuffer();
    await composer(page)
      .getByRole('button', { name: 'Bilder auswählen', exact: true })
      .click();
    const picker = composer(page).getByRole('dialog', {
      name: 'Bilder auswählen',
    });
    const input = picker.locator('input[type=file]:not([capture])');
    await input.setInputFiles(
      Array.from({ length: 5 }, (_, i) => ({
        name: `${i}.png`,
        mimeType: 'image/png',
        buffer: image,
      })),
    );
    await expect(picker).toContainText('Höchstens vier Bilder');
    await input.setInputFiles({
      name: 'bad.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg/>'),
    });
    // #293: a short error only when it happens, no format list.
    await expect(picker).toContainText(
      'Dieses Dateiformat wird nicht unterstützt.',
    );
    await expect(picker).not.toContainText(/JPEG|WebP/u);
    await input.setInputFiles({
      name: 'ok.png',
      mimeType: 'image/png',
      buffer: image,
    });
    await expect(picker.locator('figure')).toHaveCount(1);
    await picker.getByRole('button', { name: 'Übernehmen' }).click();
    const operation = placeholders(page);
    let status = 413;
    let sends = 0;
    const urls: string[] = [];
    // Explicit failure injection only: real happy paths are tested separately.
    await page.route('**/images/*', (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      sends++;
      urls.push(route.request().url());
      if (status === 0) return route.continue();
      return route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'TEST_REJECTION' } }),
      });
    });
    for (const [code, message] of [
      [413, 'Das Bild ist zu groß.'],
      [415, 'Dieses Dateiformat wird nicht unterstützt.'],
      [422, 'Das Bild kann nicht verwendet werden.'],
      [429, 'Gerade zu viele Bilder auf einmal.'],
      [409, 'Die Bilder konnten nicht gespeichert werden.'],
      [503, 'Unklar, ob die Bilder angekommen sind.'],
    ] as const) {
      status = code;
      if (!sends)
        await composer(page)
          .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
          .click();
      else
        await operation
          .getByRole('button', { name: 'Erneut speichern', exact: true })
          .click();
      await expect(operation).toContainText(message);
      await expect(operation.locator('.tile img')).toHaveCount(1);
      await expect(composer(page).getByRole('textbox')).toHaveValue('');
    }
    const before = sends;
    await expect(
      operation.getByRole('button', { name: 'Erneut speichern', exact: true }),
    ).toHaveCount(0);
    expect(sends).toBe(before);
    // 409 gave the file a new ID; the 503 PUT used that one.
    expect(new Set(urls).size).toBe(2);
    await operation
      .getByRole('button', { name: 'Uploads prüfen', exact: true })
      .click();
    // The real GET says 404: never landed. No automatic resend, no dead end.
    await expect(operation).toContainText('Ein Bild ist nicht angekommen.');
    await expect(operation.locator('.tile img')).toHaveCount(1);
    expect(sends).toBe(before);
    await expect(
      operation.getByRole('button', { name: 'Erneut senden', exact: true }),
    ).toBeEnabled();
    status = 0;
    await operation
      .getByRole('button', { name: 'Erneut senden', exact: true })
      .click();
    await expect(rows(page)).toHaveCount(1);
    expect(sends).toBe(before + 1);
    expect(urls.at(-1)).toBe(urls.at(-2));
    expect(
      await api(page, '/v1/streams').then(
        (data) => (data as { streams: unknown[] }).streams.length,
      ),
    ).toBe(1);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).locator('.thumbnail img')).toHaveCount(1);
    expect(sends).toBe(before + 1);
  } finally {
    await page.context().close();
  }
});

test('real detached image create keeps its target across navigation, unrelated writes and a newer draft', async ({
  browser,
}) => {
  const page = await account(browser, 'ImagesLifetime');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const session = (await api(page, '/v1/auth/session')) as {
      defaultStreamId: string;
    };
    await api(page, '/v1/streams', 'POST', { name: 'Nebenstrom' });
    await page.reload();
    await page
      .getByRole('list', { name: 'Streams' })
      .getByRole('button', { name: /^Standardstream/u })
      .click();
    const buffer = await sharp({
      create: { width: 80, height: 40, channels: 3, background: '#5588aa' },
    })
      .png()
      .toBuffer();
    const picker = await choose(page, buffer);
    await picker.getByRole('button', { name: 'Übernehmen' }).click();
    await composer(page).getByRole('textbox').fill('Unveränderliches Bildziel');
    let uploads = 0;
    let commits = 0;
    await page.route('**/images/*', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      uploads++;
      await gate;
      await route.continue();
    });
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/image-mutations'))
        commits++;
    });
    await composer(page)
      .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
      .click();
    await expect.poll(() => uploads).toBe(1);
    expect(
      await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      }),
    ).toBe(true);
    await expect(placeholders(page)).toContainText('Unveränderliches Bildziel');
    await composer(page).getByRole('textbox').press('Escape');
    await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
    await expect(
      page.getByRole('region', { name: 'Bildvorgänge' }),
    ).toHaveCount(0);
    await page
      .getByRole('list', { name: 'Streams' })
      .getByRole('button', { name: 'Nebenstrom', exact: true })
      .click();
    await composer(page).getByRole('textbox').fill('Parallel ohne Bild');
    await composer(page)
      .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
      .click();
    await expect(rows(page)).toContainText('Parallel ohne Bild');
    // #286 AC6: the placeholder belongs to its own stream only.
    await expect(placeholders(page)).toHaveCount(0);
    await composer(page).getByRole('textbox').fill('Jüngerer Entwurf');
    release();
    await expect.poll(() => commits).toBe(1);
    await expect(placeholders(page)).toHaveCount(0);
    expect(uploads).toBe(1);
    expect(commits).toBe(1);
    await expect(page.locator('.stream-title')).toHaveText('Nebenstrom');
    await expect(composer(page).getByRole('textbox')).toHaveValue(
      'Jüngerer Entwurf',
    );
    const original = (await api(
      page,
      `/v1/streams/${session.defaultStreamId}/scoped-entries`,
    )) as { entries: { content: { text: string } }[] };
    expect(original.entries.map((e) => e.content.text)).toEqual([
      'Unveränderliches Bildziel',
    ]);
    const images = (await api(
      page,
      `/v1/streams/${session.defaultStreamId}/images`,
    )) as { images: unknown[] };
    expect(images.images).toHaveLength(1);
  } finally {
    release();
    await page.context().close();
  }
});

test('real IndexedDB evicts oldest thumbnails below 50 MB; full-view 404 and 503 remain distinct', async ({
  browser,
}) => {
  const page = await account(browser, 'ImagesCache');
  try {
    const session = (await api(page, '/v1/auth/session')) as {
      accountId: string;
      defaultStreamId: string;
    };
    // Synthetic oversized cache fixtures exercise the real OfflineCache write/eviction path.
    await page.evaluate(
      ({ accountId, defaultStreamId }) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('dream-stream-offline');
          open.onerror = reject;
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('thumbnails', 'readwrite');
            for (let i = 0; i < 3; i++)
              tx.objectStore('thumbnails').put(
                {
                  accountId,
                  streamId: defaultStreamId,
                  imageId: `seed-${i}`,
                  savedAt: i,
                  blob: new Blob([new Uint8Array(20 * 1024 * 1024)]),
                },
                `${accountId}/${defaultStreamId}/seed-${i}`,
              );
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = reject;
          };
        }),
      session,
    );
    const image = await sharp({
      create: { width: 50, height: 30, channels: 3, background: '#4477aa' },
    })
      .png()
      .toBuffer();
    await uploadAndCreate(page, image, 'Cache-Foto');
    await expect
      .poll(async () => (await thumbnails(page)).bytes)
      .toBeLessThanOrEqual(50_000_000);
    expect((await thumbnails(page)).count).toBe(3); // 2 retained seeds + the real thumbnail.
    const hasOldest = await page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const open = indexedDB.open('dream-stream-offline');
          open.onsuccess = () => {
            const db = open.result;
            const read = db
              .transaction('thumbnails')
              .objectStore('thumbnails')
              .getAll();
            read.onsuccess = () => {
              resolve(
                (read.result as { imageId: string }[]).some(
                  (row) => row.imageId === 'seed-0',
                ),
              );
              db.close();
            };
          };
        }),
    );
    expect(hasOldest).toBe(false);
    let status = 503;
    await page.route('**/images/*?variant=full', (route) =>
      route.fulfill({ status, contentType: 'application/json', body: '{}' }),
    );
    await rows(page).locator('.thumbnail').click();
    const viewer = page.getByRole('dialog', { name: 'Bildansicht' });
    await expect(
      viewer.getByText('Bild gerade nicht verfügbar', { exact: true }),
    ).toBeVisible();
    status = 404;
    await viewer.getByRole('button', { name: 'Bild erneut laden' }).click();
    await expect(
      viewer.getByText('Bild nicht verfügbar', { exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
  } finally {
    await page.context().close();
  }
});
