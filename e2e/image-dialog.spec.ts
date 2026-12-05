import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import type {
  Entry,
  ImageMutationRequest,
  OnlineCommand,
} from '@dream-stream/contracts';

/** Deliberately mocked API fixture. Real API/storage coverage is e2e-real/images. */
async function mockImages(page: Page) {
  const streams = ['home', 'garden'].map((streamId, i) => ({
    streamId,
    name: i ? 'Garten' : 'Einkauf',
    role: 'owner',
    revision: '0',
    orderRevision: '0',
    createdAt: '2030-01-01T00:00:00Z',
  }));
  const entries: Record<string, Entry[]> = { home: [], garden: [] };
  const versions: Record<string, number> = { home: 1, garden: 1 };
  const uploads: string[] = [];
  const creates: { stream: string; input: ImageMutationRequest }[] = [];
  let gate: Promise<void> | null = null;
  let release = () => {};
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2999-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams') return route.fulfill({ json: { streams } });
    const match = /^\/v1\/streams\/([^/]+)\/(.*)$/u.exec(path);
    if (!match) return route.fulfill({ status: 404, json: {} });
    const stream = match[1]!;
    const suffix = match[2]!;
    if (suffix === 'scoped-entries' || suffix === 'entries')
      return route.fulfill({
        json: {
          precondition: `p${versions[stream]}`,
          revision: String(versions[stream]),
          orderRevision: String(versions[stream]),
          epoch: 'epoch1',
          orderPrecondition: 'o1',
          entryPreconditions: Object.fromEntries(
            entries[stream]!.map((e) => [e.entryId, 'e1']),
          ),
          order: entries[stream]!.map((e) => e.entryId),
          entries: entries[stream],
        },
      });
    if (suffix === 'images')
      return route.fulfill({
        json: { revision: String(versions[stream]), images: [] },
      });
    if (suffix.startsWith('images/') && request.method() === 'PUT') {
      uploads.push(stream);
      if (gate) await gate;
      return route.fulfill({
        json: { imageId: suffix.slice(7), width: 80, height: 40 },
      });
    }
    if (
      suffix === 'image-mutations' ||
      suffix === 'scoped-mutations' ||
      suffix === 'mutations'
    ) {
      const input = request.postDataJSON() as ImageMutationRequest;
      const command = input.command as
        OnlineCommand | ImageMutationRequest['command'];
      if (suffix === 'image-mutations') creates.push({ stream, input });
      if (command.kind === 'createWithImages' || command.kind === 'create')
        entries[stream]!.push({
          entryId: crypto.randomUUID(),
          streamId: stream,
          createdAt: '2030-01-01T00:00:00Z',
          type: command.type,
          content: command.content,
        } as Entry);
      versions[stream]!++;
      return route.fulfill({
        json: {
          operationId: input.operationId,
          outcome: 'applied',
          precondition: `p${versions[stream]}`,
          undo: null,
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return {
    uploads,
    creates,
    block() {
      gate = new Promise<void>((r) => {
        release = r;
      });
    },
    release() {
      gate = null;
      release();
    },
  };
}
const composer = (page: Page) => page.getByRole('region', { name: 'Composer' });
const picker = (page: Page) =>
  page.getByRole('dialog', { name: 'Bilder auswählen' });
const open = async (page: Page) => {
  await composer(page)
    .getByRole('button', { name: 'Bilder auswählen', exact: true })
    .click();
  await expect(picker(page)).toBeVisible();
};
async function image() {
  return sharp({
    create: { width: 160, height: 90, channels: 3, background: '#967c5a' },
  })
    .png()
    .toBuffer();
}

for (const width of [320, 390, 1200])
  for (const scheme of ['light', 'dark'] as const) {
    test(`image dialog local lifecycle ${width} ${scheme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      const mock = await mockImages(page);
      await page.goto('/');
      await page
        .getByRole('list', { name: 'Streams' })
        .getByRole('button', { name: /Einkauf/u })
        .click();
      await expect(composer(page)).toBeVisible();
      await open(page);
      await expect(
        picker(page).getByRole('button', { name: /Galerie/u }),
      ).toBeFocused();
      const buffer = await image();
      await picker(page)
        .locator('input:not([capture])')
        .setInputFiles({ name: 'gallery.png', mimeType: 'image/png', buffer });
      await expect(picker(page).locator('figure')).toHaveCount(1);
      await expect(
        picker(page).locator('input[capture=environment]'),
      ).toBeEnabled();
      await picker(page)
        .locator('input[capture=environment]')
        .setInputFiles({ name: 'camera.png', mimeType: 'image/png', buffer });
      await expect(picker(page).locator('figure')).toHaveCount(2);
      await picker(page)
        .locator('input[capture]')
        .dispatchEvent('cancel', { bubbles: false });
      await expect(picker(page)).toBeVisible();
      await expect(picker(page).locator('figure')).toHaveCount(2);
      await expect(picker(page).locator('input[type=file]')).toHaveCount(2);
      await expect(
        picker(page).locator('input[type=file]').first(),
      ).toBeHidden();
      await expect(
        picker(page).getByRole('button', { name: 'Uploads senden' }),
      ).toHaveCount(0);
      await expect(picker(page).locator('figcaption')).toHaveCount(0);
      const remove = picker(page)
        .getByRole('button', { name: 'Bild aus Auswahl entfernen' })
        .first();
      const box = await remove.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const dialogBox = await picker(page).boundingBox();
      expect(dialogBox!.width).toBeLessThanOrEqual(width);
      expect(dialogBox!.height).toBeLessThanOrEqual(900);
      await page.screenshot({
        path: test.info().outputPath(`image-dialog-${width}-${scheme}.png`),
        fullPage: true,
      });
      await page.keyboard.press('Escape');
      await expect(picker(page)).toBeHidden();
      await expect(
        composer(page).getByRole('button', {
          name: 'Bilder auswählen',
          exact: true,
        }),
      ).toBeFocused();
      await open(page);
      await expect(picker(page).locator('figure')).toHaveCount(2);
      await page.goBack();
      await expect(picker(page)).toBeHidden();
      await open(page);
      await picker(page)
        .getByRole('button', { name: 'Bild aus Auswahl entfernen' })
        .first()
        .click();
      await expect(picker(page).locator('figure')).toHaveCount(1);
      await picker(page).getByRole('button', { name: 'Übernehmen' }).click();
      expect(mock.uploads).toHaveLength(0);
      expect(mock.creates).toHaveLength(0);
    });
  }

test('detached upload survives stream view destruction and unrelated writes; late success preserves the newer composer', async ({
  page,
}) => {
  const mock = await mockImages(page);
  await page.goto('/');
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /Einkauf/u })
    .click();
  await expect(composer(page)).toBeVisible();
  await open(page);
  await picker(page)
    .locator('input:not([capture])')
    .setInputFiles({
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: await image(),
    });
  await picker(page).getByRole('button', { name: 'Übernehmen' }).click();
  await composer(page).getByRole('textbox').fill('Altes Foto');
  mock.block();
  await composer(page)
    .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
    .click();
  await expect.poll(() => mock.uploads.length).toBe(1);
  await expect(composer(page).getByRole('textbox')).toHaveValue('');
  // Preserve #252: Back first dismisses a focused composer/keyboard.
  await composer(page).getByRole('textbox').press('Escape');
  await expect(composer(page).getByRole('textbox')).not.toBeFocused();
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Bildvorgänge' }),
  ).toContainText('übertragen');
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /Garten/u })
    .click();
  await composer(page).getByRole('textbox').fill('Unabhängiger Eintrag');
  await composer(page)
    .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
    .click();
  await expect(page.locator('.entry-text')).toContainText(
    'Unabhängiger Eintrag',
  );
  await composer(page).getByRole('textbox').fill('Neuer Entwurf');
  mock.release();
  await expect.poll(() => mock.creates.length).toBe(1);
  expect(mock.creates[0]!.stream).toBe('home');
  expect(mock.creates[0]!.input.command).toMatchObject({
    kind: 'createWithImages',
    content: { text: 'Altes Foto' },
  });
  await expect(page.locator('.stream-title')).toHaveText('Garten');
  await expect(composer(page).getByRole('textbox')).toHaveValue(
    'Neuer Entwurf',
  );
  await expect(page.getByRole('region', { name: 'Bildvorgänge' })).toHaveCount(
    0,
  );
});
