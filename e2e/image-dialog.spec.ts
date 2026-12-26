import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import type {
  Entry,
  ImageIndexEntry,
  ImageMutationRequest,
  OnlineCommand,
} from '@dream-stream/contracts';

/** Deliberately mocked API fixture. Real API/storage coverage is e2e-real/images. */
interface Seed {
  readonly entries?: Entry[];
  readonly images?: { entryId: string; buffer: Buffer; w: number; h: number }[];
}
async function mockImages(page: Page, seed: Seed = {}) {
  const streams = ['home', 'garden'].map((streamId, i) => ({
    streamId,
    name: i ? 'Garten' : 'Einkauf',
    role: 'owner',
    revision: '0',
    orderRevision: '0',
    createdAt: '2030-01-01T00:00:00Z',
  }));
  const entries: Record<string, Entry[]> = {
    home: [...(seed.entries ?? [])],
    garden: [],
  };
  const index: Record<string, ImageIndexEntry[]> = { home: [], garden: [] };
  const bytes = new Map<string, Buffer>();
  for (const [i, image] of (seed.images ?? []).entries()) {
    const imageId = `00000000-0000-4000-8000-00000000000${i + 1}`;
    bytes.set(imageId, image.buffer);
    index['home']!.push({
      entryId: image.entryId,
      imageId,
      position: i,
      width: image.w,
      height: image.h,
    });
  }
  const fallback = await image(80, 40, '#5a7c96');
  let commitGate: Promise<void> | null = null;
  let commitRelease = () => {};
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
        json: { revision: String(versions[stream]), images: index[stream] },
      });
    if (suffix.startsWith('images/') && request.method() === 'GET') {
      // Playwright may omit streamed upload bodies: fall back to a test PNG.
      const body = bytes.get(suffix.slice(7));
      return route.fulfill({
        body: body?.length ? body : fallback,
        contentType: 'image/png',
      });
    }
    if (suffix.startsWith('images/') && request.method() === 'PUT') {
      uploads.push(stream);
      bytes.set(suffix.slice(7), request.postDataBuffer() ?? Buffer.from(''));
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
      if (suffix === 'image-mutations' && commitGate) await commitGate;
      if (command.kind === 'createWithImages' || command.kind === 'create') {
        const entryId = crypto.randomUUID();
        entries[stream]!.push({
          entryId,
          streamId: stream,
          createdAt: '2030-01-01T00:00:00Z',
          type: command.type,
          content: command.content,
        } as Entry);
        if (command.kind === 'createWithImages')
          command.imageIds.forEach((imageId, position) =>
            index[stream]!.push({
              entryId,
              imageId,
              position,
              width: 80,
              height: 40,
            }),
          );
      }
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
    blockCommit() {
      commitGate = new Promise<void>((r) => {
        commitRelease = r;
      });
    },
    releaseCommit() {
      commitGate = null;
      commitRelease();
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
async function image(width = 160, height = 90, background = '#967c5a') {
  return sharp({
    create: { width, height, channels: 3, background },
  })
    .png()
    .toBuffer();
}
const placeholder = (page: Page) =>
  page.getByRole('list', { name: 'Einträge mit Bildern in Arbeit' });
const strip = (page: Page) =>
  composer(page).getByRole('list', { name: 'Bilder für den neuen Eintrag' });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: test.info().outputPath(`${name}.png`) });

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
        .getByRole('button', { name: /^Einkauf/u })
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
        .getByRole('button', { name: 'Bild entfernen' })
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
      // #286 AC5: both sources share the full width in equal halves.
      const [gallery, camera] = await picker(page)
        .locator('.sources button')
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getBoundingClientRect()),
        );
      const body = await picker(page)
        .locator('.body')
        .evaluate((element) => {
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            left: box.left + parseFloat(style.paddingLeft),
            right: box.right - parseFloat(style.paddingRight),
          };
        });
      expect(Math.abs(gallery!.width - camera!.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(gallery!.left - body.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(camera!.right - body.right)).toBeLessThanOrEqual(1);
      expect(gallery!.top).toBe(camera!.top);
      await expect(
        picker(page).getByRole('button', { name: 'Auswahl behalten' }),
      ).toHaveCount(0);
      // #286 AC3: Escape applies the selection to the draft.
      await page.keyboard.press('Escape');
      await expect(picker(page)).toBeHidden();
      await expect(
        composer(page).getByRole('button', {
          name: 'Bilder auswählen',
          exact: true,
        }),
      ).toBeFocused();
      // #286 AC1: the draft shows both previews with 44 px remove targets.
      await expect(strip(page).locator('img')).toHaveCount(2);
      const cross = strip(page)
        .getByRole('listitem')
        .nth(1)
        .getByRole('button', { name: 'Bild entfernen' });
      const crossBox = await cross.boundingBox();
      expect(crossBox!.width).toBeGreaterThanOrEqual(44);
      expect(crossBox!.height).toBeGreaterThanOrEqual(44);
      // #293: the round „−“ sits on the preview's top-right corner, but the
      // preview's centre stays its own tap area (review P3).
      const preview = strip(page).getByRole('button', {
        name: 'Bild 2 von 2 – Auswahl öffnen',
      });
      const previewBox = await preview.boundingBox();
      const symbol = await cross.locator('svg').boundingBox();
      const corner = {
        x: previewBox!.x + previewBox!.width,
        y: previewBox!.y,
      };
      expect(
        Math.abs(symbol!.x + symbol!.width / 2 - corner.x),
      ).toBeLessThanOrEqual(12);
      expect(
        Math.abs(symbol!.y + symbol!.height / 2 - corner.y),
      ).toBeLessThanOrEqual(12);
      expect(
        await preview.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return (
            document
              .elementFromPoint(
                box.left + box.width / 2,
                box.top + box.height / 2,
              )
              ?.closest('button') === button
          );
        }),
      ).toBe(true);
      // The remove target's corners are its own, not clipped or covered.
      expect(
        await cross.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return [
            [box.left + 4, box.top + 4],
            [box.right - 4, box.top + 4],
            [box.left + 4, box.bottom - 4],
            [box.right - 4, box.bottom - 4],
          ].every(
            ([x, y]) =>
              document.elementFromPoint(x!, y!)?.closest('button') === button,
          );
        }),
      ).toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await shot(page, `composer-previews-${width}-${scheme}`);
      // Tapping a preview reopens the dialog with the same selection.
      await strip(page)
        .getByRole('button', { name: 'Bild 1 von 2 – Auswahl öffnen' })
        .click();
      await expect(picker(page)).toBeVisible();
      await expect(picker(page).locator('figure')).toHaveCount(2);
      await page.goBack();
      await expect(picker(page)).toBeHidden();
      await expect(strip(page).locator('img')).toHaveCount(2);
      await cross.click();
      await expect(strip(page).locator('img')).toHaveCount(1);
      await open(page);
      await expect(picker(page).locator('figure')).toHaveCount(1);
      await picker(page).getByRole('button', { name: 'Übernehmen' }).click();
      expect(mock.uploads).toHaveLength(0);
      expect(mock.creates).toHaveLength(0);
      // #286 AC6: posting shows a placeholder at the list end, no text.
      await composer(page).getByRole('textbox').fill('Markt');
      mock.blockCommit();
      await composer(page)
        .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
        .click();
      await expect(placeholder(page)).toBeVisible();
      await expect(placeholder(page).getByRole('progressbar')).toBeVisible();
      await expect(placeholder(page)).toContainText('Markt');
      await expect(page.getByText(/Bildvorgang/u)).toHaveCount(0);
      await expect(strip(page)).toHaveCount(0);
      await expect.poll(() => mock.creates.length).toBe(1);
      const lastList = await page
        .locator('.stream-scroll > ul')
        .last()
        .getAttribute('aria-label');
      expect(lastList).toBe('Einträge mit Bildern in Arbeit');
      await shot(page, `placeholder-${width}-${scheme}`);
      mock.releaseCommit();
      await expect(placeholder(page)).toHaveCount(0);
      const created = page.locator('li[data-entry-id]', { hasText: 'Markt' });
      await expect(created.locator('.thumbnail img')).toHaveCount(1);
      await expect(page.getByText(/Bilder gespeichert/u)).toHaveCount(0);
    });
  }

