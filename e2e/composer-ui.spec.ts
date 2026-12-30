import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { ACCENT_COLORS } from '../apps/web/src/app/accent.js';
import { longPress, mockStreams, openStream } from './followup-mock.js';
import { composerAction } from './helpers/composer.js';

const shots = process.env['SHOTS_DIR'] ?? '.t/composer-ui-shots';
async function open(page: Page) {
  const api = await mockStreams(page, { fillerRows: 35 });
  await page.goto('/');
  await openStream(page, 'Garten');
  return api;
}
async function scrollUp(page: Page) {
  await page.locator('.stream-scroll').evaluate((el) => {
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll'));
  });
  await expect(
    page.getByRole('button', { name: 'Zum neuesten Eintrag' }),
  ).toBeVisible();
}

for (const mode of ['light', 'dark'] as const) {
  for (const width of [320, 390, 1200]) {
    test(`composer UI geometry and all six accents ${mode} ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 850 });
      await page.emulateMedia({ colorScheme: mode, reducedMotion: 'reduce' });
      await open(page);
      // Open and close the account menu once (#271: the cross-tab accent
      // listener lives for the whole app, the picker is in the settings).
      // #420: phones have it in the overview only.
      if (width > 600) {
        await page
          .getByRole('button', { name: 'Konto öffnen', exact: true })
          .click();
        await page
          .getByRole('button', { name: 'Konto schließen', exact: true })
          .click();
      }
      const input = page.getByRole('textbox', {
        name: 'Neuer Eintrag',
        exact: true,
      });
      const clear = page.getByRole('button', { name: 'Eingabe löschen' });
      const jump = page.getByRole('button', { name: 'Zum neuesten Eintrag' });
      await input.fill(
        'Mehrzeilige Eingabe mit längerem Text\nZweite Zeile\nDritte Zeile\nVierte Zeile',
      );
      await scrollUp(page);
      for (const accent of ACCENT_COLORS) {
        // Exercise the real cross-tab palette application without repeatedly
        // opening the account panel (five activations open the Easter egg).
        await page.evaluate((id) => {
          localStorage.setItem('dsl.accent.v1', id);
          window.dispatchEvent(
            new StorageEvent('storage', { key: 'dsl.accent.v1', newValue: id }),
          );
        }, accent.id);
        await expect
          .poll(() =>
            page.evaluate(() =>
              getComputedStyle(document.documentElement)
                .getPropertyValue('--accent-hue')
                .trim(),
            ),
          )
          .toBe(String(accent.hue));
        await expect
          .poll(() =>
            page.evaluate(() => {
              const box = (s: string) =>
                document.querySelector(s)!.getBoundingClientRect();
              const zone = box('.composer-zone');
              const field = box('.composer-input textarea');
              const clear = box('.composer-clear');
              const send = box('.composer-add');
              const jump = box('.jump-bottom');
              return (
                Math.abs(zone.top - jump.bottom - 8) <= 1 &&
                jump.width >= 44 &&
                jump.height >= 44 &&
                clear.width >= 44 &&
                clear.height >= 44 &&
                field.right <= clear.left &&
                clear.right <= send.left &&
                jump.bottom < field.top &&
                jump.top >= box('.stream-scroll').top
              );
            }),
          )
          .toBe(true);
        const contrast = await jump.evaluate((el) => {
          const style = getComputedStyle(el);
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const ctx = canvas.getContext('2d')!;
          const rgba = (color: string) => {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            return Array.from(ctx.getImageData(0, 0, 1, 1).data);
          };
          const lum = (c: number[]) =>
            c
              .slice(0, 3)
              .map((v) => {
                const x = v / 255;
                return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
              })
              .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
          const bg = rgba(style.backgroundColor);
          const ratio = (color: string) => {
            const a = lum(rgba(color));
            const b = lum(bg);
            return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          };
          return {
            alpha: bg[3],
            icon: ratio(style.color),
            frame: ratio(style.borderTopColor),
          };
        });
        expect(contrast.alpha).toBe(255);
        expect(contrast.icon).toBeGreaterThanOrEqual(3);
        expect(contrast.frame).toBeGreaterThanOrEqual(3);
      }
      expect((await jump.textContent())?.trim()).toBe('');
      await expect(jump).toHaveAttribute('title', 'Zum neuesten Eintrag');
      await clear.focus();
      await expect(clear).toBeFocused();
      await clear.press('Enter');
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('');
      await expect(clear).toHaveCount(0);
      await input.fill(
        'Mehrzeilig\nLanger Text im schmalen Feld\nDritte Zeile',
      );
      await scrollUp(page);
      mkdirSync(shots, { recursive: true });
      await page.screenshot({
        path: `${shots}/${mode}-${width}-multiline.png`,
      });
      await jump.focus();
      await jump.press('Enter');
      await expect(jump).toHaveCount(0);
      await expect
        .poll(() =>
          page
            .locator('.stream-scroll')
            .evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
        )
        .toBeLessThanOrEqual(2);
    });
  }
}

for (const mode of ['light', 'dark'] as const) {
  for (const width of [320, 390]) {
    test(`composer shifted visual viewport with focused multiline input ${mode} ${width} (emulated)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: mode });
      await page.addInitScript(() => {
        Object.defineProperty(window, 'visualViewport', {
          configurable: true,
          value: Object.assign(new EventTarget(), {
            height: 800,
            offsetTop: 0,
          }),
        });
      });
      await open(page);
      const input = page.getByRole('textbox', {
        name: 'Neuer Eintrag',
        exact: true,
      });
      await input.fill(
        'Mehrere Zeilen\nLanger Text im schmalen Feld\nDritte Zeile\nVierte Zeile',
      );
      await scrollUp(page);
      await page.evaluate(() => {
        const viewport = window.visualViewport! as VisualViewport & {
          height: number;
          offsetTop: number;
        };
        viewport.height = 370;
        viewport.offsetTop = 42;
        viewport.dispatchEvent(new Event('resize'));
        viewport.dispatchEvent(new Event('scroll'));
      });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const rect = (selector: string) =>
              document.querySelector(selector)!.getBoundingClientRect();
            const field = rect('.composer-input');
            const jump = document
              .querySelector('.jump-bottom')
              ?.getBoundingClientRect();
            return (
              Math.round(rect('main').top) === 42 &&
              Math.round(rect('main').height) === 370 &&
              field.top >= 42 &&
              field.bottom <= 412 &&
              (!jump ||
                (Math.abs(rect('.composer-zone').top - jump.bottom - 8) <= 1 &&
                  jump.top >= Math.max(42, rect('.stream-scroll').top)))
            );
          }),
        )
        .toBe(true);
      await expect(input).toBeFocused();
      await expect(
        page.getByRole('button', { name: 'Eingabe löschen' }),
      ).toBeVisible();
      mkdirSync(shots, { recursive: true });
      await page.screenshot({
        path: `${shots}/${mode}-${width}-shifted-viewport.png`,
      });
    });
  }
}

