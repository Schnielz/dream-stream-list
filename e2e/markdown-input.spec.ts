import { expect, test, type Locator, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #386: the live formatting layer behind the composer and the edit dialog
 * covers the native textarea glyph for glyph. UI against mocked API answers.
 */

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 360, height: 780 },
  locale: 'de-DE',
});

const TEXT = [
  '*Fett* und **auch fett**, _kursiv_, ~durch~, `code 2*3` und normaler Text, der umbricht',
  '- [Rezept](https://example.com/kuchen) mit langem Ziel',
  '1. Donaudampfschifffahrtsgesellschaftskapitänsmützenhalterungsbeauftragtenvertretung',
  '🎉👨‍👩‍👧 *Party 🎈* _quer 😀_ AVATAR Tafel   ',
  '',
].join('\n');

async function setup(page: Page) {
  const entries = [
    {
      entryId: 'e',
      streamId: 's',
      type: 'item',
      createdAt: '2026-10-20T08:00:00Z',
      content: { text: TEXT.trimEnd(), checked: false },
    },
  ];
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        accountId: 'a',
        defaultStreamId: 's',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      },
    }),
  );
  await page.route('**/v1/streams', (route) =>
    route.fulfill({
      json: {
        streams: [
          { streamId: 's', role: 'owner', revision: '0', orderRevision: '0' },
        ],
      },
    }),
  );
  await page.route('**/v1/streams/s/entries', (route) =>
    route.fulfill({
      json: {
        precondition: 'p1',
        revision: '1',
        orderRevision: '1',
        order: ['e'],
        entries,
      },
    }),
  );
  await page.goto('/');
  await openOnlyStream(page);
  await expect(page.locator('li[data-entry-id="e"]')).toBeVisible();
}