/** The computed `--danger` colour of the current theme. */
const danger = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--danger)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
const opacity = (locator: ReturnType<Page['locator']>) =>
  locator.evaluate((element) => getComputedStyle(element).opacity);

/** #293: „Bild entfernen“ as a round red „−“ on each local thumbnail. */
for (const touch of [false, true])
  test.describe(`#293 remove button on thumbnails (${touch ? 'touch' : 'pointer'})`, () => {
    test.use({ hasTouch: touch });
    for (const width of [320, 390, 1200])
      for (const scheme of ['light', 'dark'] as const)
        test(`round red „−“ on picker and draft thumbnails ${width} ${scheme}`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ colorScheme: scheme });
          await mockImages(page);
          await page.goto('/');
          expect(
            await page.evaluate(() => matchMedia('(hover: none)').matches),
          ).toBe(touch);
          await page
            .getByRole('list', { name: 'Streams' })
            .getByRole('button', { name: /^Einkauf/u })
            .click();
          await open(page);
          const buffer = await image(160, 120);
          await picker(page)
            .locator('input:not([capture])')
            .setInputFiles([
              { name: 'a.png', mimeType: 'image/png', buffer },
              { name: 'b.png', mimeType: 'image/png', buffer },
            ]);
          await expect(picker(page).locator('figure')).toHaveCount(2);
          // No format list and no transfer explanation, before or after.
          await expect(picker(page)).not.toContainText(/JPEG|PNG|WebP/u);
          await expect(picker(page)).not.toContainText(/Übertragung/u);
          await expect(picker(page).getByRole('status')).toHaveText('');
          const red = await danger(page);

          // Picker: one target per preview, in its top-right corner.
          const figure = picker(page).locator('figure').first();
          const remove = figure.getByRole('button', { name: 'Bild entfernen' });
          await expect(
            picker(page).getByRole('button', { name: 'Bild entfernen' }),
          ).toHaveCount(2);
          const box = (await remove.boundingBox())!;
          const frame = (await figure.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(
            Math.abs(box.x + box.width - (frame.x + frame.width)),
          ).toBeLessThanOrEqual(2);
          expect(Math.abs(box.y - frame.y)).toBeLessThanOrEqual(2);
          await expect(remove).toHaveCSS('color', red);
          await expect(remove.locator('svg path')).toHaveAttribute(
            'd',
            'M7 12h10',
          );
          if (touch) {
            expect(await opacity(remove)).toBe('1');
          } else {
            await page.mouse.move(0, 0);
            await expect.poll(() => opacity(remove)).toBe('0');
            await figure.hover();
            await expect.poll(() => opacity(remove)).toBe('1');
            // Keyboard: focus makes it visible with a visible focus ring.
            await page.mouse.move(0, 0);
            await picker(page)
              .getByRole('button', { name: /Foto aufnehmen/u })
              .focus();
            await page.keyboard.press('Tab');
            await expect(remove).toBeFocused();
            await expect.poll(() => opacity(remove)).toBe('1');
            await expect(remove.locator('svg')).toHaveCSS(
              'outline-style',
              'solid',
            );
            await figure.hover();
          }
          await page.screenshot({
            path: test
              .info()
              .outputPath(
                `picker-remove-${touch ? 'touch' : 'pointer'}-${width}-${scheme}.png`,
              ),
          });

          // Draft previews in the composer: same button on each thumbnail.
          await picker(page)
            .getByRole('button', { name: 'Übernehmen' })
            .click();
          await expect(picker(page)).toBeHidden();
          await expect(strip(page).locator('img')).toHaveCount(2);
          const item = strip(page).getByRole('listitem').first();
          const draftRemove = item.getByRole('button', {
            name: 'Bild entfernen',
          });
          const thumb = (await item
            .getByRole('button', { name: /Auswahl öffnen/u })
            .boundingBox())!;
          const target = (await draftRemove.boundingBox())!;
          const symbol = (await draftRemove.locator('svg').boundingBox())!;
          expect(target.width).toBeGreaterThanOrEqual(44);
          expect(target.height).toBeGreaterThanOrEqual(44);
          expect(
            Math.abs(symbol.x + symbol.width / 2 - (thumb.x + thumb.width)),
          ).toBeLessThanOrEqual(12);
          expect(
            Math.abs(symbol.y + symbol.height / 2 - thumb.y),
          ).toBeLessThanOrEqual(12);
          await expect(draftRemove).toHaveCSS('color', red);
          if (touch) expect(await opacity(draftRemove)).toBe('1');
          else {
            await page.mouse.move(0, 0);
            await expect.poll(() => opacity(draftRemove)).toBe('0');
            await item.hover();
            await expect.poll(() => opacity(draftRemove)).toBe('1');
          }
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          await composer(page).screenshot({
            path: test
              .info()
              .outputPath(
                `draft-remove-${touch ? 'touch' : 'pointer'}-${width}-${scheme}.png`,
              ),
          });
          if (touch) await draftRemove.tap();
          else await draftRemove.click();
          await expect(strip(page).locator('img')).toHaveCount(1);
          await expect(composer(page)).not.toContainText(
            /entfernt|Auswahl bleibt/u,
          );
        });
  });