test.describe('composer touch focus (not a native IME proof)', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  test('tapping inline clear never blurs the textarea and header back only blurs', async ({
    page,
  }) => {
    const { mutations } = await open(page);
    const input = page.getByRole('textbox', {
      name: 'Neuer Eintrag',
      exact: true,
    });
    await input.tap();
    await input.fill('Touch draft');
    await input.evaluate((el) => {
      el.dataset['blurs'] = '0';
      el.addEventListener('blur', () => {
        el.dataset['blurs'] = String(Number(el.dataset['blurs']) + 1);
      });
    });
    await page.getByRole('button', { name: 'Eingabe löschen' }).tap();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    await expect(input).toHaveAttribute('data-blurs', '0');
    await input.fill('Retained touch draft');
    await page.getByRole('button', { name: 'Zurück zur Streamliste' }).tap();
    await expect(input).not.toBeFocused();
    await expect(input).toHaveValue('Retained touch draft');
    await expect(page.locator('.stream-title')).toHaveText('Garten');
    expect(mutations).toEqual([]);
  });
});

test('composer clear, Escape and header back preserve draft intent without writes', async ({
  page,
}) => {
  const { mutations } = await open(page);
  const input = page.getByRole('textbox', {
    name: 'Neuer Eintrag',
    exact: true,
  });
  const clear = page.getByRole('button', { name: 'Eingabe löschen' });
  const back = page.getByRole('button', { name: 'Zurück zur Streamliste' });
  await input.fill('Morgen Einkauf 5 €');
  await input.press('Escape');
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue('Morgen Einkauf 5 €');
  await input.focus();
  await back.click();
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue('Morgen Einkauf 5 €');
  await expect(page.locator('.stream-title')).toHaveText('Garten');
  await back.click();
  await expect(page.locator('app-snackbar .snackbar')).toContainText(
    'Zurück erst möglich',
  );
  await clear.click();
  await expect(input).toBeFocused();
  await (await composerAction(page, 'Überschrift hinzufügen')).click();
  const heading = page.getByRole('textbox', { name: 'Neue Überschrift' });
  await heading.fill('   ');
  await clear.click();
  await expect(heading).toBeFocused();
  await expect(heading).toHaveValue('');
  await heading.fill('Titel');
  await heading.press('ControlOrMeta+A');
  await heading.press('Backspace');
  await expect(clear).toHaveCount(0);
  await heading.press('Escape');
  await back.click();
  await expect(page.getByRole('list', { name: 'Streams' })).toBeVisible();
  expect(mutations).toEqual([]);
});