/** Share of pixels that visibly differ between two screenshots. */
async function difference(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(
    async (urls) => {
      const [x, y] = await Promise.all(
        urls.map(async (url) => {
          const image = new Image();
          image.src = url;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      let differing = 0;
      for (let i = 0; i < x!.length; i += 4)
        if (Math.abs(x![i]! - y![i]!) > 96) differing++;
      return differing / (x!.length / 4);
    },
    [a, b].map((png) => `data:image/png;base64,${png.toString('base64')}`),
  );
}

/**
 * The same glyphs from the field and from the layer. A few antialiasing
 * pixels may differ where the layer splits a text run; a moved glyph differs
 * by far more (checked with a 0.3px letter spacing as control).
 */
async function expectCovered(page: Page, field: Locator) {
  await field.evaluate((element: HTMLTextAreaElement) => {
    element.spellcheck = false;
    element.blur();
  });
  const box = (await field.boundingBox())!;
  const shot = async (css: string) => {
    const style = await page.addStyleTag({ content: css });
    const png = await page.screenshot({ clip: box, animations: 'disabled' });
    await style.evaluate((element: Element) => element.remove());
    return png;
  };
  const plain = `.md-overlay [data-t] { color: var(--ink) !important;
    opacity: 1 !important; text-shadow: none !important;
    text-decoration: none !important; background: none !important;
    font-style: normal !important }`;
  const native = await shot(
    `textarea.md-field.md-field { -webkit-text-fill-color: currentColor }
     .md-overlay { visibility: hidden }`,
  );
  const covered = await difference(page, native, await shot(plain));
  const moved = `${plain} .md-overlay [data-t] { letter-spacing: 0.3px }`;
  const control = await difference(page, native, await shot(moved));
  expect(control).toBeGreaterThan(0.01);
  expect(covered).toBeLessThan(control / 8);
}

/** Line boxes of the layer: same height, no format moves a glyph. */
async function measure(field: Locator) {
  // The layer follows a resize with the next frame.
  await field.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  return field.evaluate((element: HTMLTextAreaElement) => {
    const overlay = element.previousElementSibling as HTMLElement;
    const paper = overlay.firstElementChild as HTMLElement;
    const spans = [...paper.querySelectorAll('[data-t]')];
    const boxes = () =>
      spans.map((span) =>
        [...span.getClientRects()].map((r) => [r.x, r.y, r.width]),
      );
    const styled = boxes();
    const off = document.createElement('style');
    off.textContent = `.md-overlay [data-t] { font-style: normal !important;
      text-shadow: none !important; text-decoration: none !important }`;
    document.head.append(off);
    const unstyled = boxes();
    off.remove();
    const a = element.getBoundingClientRect();
    const b = overlay.getBoundingClientRect();
    return {
      styled,
      unstyled,
      heights: [paper.offsetHeight, element.scrollHeight],
      widths: [b.width, element.clientWidth],
      inset: [b.x - a.x, b.y - a.y, element.clientLeft, element.clientTop],
      offset: new DOMMatrix(getComputedStyle(paper).transform).m42,
      scrollTop: element.scrollTop,
    };
  });
}

async function expectAligned(field: Locator) {
  const m = await measure(field);
  expect(m.styled).toEqual(m.unstyled);
  expect(m.heights[0]).toBe(m.heights[1]);
  expect(m.widths[0]).toBe(m.widths[1]);
  expect(m.inset[0]).toBeCloseTo(m.inset[2]!, 1);
  expect(m.inset[1]).toBeCloseTo(m.inset[3]!, 1);
  expect(m.offset).toBeCloseTo(-m.scrollTop, 0);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`composer and edit dialog overlay (${colorScheme}, #386)`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    await setup(page);

    const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
    await expect(composer).not.toHaveAttribute('aria-busy', 'true');
    await composer.fill(TEXT);
    // The composer scrolls beyond its maximum height.
    await expect
      .poll(() => composer.evaluate((e) => e.scrollHeight > e.clientHeight))
      .toBe(true);
    await expectAligned(composer);
    await expectCovered(page, composer);
    await composer.evaluate((e) => (e.scrollTop = 0));
    await expectAligned(composer);
    await expectCovered(page, composer);
    await page.screenshot({ path: info.outputPath(`${colorScheme}-c.png`) });
    await composer.fill('');
    await expect(page.locator('.composer-input .md-overlay')).toHaveCount(1);
    await composer.blur();

    await page.locator('li[data-entry-id="e"] .entry-text').click();
    const editor = page.getByRole('textbox', { name: 'Text bearbeiten' });
    await editor.fill(TEXT);
    await editor.evaluate((e: HTMLTextAreaElement) => {
      e.style.height = `${e.scrollHeight + e.offsetHeight - e.clientHeight}px`;
    });
    await expectAligned(editor);
    await expectCovered(page, editor);
    await editor.focus();
    await editor.evaluate((e: HTMLTextAreaElement) =>
      e.setSelectionRange(2, 60),
    );
    await page.screenshot({ path: info.outputPath(`${colorScheme}-e.png`) });
  });
}

/** A real paste event with HTML on the clipboard. */
async function paste(field: Locator, html: string) {
  await field.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData('text/html', value);
    element.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, html);
}

test('formatted paste and list Enter in Chromium (#386)', async ({ page }) => {
  await setup(page);
  const composer = page.getByRole('textbox', { name: 'Neuer Eintrag' });
  await expect(composer).not.toHaveAttribute('aria-busy', 'true');
  await composer.tap();

  await paste(composer, '<ul><li><b>eins</b></li><li>zwei</li></ul>');
  await expect(composer).toHaveValue('- *eins*\n- zwei');
  // Native undo takes the whole paste back.
  await composer.press('Control+z');
  await expect(composer).toHaveValue('');

  await composer.pressSequentially('1. a');
  await composer.press('Enter');
  await composer.pressSequentially('b');
  await composer.press('Enter');
  await expect(composer).toHaveValue('1. a\n2. b\n3. ');
  await composer.press('Enter');
  await expect(composer).toHaveValue('1. a\n2. b\n');
  await expect(composer).toBeFocused();

  // maxlength holds for converted pastes too.
  await composer.fill('');
  await composer.focus();
  await paste(composer, `<b>${'wort '.repeat(500)}</b>`);
  await expect
    .poll(() => composer.evaluate((e: HTMLTextAreaElement) => e.value.length))
    .toBe(2000);
});