test('detached upload survives stream view destruction and unrelated writes; late success preserves the newer composer', async ({
  page,
}) => {
  const mock = await mockImages(page);
  await page.goto('/');
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /^Einkauf/u })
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
  // #286 AC6: no global status; the placeholder belongs to its stream.
  await expect(page.getByRole('region', { name: 'Bildvorgänge' })).toHaveCount(
    0,
  );
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /^Garten/u })
    .click();
  await expect(placeholder(page)).toHaveCount(0);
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
  await expect(placeholder(page)).toHaveCount(0);
  // Back waits for open drafts; the newer draft is discarded deliberately.
  await composer(page).getByRole('button', { name: 'Eingabe löschen' }).click();
  await composer(page).getByRole('textbox').press('Escape');
  await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /^Einkauf/u })
    .click();
  await expect(
    page.locator('li[data-entry-id]', { hasText: 'Altes Foto' }),
  ).toBeVisible();
  await expect(placeholder(page)).toHaveCount(0);
});

/**
 * #286 review P2: after a confirmed create the entry list reloads before the
 * image index; the new row must not show beside its placeholder meanwhile.
 * Every DOM mutation batch and every frame is checked, with a slow index.
 */
for (const indexFails of [false, true])
  test(`a confirmed image create swaps placeholder and row in one step (slow image index${indexFails ? ', failing' : ''})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    const mock = await mockImages(page, {
      entries: [
        {
          entryId: 'old',
          streamId: 'home',
          type: 'item',
          createdAt: '2030-01-01T00:00:00Z',
          content: { text: 'Markt', checked: false },
        },
      ],
    });
    await page.goto('/');
    await page
      .getByRole('list', { name: 'Streams' })
      .getByRole('button', { name: /^Einkauf/u })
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
    await expect(picker(page).locator('figure')).toHaveCount(1);
    await picker(page).getByRole('button', { name: 'Übernehmen' }).click();
    // Same text as an older entry: only the new one may wait.
    await composer(page).getByRole('textbox').fill('Markt');
    mock.blockCommit();
    await composer(page)
      .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
      .click();
    await expect(placeholder(page)).toBeVisible();
    await expect.poll(() => mock.creates.length).toBe(1);
    let releaseIndex = () => {};
    const indexGate = new Promise<void>((resolve) => {
      releaseIndex = resolve;
    });
    let reloaded = false;
    let indexReads = 0;
    const at = (pattern: RegExp) => (url: URL) => pattern.test(url.pathname);
    await page.route(
      at(/^\/v1\/streams\/home\/(scoped-)?entries$/u),
      async (route) => {
        await route.fallback();
        reloaded = true;
      },
    );
    await page.route(at(/^\/v1\/streams\/home\/images$/u), async (route) => {
      if (reloaded) indexReads++;
      await indexGate;
      if (indexFails) await route.fulfill({ status: 503, json: {} });
      else await route.fallback();
    });
    await page.evaluate(() => {
      const state = window as unknown as { both: number };
      state.both = 0;
      const check = () => {
        const rows = document.querySelectorAll(
          '.stream-scroll li[data-entry-id]',
        ).length;
        if (document.querySelector('[data-image-placeholder]') && rows > 1)
          state.both++;
      };
      new MutationObserver(check).observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
      });
      const frame = () => {
        check();
        requestAnimationFrame(frame);
      };
      frame();
    });
    mock.releaseCommit();
    // The entry list has reloaded (2 entries); its index read waits.
    await expect.poll(() => indexReads).toBeGreaterThan(0);
    await expect(placeholder(page)).toBeVisible();
    await expect(
      page.locator('.stream-scroll li[data-entry-id="old"]'),
    ).toBeVisible();
    releaseIndex();
    await expect(placeholder(page)).toHaveCount(0);
    const rows = page.locator('.stream-scroll li[data-entry-id]', {
      hasText: 'Markt',
    });
    await expect(rows).toHaveCount(2);
    if (!indexFails)
      await expect(rows.last().locator('.thumbnail img')).toHaveCount(1);
    expect(
      await page.evaluate(() => (window as unknown as { both: number }).both),
    ).toBe(0);
  });

/** Three images of different aspect ratios on one entry. */
async function seeded(page: Page) {
  const images = [
    { w: 160, h: 90, color: '#967c5a' },
    { w: 90, h: 160, color: '#5a7c96' },
    { w: 120, h: 120, color: '#7c965a' },
  ];
  return mockImages(page, {
    entries: [
      {
        entryId: 'photos',
        streamId: 'home',
        type: 'item',
        createdAt: '2030-01-01T00:00:00Z',
        content: {
          text: 'Urlaubsfotos 4,50 €',
          checked: false,
          price: { amountMinor: 450, currency: 'EUR' },
        },
      },
      {
        entryId: 'other',
        streamId: 'home',
        type: 'item',
        createdAt: '2030-01-01T00:00:00Z',
        content: { text: 'Brot', checked: false },
      },
    ],
    images: await Promise.all(
      images.map(async ({ w, h, color }) => ({
        entryId: 'photos',
        buffer: await image(w, h, color),
        w,
        h,
      })),
    ),
  });
}
const viewer = (page: Page) =>
  page.getByRole('dialog', { name: 'Bildansicht' });
const thumbnails = (page: Page) =>
  page.locator('li[data-entry-id="photos"] .thumbnail');
async function openStream(page: Page) {
  await page.goto('/');
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: /^Einkauf/u })
    .click();
  await expect(thumbnails(page)).toHaveCount(3);
}
/** Real touch input (CDP), not mouse emulation. */
async function touch(
  page: Page,
  points: readonly (readonly [number, number])[],
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const [first, ...rest] = points;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: first![0], y: first![1] }],
  });
  for (const [x, y] of rest)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y }],
    });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  await cdp.detach();
}

test.describe('#286 touch', () => {
  test.use({ hasTouch: true });
  for (const width of [320, 390, 1200])
    for (const scheme of ['light', 'dark'] as const)
      test(`viewer pages by halves, swipe and arrows at a fixed size ${width} ${scheme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: scheme });
        await seeded(page);
        await openStream(page);
        await thumbnails(page).first().click();
        await expect(viewer(page)).toBeVisible();
        const position = viewer(page).locator('.position');
        await expect(position).toHaveText('Bild 1 von 3');
        await expect(position).toHaveAttribute('aria-live', 'polite');
        // #286 AC9: an × icon like the other dialogs; AC8: no paging footer.
        const close = viewer(page).getByRole('button', {
          name: 'Bildansicht schließen',
        });
        await expect(close.locator('svg')).toHaveCount(1);
        await expect(viewer(page).locator('footer')).not.toContainText(
          'Nächstes Bild',
        );
        await expect(viewer(page).locator('.slide img').first()).toBeVisible();
        const size = await viewer(page).boundingBox();
        const track = viewer(page).locator('.track');
        expect(
          await track.evaluate(
            (element) => getComputedStyle(element).transitionDuration,
          ),
        ).toBe('0.28s');
        await shot(page, `viewer-${width}-${scheme}`);
        // Tap on the right half (real touch) pages forward with a slide.
        const stage = await viewer(page)
          .getByTestId('image-stage')
          .boundingBox();
        const midY = stage!.y + stage!.height / 2;
        const transforms: string[] = [];
        await page.exposeFunction('recordTransform', (value: string) =>
          transforms.push(value),
        );
        await track.evaluate((element) => {
          const record = () =>
            (
              window as unknown as { recordTransform(v: string): void }
            ).recordTransform(getComputedStyle(element).transform);
          element.addEventListener('transitionstart', record);
          element.addEventListener('transitionend', record);
        });
        await touch(page, [[stage!.x + stage!.width * 0.8, midY]]);
        await expect(position).toHaveText('Bild 2 von 3');
        await expect.poll(() => transforms.length).toBe(2);
        await expect(
          viewer(page).locator('.slide[data-slide="1"] img'),
        ).toBeVisible();
        expect((await viewer(page).boundingBox())!).toEqual(size);
        await shot(page, `viewer-portrait-${width}-${scheme}`);
        // Swipe left (next) and right (previous) with real touch moves.
        const from = stage!.x + stage!.width * 0.7;
        const to = stage!.x + stage!.width * 0.2;
        await touch(page, [
          [from, midY],
          [(from + to) / 2, midY + 2],
          [to, midY + 4],
        ]);
        await expect(position).toHaveText('Bild 3 von 3');
        expect((await viewer(page).boundingBox())!).toEqual(size);
        await touch(page, [
          [to, midY],
          [(from + to) / 2, midY],
          [from, midY],
        ]);
        await expect(position).toHaveText('Bild 2 von 3');
        // Left half goes back; it stops at the first image.
        await touch(page, [[stage!.x + stage!.width * 0.2, midY]]);
        await expect(position).toHaveText('Bild 1 von 3');
        await touch(page, [[stage!.x + stage!.width * 0.2, midY]]);
        await expect(position).toHaveText('Bild 1 von 3');
        // Keyboard arrows.
        await page.keyboard.press('ArrowRight');
        await expect(position).toHaveText('Bild 2 von 3');
        await page.keyboard.press('ArrowLeft');
        await expect(position).toHaveText('Bild 1 von 3');
        await close.click();
        await expect(viewer(page)).toBeHidden();
      });

  test('#286 viewer slides without animation for reduced motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seeded(page);
    await openStream(page);
    await thumbnails(page).nth(1).click();
    const position = viewer(page).locator('.position');
    await expect(position).toHaveText('Bild 2 von 3');
    const track = viewer(page).locator('.track');
    expect(
      await track.evaluate(
        (element) => getComputedStyle(element).transitionDuration,
      ),
    ).toBe('0s');
    await viewer(page).getByRole('button', { name: 'Nächstes Bild' }).click();
    await expect(position).toHaveText('Bild 3 von 3');
    expect(
      await track.evaluate((element) => element.getAnimations().length),
    ).toBe(0);
  });

  test('selection mode: touch taps on images, chips and text only toggle the row', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await seeded(page);
    await openStream(page);
    const row = page.locator('li[data-entry-id="photos"]');
    // Long-press on the text starts selection (real touch).
    const text = await row.locator('.entry-text').boundingBox();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: text!.x + 10, y: text!.y + 10 }],
    });
    await page.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await cdp.detach();
    await expect(row).toHaveClass(/selected/u);
    for (const target of [
      row.locator('.thumbnail').first(),
      row.locator('.price-chip'),
      row.locator('.entry-text'),
      row.locator('.thumbnail').nth(2),
    ]) {
      const selected = await row.evaluate((element) =>
        element.classList.contains('selected'),
      );
      const box = await target.boundingBox();
      await touch(page, [[box!.x + box!.width / 2, box!.y + box!.height / 2]]);
      if (selected) await expect(row).not.toHaveClass(/selected/u);
      else await expect(row).toHaveClass(/selected/u);
      await expect(viewer(page)).toHaveCount(0);
      await expect(page.locator('dialog.edit-dialog')).not.toHaveAttribute(
        'open',
        '',
      );
    }
  });
});