test('composer browser back restores the traversed entry once, then honors search and draft locks', async ({
  page,
}) => {
  await open(page);
  await page.getByRole('button', { name: 'Suche öffnen' }).click();
  const input = page.getByRole('textbox', {
    name: 'Neuer Eintrag',
    exact: true,
  });
  await input.fill('Unversandt');
  // #374: the search layer pushes its history entry in an effect after the
  // click. Reading length, or going back, before that races the pushState.
  await expect
    .poll(() =>
      page.evaluate(
        () => (history.state as { dreamStream?: string } | null)?.dreamStream,
      ),
    )
    .toBe('layer');
  const length = await page.evaluate(() => history.length);
  for (let i = 0; i < 3; i++) {
    await input.focus();
    await page.evaluate(() => history.back());
    await expect(input).not.toBeFocused();
    await expect(input).toHaveValue('Unversandt');
    await expect
      .poll(() =>
        page.evaluate(
          () => (history.state as { dreamStream?: string } | null)?.dreamStream,
        ),
      )
      .toBe('layer');
    expect(await page.evaluate(() => history.length)).toBe(length);
    await expect(
      page.getByRole('button', { name: 'Suche schließen' }),
    ).toBeVisible();
  }
  await page.evaluate(() => history.back());
  await expect(
    page.getByRole('button', { name: 'Suche öffnen' }),
  ).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.locator('app-snackbar .snackbar')).toContainText(
    'Zurück erst möglich',
  );
  await expect(input).toHaveValue('Unversandt');
});

test('empty composer Back without layers reuses history without growth', async ({
  page,
}) => {
  await open(page);
  const input = page.getByRole('textbox', {
    name: 'Neuer Eintrag',
    exact: true,
  });
  const original = await page.evaluate(() => ({
    state: history.state as unknown,
    length: history.length,
  }));
  for (let i = 0; i < 3; i++) {
    await input.focus();
    await expect(input).toBeFocused();
    await page.evaluate(() => history.back());
    await expect(input).not.toBeFocused();
    await expect
      .poll(() => page.evaluate(() => history.state as unknown))
      .toEqual(original.state);
    expect(await page.evaluate(() => history.length)).toBe(original.length);
  }
  await page.evaluate(() => history.back());
  await expect(
    page.getByRole('list', { name: 'Streams', exact: true }),
  ).toBeVisible();
});