/** #321 part B 6: free-area tap opens the edit dialog; own-action children keep theirs. */
test.describe('free-area tap opens the edit dialog (#321 part B 6)', () => {
  async function seededOne(page: Page) {
    return mockImages(page, {
      entries: [
        {
          entryId: 'photo',
          streamId: 'home',
          type: 'item',
          createdAt: '2030-01-01T00:00:00Z',
          content: {
            text: 'Urlaub https://a.example https://b.example',
            checked: false,
          },
        },
      ],
      images: [{ entryId: 'photo', buffer: await image(), w: 160, h: 90 }],
    });
  }
  const editDialog = (page: Page) =>
    page.getByRole('dialog', { name: 'Eintrag bearbeiten' });
  async function open2(page: Page) {
    await page.goto('/');
    await page
      .getByRole('list', { name: 'Streams' })
      .getByRole('button', { name: /^Einkauf/u })
      .click();
    await expect(page.locator('.thumbnail')).toHaveCount(1);
  }

  test('click on the empty grid cell opens the edit dialog', async ({
    page,
  }) => {
    await seededOne(page);
    await open2(page);
    const row = page.locator('li[data-entry-id="photo"]');
    const grid = row.locator('.images .grid');
    const box = (await grid.boundingBox())!;
    // 2-column grid, one image: the right half of row 1 is the empty cell.
    await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
    await expect(editDialog(page)).toBeVisible();
    await editDialog(page)
      .getByRole('button', { name: 'Abbrechen', exact: true })
      .click();
  });

  test('click on the thumbnail opens the viewer, not the edit dialog', async ({
    page,
  }) => {
    await seededOne(page);
    await open2(page);
    const row = page.locator('li[data-entry-id="photo"]');
    await row.locator('.thumbnail').click();
    await expect(viewer(page)).toBeVisible();
    await expect(editDialog(page)).toBeHidden();
    await expect(
      viewer(page).getByRole('button', { name: 'Bild entfernen' }),
    ).toHaveCount(0);
  });

  test('click on the checkbox toggles it without opening a dialog', async ({
    page,
  }) => {
    await seededOne(page);
    await open2(page);
    const row = page.locator('li[data-entry-id="photo"]');
    const checkbox = row.locator('input[type=checkbox]');
    await expect(checkbox).toBeEnabled();
    await checkbox.click();
    // The click reached the checkbox (not `lineTap`): no edit dialog opened.
    await expect(editDialog(page)).toBeHidden();
  });

  test('click on a link opens no dialog', async ({ page }) => {
    await seededOne(page);
    await open2(page);
    const row = page.locator('li[data-entry-id="photo"]');
    const link = row.locator('a.entry-link').first();
    await expect(link).toHaveCount(1);
    await link.click({ modifiers: ['Control'] });
    await expect(editDialog(page)).toBeHidden();
  });

  test('selection mode: a free-area tap selects the row, no dialog', async ({
    page,
  }) => {
    await seededOne(page);
    await open2(page);
    const row = page.locator('li[data-entry-id="photo"]');
    // Enter selection via the row menu (long-press isn't simulated here).
    await row.getByRole('button', { name: /^Menü für/u }).click();
    await page
      .getByRole('group', { name: 'Eintragsaktionen' })
      .getByRole('button', { name: 'Auswählen', exact: true })
      .click();
    await expect(row).toHaveClass(/selected/u);
    const grid = row.locator('.images .grid');
    const box = (await grid.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
    await expect(row).not.toHaveClass(/selected/u);
    await expect(editDialog(page)).toBeHidden();
  });
});

// #297: a touch laptop has a mouse as its primary pointer (`hover: hover`)
// and a touchscreen beside it (`any-pointer: coarse`). Chromium can only
// report that through Blink settings; `hasTouch` alone emulates a phone.
const TOUCH_LAPTOP =
  '--blink-settings=availablePointerTypes=6,primaryPointerType=4,availableHoverTypes=2,primaryHoverType=2';
for (const device of [
  { name: 'mouse only', args: [], hasTouch: false, always: false },
  { name: 'touch screen', args: [], hasTouch: true, always: true },
  { name: 'touch laptop', args: [TOUCH_LAPTOP], hasTouch: false, always: true },
])
  test(`#297: the remove button on a preview, ${device.name}`, async ({
    playwright,
  }) => {
    const use = test.info().project.use;
    const browser = await playwright.chromium.launch({
      ...use.launchOptions,
      args: device.args,
    });
    try {
      const context = await browser.newContext({
        baseURL: use.baseURL!,
        locale: 'de-DE',
        serviceWorkers: 'block',
        hasTouch: device.hasTouch,
      });
      const page = await context.newPage();
      await mockImages(page);
      await page.goto('/');
      await page
        .getByRole('list', { name: 'Streams' })
        .getByRole('button', { name: /^Einkauf/u })
        .click();
      await open(page);
      await picker(page)
        .locator('input:not([capture])')
        .setInputFiles({
          name: 'a.png',
          mimeType: 'image/png',
          buffer: await image(),
        });
      await expect(picker(page).locator('figure')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(picker(page)).toBeHidden();
      await page.mouse.move(0, 0);
      const remove = strip(page).getByRole('button', {
        name: 'Bild entfernen',
      });
      await expect(remove).toHaveAccessibleDescription('Bild 1 von 1');
      await expect(remove).toHaveCSS('opacity', device.always ? '1' : '0');
      if (!device.always) {
        await strip(page).getByRole('listitem').hover();
        await expect(remove).toHaveCSS('opacity', '1');
        await page.mouse.move(0, 0);
        await expect(remove).toHaveCSS('opacity', '0');
        await remove.focus();
        await expect(remove).toHaveCSS('opacity', '1');
      }
    } finally {
      await browser.close();
    }
  });