test('pending own search close keeps composer focus and subsequent selection Back accounting', async ({
  page,
}) => {
  await open(page);
  await longPress(page, 'mow');
  const selectionState = await page.evaluate(() => history.state as unknown);
  await page.getByRole('button', { name: 'Suche öffnen', exact: true }).click();
  // Wait until the search layer is rendered and its own entry is pushed;
  // reading history.length earlier races the layer's pushState (CI #255).
  await expect(
    page.getByRole('button', { name: 'Suche schließen', exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => history.state as unknown))
    .not.toEqual(selectionState);
  const length = await page.evaluate(() => history.length);
  // Both actions in one task: the real asynchronous history.back() cannot
  // deliver the search close's own popstate until the composer is focused.
  await page.evaluate(() => {
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Suche schließen"]')!
      .click();
    document
      .querySelector<HTMLTextAreaElement>('.composer-input textarea')!
      .focus();
  });
  const input = page.getByRole('textbox', {
    name: 'Neuer Eintrag',
    exact: true,
  });
  await expect
    .poll(() => page.evaluate(() => history.state as unknown))
    .toEqual(selectionState);
  await expect(input).toBeFocused();
  await page.evaluate(() => history.back());
  await expect(input).not.toBeFocused();
  await expect
    .poll(() => page.evaluate(() => history.state as unknown))
    .toEqual(selectionState);
  await expect(page.locator('.selection-bar')).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(length);
  await page.evaluate(() => history.back());
  await expect(page.locator('.selection-bar')).toHaveCount(0);
  await expect(page.locator('.stream-title')).toHaveText('Garten');
  await page.evaluate(() => history.back());
  await expect(
    page.getByRole('list', { name: 'Streams', exact: true }),
  ).toBeVisible();
});

for (const draft of ['', 'Unversandt']) {
  test(`composer forward at newest retained layer does not swallow back (${draft ? 'draft' : 'empty'})`, async ({
    page,
  }) => {
    await open(page);
    await page
      .getByRole('button', { name: 'Suche öffnen', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Suche schließen', exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (history.state as { dreamStream?: string } | null)?.dreamStream,
        ),
      )
      .toBe('stream');
    const input = page.getByRole('textbox', {
      name: 'Neuer Eintrag',
      exact: true,
    });
    await input.fill(draft);
    await input.focus();
    await expect(input).toBeFocused();
    const length = await page.evaluate(() => history.length);
    await page.evaluate(() => history.forward());
    await expect(input).not.toBeFocused();
    await expect(input).toHaveValue(draft);
    await expect
      .poll(() =>
        page.evaluate(
          () => (history.state as { dreamStream?: string } | null)?.dreamStream,
        ),
      )
      .toBe('layer');
    expect(await page.evaluate(() => history.length)).toBe(length);
    await page.evaluate(() => history.back());
    if (draft) {
      await expect(page.locator('app-snackbar .snackbar')).toContainText(
        'Zurück erst möglich',
      );
      await expect(input).toHaveValue(draft);
      await page.getByRole('button', { name: 'Eingabe löschen' }).click();
      await input.press('Escape');
      await page.evaluate(() => history.back());
    }
    await expect(
      page.getByRole('list', { name: 'Streams', exact: true }),
    ).toBeVisible();
  });
}

test('composer jump yields to snackbar and drag trash and follows selection and reduced viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await open(page);
  await longPress(page, 'mow');
  await scrollUp(page);
  const jump = page.getByRole('button', { name: 'Zum neuesten Eintrag' });
  const handle = page.locator('li[data-entry-id="mow"] .drag-handle');
  const start = (await handle.boundingBox())!;
  await page.mouse.move(start.x + 5, start.y + 5);
  await page.mouse.down();
  await page.mouse.move(start.x + 5, start.y + 35, { steps: 4 });
  await expect(page.locator('[data-trash]')).toBeVisible();
  await expect(jump).toHaveCount(0);
  await handle.dispatchEvent('pointercancel', { pointerId: 1, bubbles: true });
  await page.mouse.up();
  await expect(page.locator('[data-trash]')).toHaveCount(0);
  await scrollUp(page);
  await page.getByRole('button', { name: 'Auswahl löschen' }).click();
  await expect(page.locator('app-snackbar .snackbar')).toBeVisible();
  await expect(jump).toHaveCount(0);
  await page.getByRole('button', { name: 'Meldung schließen' }).click();
  await scrollUp(page);
  await page.setViewportSize({ width: 390, height: 440 });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const jump = document
          .querySelector('.jump-bottom')
          ?.getBoundingClientRect();
        return (
          !jump ||
          jump.top >=
            document.querySelector('.stream-scroll')!.getBoundingClientRect()
              .top
        );
      }),
    )
    .toBe(true);
});
