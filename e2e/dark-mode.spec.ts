import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { longPress } from './followup-mock.js';
import { closeSettings, openSettings } from './settings.js';
import { expandEditRow } from './helpers/edit-dialog.js';
import { openStreamEditor } from './helpers/stream-editor.js';
import { tokenColor } from './theme.js';
import {
  ACCENT_COLORS,
  BUBBLE_TONES,
  DARK_TONES,
  oklchToHex,
} from '../apps/web/src/app/accent.js';
import { openOnlyStream } from './helpers/open-only-stream.js';

const entry = (entryId: string, checked = false) => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-11-10T08:00:00Z',
  content: {
    text: `${entryId === 'own' ? 'Rezept https://example.org/rezept' : 'Einkauf ' + entryId}`,
    checked,
    price: { amountMinor: 1299, currency: 'EUR' },
    due: {
      date: entryId.startsWith('foreign') ? '2000-01-01' : '2099-12-31',
    },
  },
});
const entries = [
  {
    entryId: 'head',
    streamId: 's',
    type: 'heading',
    createdAt: '2026-11-10T08:00:00Z',
    content: { text: 'Wochenende' },
  },
  entry('own'),
  entry('foreign'),
  entry('done', true),
  entry('foreignDone', true),
];

async function mock(page: Page, signedIn = true) {
  await page.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/v1/auth/session')
      return route.fulfill(
        signedIn
          ? {
              json: {
                accountId: 'a',
                defaultStreamId: 's',
                authenticationGeneration: '1',
                sessionExpiresAt: '2030-01-01T00:00:00Z',
                username: 'nils',
              },
            }
          : { status: 401, json: {} },
      );
    if (path === '/v1/streams')
      return route.fulfill({
        json: {
          streams: [
            {
              streamId: 's',
              name: 'Einkauf',
              createdAt: '2026-11-01T00:00:00Z',
              role: 'owner',
              revision: '1',
              orderRevision: '1',
            },
          ],
        },
      });
    if (path === '/v1/sharing')
      return route.fulfill({
        json: {
          streams: [{ streamId: 's', ownerName: 'nils', members: ['Anna'] }],
        },
      });
    if (path.endsWith('/scoped-entries'))
      return route.fulfill({
        json: {
          precondition: 'p1',
          revision: '1',
          orderRevision: '1',
          order: entries.map((e) => e.entryId),
          entries,
          epoch: 'E1',
          orderPrecondition: 'O1',
          entryPreconditions: Object.fromEntries(
            entries.map((e) => [e.entryId, `T-${e.entryId}`]),
          ),
          creators: Object.fromEntries(
            entries.map((e) => [
              e.entryId,
              {
                self: !e.entryId.startsWith('foreign'),
                name: e.entryId.startsWith('foreign') ? 'Anna' : 'nils',
              },
            ]),
          ),
        },
      });
    if (path === '/v1/link-preview')
      return route.fulfill({
        json: {
          url: 'https://example.org/rezept',
          title: 'Gemüse aus dem Ofen',
          description: 'Ein einfaches Rezept für das Wochenende.',
          siteName: 'Beispielküche',
        },
      });
    if (path === '/v1/account/agent-tokens')
      return route.fulfill({ json: { agentTokens: [] } });
    return route.fulfill({
      status: 404,
      json: { error: { code: 'NOT_FOUND', message: 'Not found.' } },
    });
  });
}

async function openStream(page: Page) {
  await page.goto('/');
  await openOnlyStream(page);
  await expect(
    page.locator('li[data-entry-id="foreignDone"] .bubble'),
  ).toBeVisible();
  await expect(page.locator('.preview-title')).toHaveText(
    'Gemüse aus dem Ofen',
  );
}
async function shot(page: Page, name: string) {
  const dir = process.env['SHOTS_DIR'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}
async function noOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() =>
        [
          document.documentElement,
          document.body,
          document.querySelector('main')!,
          ...document.querySelectorAll(
            '.stream-scroll, .account-panel, dialog[open]',
          ),
        ]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.className),
      ),
    )
    .toEqual([]);
}

/** Chromium resolves CSS including light-dark/alpha/OKLCH. Canvas converts the
 * actual computed colours to sRGB, independently of our TS OKLab matrices. */
async function rendered(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const pixel = () => [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    const paint = (color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    };
    const luminance = (rgb: number[]) =>
      rgb
        .map((c) => {
          const v = c / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
    const ratio = (a: number[], b: number[]) =>
      (Math.max(luminance(a), luminance(b)) + 0.05) /
      (Math.min(luminance(a), luminance(b)) + 0.05);
    const background = (el: Element) => {
      const ancestors: Element[] = [];
      for (let p: Element | null = el; p; p = p.parentElement)
        ancestors.unshift(p);
      paint('#fff');
      for (const p of ancestors) paint(getComputedStyle(p).backgroundColor);
      return pixel();
    };
    const texts = [
      ...document.querySelectorAll(
        '.entry-text, .creator-name, .own-name, .due-badge, .price-chip, .link-text, .entry-link, .preview-title, .preview-description, .preview-site, .heading-content, .created-date, .filter-toggle, .input-hint, .account-panel label, .account-panel legend, .account-panel strong, .account-panel button, .auth-form label, .auth-form button:not(:disabled), .details-content, .details-content dt, .details-edit:not(:disabled), .composer-add:not(:disabled), .snippet, mark, .snackbar, .snackbar button, .selection-bar strong, .selection-bar button:not(:disabled), dialog[open] label, dialog[open] legend, dialog[open] .hint, dialog[open] .warning, dialog[open] .status, .share-waiting, .trash-drop, .offline-banner, app-share-view .field, app-share-view legend, app-share-view .name, app-share-view .result',
      ),
    ]
      .filter(
        (el) =>
          el.getClientRects().length &&
          getComputedStyle(el).visibility !== 'hidden',
      )
      .map((el) => {
        const bg = background(el);
        paint(getComputedStyle(el).color);
        return { name: el.className || el.tagName, ratio: ratio(bg, pixel()) };
      });
    const controls = [
      ...document.querySelectorAll(
        '.check-ring, .check-tick, .composer-input, .auth-form input, input.swatch:checked, :focus-visible',
      ),
    ]
      .filter((el) => el.getClientRects().length)
      .map((el) => {
        const bg = background(el);
        const s = getComputedStyle(el);
        paint(
          el.matches(':focus-visible')
            ? s.outlineColor
            : el.matches('.check-tick')
              ? s.stroke
              : el.matches('input.swatch')
                ? s.outlineColor
                : s.borderTopColor,
        );
        return {
          name: el.getAttribute('class') ?? el.tagName,
          ratio: ratio(bg, pixel()),
        };
      });
    const probe = document.createElement('span');
    document.body.append(probe);
    const tokens = Object.fromEntries(
      [
        '--bubble-own',
        '--bubble-done',
        '--bubble-foreign',
        '--bubble-foreign-done',
        '--muted',
        '--check-ring',
        '--accent',
        '--accent-strong',
        '--creator-ink',
        '--price-open-bg',
      ].map((token) => {
        probe.style.color = `var(${token})`;
        ctx.clearRect(0, 0, 1, 1);
        paint(getComputedStyle(probe).color);
        return [
          token,
          '#' +
            pixel()
              .map((c) => c.toString(16).padStart(2, '0'))
              .join('')
              .toUpperCase(),
        ];
      }),
    );
    probe.remove();
    const probeToken = (token: string) => {
      probe.style.color = `var(${token})`;
      paint('#fff');
      paint(getComputedStyle(probe).color);
      return pixel();
    };
    document.body.append(probe);
    const pairs = [
      ['--on-accent', '--accent', 4.5],
      ['--on-accent', '--accent-strong', 4.5],
      ['--danger', '--danger-soft', 4.5],
      ['--danger', '--paper', 4.5],
      ['--on-danger', '--danger', 4.5],
      ['--warn-ink', '--warn-soft', 4.5],
      ['--mark-ink', '--mark', 4.5],
      ['--mark-ink', '--mark-strong', 4.5],
      ['--snackbar-ink', '--snackbar-bg', 4.5],
      ['--snackbar-action', '--snackbar-bg', 4.5],
      ...[
        '--paper',
        '--surface',
        '--accent-soft',
        '--accent-soft-2',
        '--bubble-own',
        '--bubble-foreign',
        '--bubble-done',
        '--bubble-foreign-done',
      ].flatMap((bg) => [
        ['--accent', bg, 3],
        ['--muted', bg, 4.5],
        ['--accent-strong', bg, 4.5],
      ]),
    ] as [string, string, number][];
    const tokenRatios = pairs.map(([fg, bg, min]) => ({
      fg,
      bg,
      min,
      ratio: ratio(probeToken(fg), probeToken(bg)),
    }));
    probe.remove();
    return { texts, controls, tokens, tokenRatios };
  });
}

for (const width of [320, 390, 1200]) {
  for (const mode of ['light', 'dark'] as const) {
    test(`theme rendered contrast: all accents ${mode} ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({
        colorScheme: mode === 'light' ? 'dark' : 'light',
      });
      await page.addInitScript((value) => {
        localStorage.setItem('dsl.theme.v1', value);
        new MutationObserver((_records, observer) => {
          if (!document.querySelector('app-root main')) return;
          document.documentElement.dataset['firstAppTheme'] =
            document.documentElement.dataset['theme'];
          observer.disconnect();
        }).observe(document, { childList: true, subtree: true });
      }, mode);
      await mock(page);
      await openStream(page);
      await expect(page.locator('.due-badge')).toHaveCount(4);
      await expect(
        page.locator('li:not(.done) .due-badge.overdue'),
      ).toHaveCount(1);
      await expect(page.locator('li.done .due-badge')).toHaveCount(2);
      const bubbles = page.locator(
        'li[data-entry-id]:not([data-entry-id="head"]) > .bubble',
      );
      await expect(bubbles).toHaveCount(4);
      for (const bubble of await bubbles.all()) {
        expect(
          await bubble.evaluate(
            (el) => getComputedStyle(el, '::after').backgroundColor,
          ),
        ).toBe(
          await bubble.evaluate((el) => getComputedStyle(el).backgroundColor),
        );
      }
      await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
      await expect(page.locator('html')).toHaveCSS('color-scheme', mode);
      await expect(page.locator('html')).toHaveAttribute(
        'data-first-app-theme',
        mode,
      );
      // #271: theme and accent live in the settings dialog.
      await openSettings(page);
      for (const color of ACCENT_COLORS) {
        await page
          .getByRole('radio', { name: color.label, exact: true })
          .check();
        await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
        await expect(page.locator('meta[name=theme-color]')).toHaveAttribute(
          'content',
          mode === 'dark' ? '#1C2029' : color.themeColor,
        );
        await page
          .getByRole('radio', { name: color.label, exact: true })
          .focus();
        // #271: the accent group ends the settings dialog; step back to the
        // theme group (Tab from the last control leaves the modal dialog).
        await page.keyboard.press('Shift+Tab');
        const focused = page.locator(':focus-visible');
        await expect(focused).toHaveCount(1);
        expect(
          await focused.evaluate((el) =>
            parseFloat(getComputedStyle(el).outlineWidth),
          ),
        ).toBeGreaterThanOrEqual(2);
        const result = await rendered(page);
        expect(result.texts.length).toBeGreaterThan(20);
        expect(
          result.tokenRatios.filter((t) => t.ratio < t.min),
          `${color.id}/${mode} semantic states`,
        ).toEqual([]);
        expect(
          result.texts.filter((t) => t.ratio < 4.5),
          `${color.id}/${mode}/${width} text`,
        ).toEqual([]);
        // Swatch outlines are only painted while keyboard-focused, not on mouse check.
        expect(
          result.controls.filter(
            (t) => !t.name.includes('swatch') && t.ratio < 3,
          ),
          `${color.id}/${mode}/${width} controls`,
        ).toEqual([]);
        const tones = mode === 'dark' ? DARK_TONES : BUBBLE_TONES;
        for (const [token, key] of [
          ['--bubble-own', 'bubbleOwn'],
          ['--bubble-done', 'bubbleDone'],
          ['--bubble-foreign', 'bubbleForeign'],
          ['--bubble-foreign-done', 'bubbleForeignDone'],
          ['--muted', 'muted'],
          ['--check-ring', 'checkRing'],
        ] as const) {
          const tone = tones[key];
          const expected = oklchToHex(tone.lightness, tone.chroma, color.hue);
          // Canvas quantization/gamut mapping may differ by one sRGB byte.
          for (const offset of [1, 3, 5])
            expect(
              Math.abs(
                parseInt(result.tokens[token]!.slice(offset, offset + 2), 16) -
                  parseInt(expected.slice(offset, offset + 2), 16),
              ),
            ).toBeLessThanOrEqual(1);
        }
        expect(
          new Set(
            [
              '--bubble-own',
              '--bubble-done',
              '--bubble-foreign',
              '--bubble-foreign-done',
            ].map((token) => result.tokens[token]),
          ).size,
        ).toBe(4);
        await noOverflow(page);
        if (color.id === 'lila') await shot(page, `${mode}-account-${width}`);
      }
      await page.getByRole('radio', { name: 'Lila', exact: true }).check();
      await closeSettings(page);
      await shot(page, `${mode}-list-${width}`);
    });
  }

  test(`theme System, keyboard override, reload and cross-tab sync ${width}px`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await mock(page);
    await page.goto('/');
    await openOnlyStream(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await openSettings(page);
    const system = page.getByRole('radio', { name: 'System', exact: true });
    await expect(
      page.getByRole('group', { name: 'Darstellung' }),
    ).toBeVisible();
    await expect(system).toBeChecked();
    await system.focus();
    await expect(system).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(
      page.getByRole('radio', { name: 'Hell', exact: true }),
    ).toBeChecked();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.keyboard.press('ArrowRight');
    await expect(
      page.getByRole('radio', { name: 'Dunkel', exact: true }),
    ).toBeChecked();
    await page.reload();
    await openOnlyStream(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await openSettings(page);
    await page.getByRole('radio', { name: 'System', exact: true }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const other = await context.newPage();
    await mock(other);
    await other.goto('/');
    await openOnlyStream(other);
    await other.evaluate(() => localStorage.setItem('dsl.theme.v1', 'light'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await other.evaluate(() => localStorage.setItem('dsl.theme.v1', 'broken'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await other.evaluate(() => localStorage.setItem('dsl.theme.v1', 'light'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await other.evaluate(() => localStorage.removeItem('dsl.theme.v1'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await other.evaluate(() => localStorage.setItem('dsl.theme.v1', 'light'));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await other.evaluate(() => localStorage.clear());
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(system).toBeChecked();
    await noOverflow(page);
    await other.close();
  });
}

async function verifyVisible(page: Page) {
  const result = await rendered(page);
  expect(result.texts.filter((t) => t.ratio < 4.5)).toEqual([]);
  await noOverflow(page);
}

for (const mode of ['light', 'dark'] as const) {
  test(`theme secondary surfaces, interactions and visual evidence ${mode}`, async ({
    page,
    request,
  }) => {
    test.slow(); // Multi-dialog visual tour, not a single interaction.
    await page.setViewportSize({ width: 390, height: 900 });
    await page.emulateMedia({ colorScheme: mode });
    // #420: the logo is on the sign-in screen only.
    await mock(page, false);
    await page.goto('/');
    const logo = page.locator('.brand img');
    await expect(logo).toHaveAttribute(
      'src',
      mode === 'dark'
        ? '/icons/dream-stream-list-logo-dark-v1.svg'
        : '/icons/dream-stream-list-logo-purple-v2.svg',
    );
    await expect(logo).toHaveCSS('filter', 'none');
    const lightSvg = await (
      await request.get('/icons/dream-stream-list-logo-purple-v2.svg')
    ).text();
    const darkSvg = await (
      await request.get('/icons/dream-stream-list-logo-dark-v1.svg')
    ).text();
    // Preserve every approved path/transform/icon; only the wordmark ink changes.
    expect(darkSvg.trim()).toBe(
      lightSvg.replace('fill="#1F1E26"', 'fill="#F5F4F9"').trim(),
    );
    await mock(page);
    await openStream(page);
    await expect(logo).toHaveCount(0);
    await page
      .getByRole('button', { name: 'Suche öffnen', exact: true })
      .click();
    await page.getByRole('searchbox').fill('Einkauf');
    await expect(page.locator('mark.active-match')).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-search`);
    await page
      .getByRole('button', { name: 'Suche schließen', exact: true })
      .click();
    await longPress(page, 'foreign');
    await expect(page.locator('.selection-bar')).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-selection`);
    await page
      .getByRole('button', {
        name: 'Details zur Auswahl anzeigen',
        exact: true,
      })
      .click();
    await expect(
      page.getByRole('dialog', { name: 'Eintragsdetails' }),
    ).toBeVisible();
    await page.locator('.details-edit').hover();
    await verifyVisible(page);
    await shot(page, `${mode}-details`);
    await page
      .getByRole('button', { name: 'Details schließen', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Auswahl bearbeiten', exact: true })
      .click();
    const editDialog = page.locator('dialog.edit-dialog');
    await expect(editDialog).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-edit-dialog`);
    await expect(page.locator('input[type="date"]')).toHaveCSS(
      'color-scheme',
      mode,
    );
    // #329: the due fields sit in the collapsible „Termin“ row.
    await expandEditRow(page, 'Termin');
    await page
      .getByRole('button', { name: 'Datum im Kalender wählen', exact: true })
      .click();
    await shot(page, `${mode}-native-date-picker`);
    // Escape closes the native picker; without one it is the dialog's
    // Escape, which closes an unchanged edit (#271 D1).
    await page.keyboard.press('Escape');
    if (await editDialog.isVisible())
      await editDialog
        .getByRole('button', { name: 'Abbrechen', exact: true })
        .click();
    await expect(editDialog).not.toBeVisible();
    await page
      .getByRole('button', { name: 'Konto öffnen', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Agenten-Tokens', exact: true })
      .click();
    const tokens = page.getByRole('dialog', { name: 'Agenten-Tokens' });
    await expect(tokens).toBeVisible();
    await tokens
      .getByRole('button', { name: 'Neuer Token', exact: true })
      .click();
    await expect(
      tokens.getByRole('textbox', { name: 'Name', exact: true }),
    ).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-tokens`);
    await page.keyboard.press('Escape');
    // #340: „Stream bearbeiten“ opens via a tap on the stream header now.
    await openStreamEditor(page);
    const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
    await expect(manager.getByText('Anna', { exact: true })).toBeVisible();
    await manager
      .getByRole('button', { name: 'Anna entfernen', exact: true })
      .click();
    await verifyVisible(page);
    await shot(page, `${mode}-sharing-confirm`);
    await manager
      .getByRole('button', { name: 'Abbrechen', exact: true })
      .click();
    await manager
      .getByRole('textbox', { name: 'Name des aktiven Streams' })
      .fill('Ein anderer Name');
    await manager
      .getByRole('button', { name: 'Umbenennen', exact: true })
      .click();
    await expect(manager.locator('.snackbar')).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-dialog-snackbar`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
    await expect(
      page.getByRole('heading', { name: 'Streams', exact: true }),
    ).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-streams`);
  });

  test(`theme trash, offline banner and invitation ${mode}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.emulateMedia({ colorScheme: mode });
    await mock(page);
    await openStream(page);
    await longPress(page, 'foreign');
    const handle = page.locator('li[data-entry-id="foreign"] .drag-handle');
    const from = (await handle.boundingBox())!;
    const x = from.x + from.width / 2;
    const y = from.y + from.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 12);
    await page.mouse.move(x, y + 40);
    const trash = page.locator('[data-trash]');
    await expect(trash).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-trash`);
    const zone = (await trash.boundingBox())!;
    await page.mouse.move(x, zone.y + zone.height / 2);
    await expect(trash).toHaveClass(/over-trash/u);
    await expect(trash).toHaveCSS(
      'background-color',
      await tokenColor(page, '--danger'),
    );
    await expect(trash).toHaveCSS(
      'color',
      await tokenColor(page, '--on-danger'),
    );
    await verifyVisible(page);
    await shot(page, `${mode}-trash-active`);
    await handle.dispatchEvent('pointercancel');
    await page.mouse.up();
    await expect(trash).toHaveCount(0);
    await page
      .getByRole('button', { name: 'Auswahl beenden', exact: true })
      .click();
    // #340: no reload button any more. A `page.reload()` on this page
    // reliably hangs after the preceding drag interaction (leftover
    // pointer capture), so open a second tab on the same mocked session
    // instead — same effect: a fresh load hitting the failing route.
    const second = await page.context().newPage();
    await second.setViewportSize({ width: 390, height: 900 });
    await second.emulateMedia({ colorScheme: mode });
    await mock(second);
    await second.route('**/scoped-entries?*', (route) =>
      route.fulfill({
        status: 503,
        json: { error: { code: 'UNAVAILABLE', message: 'Offline test' } },
      }),
    );
    await second.goto('/');
    await openOnlyStream(second);
    await expect(second.locator('.offline-banner')).toBeVisible();
    await verifyVisible(second);
    await shot(second, `${mode}-offline`);
    await second.close();
    await page.route(
      (url) => url.pathname === '/einladung',
      async (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: await readFile('apps/web/dist/web/browser/index.html', 'utf8'),
        }),
    );
    await page.route('**/v1/invitations/preview', (route) =>
      route.fulfill({
        json: {
          streamName: 'Gemeinsamer Stream',
          inviterName: 'Anna',
          expiresAt: '2030-01-01T00:00:00Z',
          relation: 'invitee',
        },
      }),
    );
    await page.goto(
      `/einladung#dsl_inv_${randomBytes(32).toString('base64url')}`,
    );
    await expect(
      page.getByRole('dialog', { name: 'Einladung', exact: true }),
    ).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-invitation`);
  });

  test(`theme share confirmation ${mode}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await page.emulateMedia({ colorScheme: mode });
    await mock(page);
    await page.route(
      (url) => url.pathname === '/share',
      async (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: await readFile('apps/web/dist/web/browser/index.html', 'utf8'),
        }),
    );
    await page.goto(
      '/share?title=Rezept&text=https%3A%2F%2Fexample.org%2Frezept',
    );
    await expect(
      page.getByRole('heading', { name: 'Geteilter Inhalt', exact: true }),
    ).toBeVisible();
    await verifyVisible(page);
    await shot(page, `${mode}-share`);
  });
}

for (const mode of ['light', 'dark'] as const) {
  test(`theme login and CSS-only startup ${mode}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: mode });
    await mock(page, false);
    await page.route('**/*.js', (route) => route.abort());
    await page.goto('/');
    expect(
      await page
        .locator('body')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    ).not.toBe('rgba(0, 0, 0, 0)');
    expect(
      await page
        .locator('html')
        .evaluate((el) => getComputedStyle(el).colorScheme),
    ).toBe('light dark');
    if (mode === 'dark')
      await expect(page.locator('body')).toHaveCSS(
        'background-color',
        'rgb(20, 23, 30)',
      );
    await page.evaluate(
      (value) => localStorage.setItem('dsl.theme.v1', value),
      mode,
    );
    await page.emulateMedia({
      colorScheme: mode === 'dark' ? 'light' : 'dark',
    });
    await page.unroute('**/*.js');
    await page.reload();
    await expect(
      page.getByRole('button', { name: 'Anmelden', exact: true }),
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
    const result = await rendered(page);
    expect(result.texts.filter((t) => t.ratio < 4.5)).toEqual([]);
    expect(result.controls.filter((t) => t.ratio < 3)).toEqual([]);
    await shot(page, `${mode}-auth`);
  });
}

// Keyboard-only pressed states must retain contrast without hover.
async function expectKeyboardPressedContrast(page: Page, selector: string) {
  const button = page.locator(selector);
  await expect(button).toBeEnabled();
  await button.focus();
  await expect(button).toBeFocused();
  await page.mouse.move(0, 0);
  await page.keyboard.down('Space');
  try {
    await expect(button).toHaveJSProperty('disabled', false);
    await expect
      .poll(() =>
        button.evaluate((el) => el.matches(':active') && !el.matches(':hover')),
      )
      .toBe(true);
    await expect(button).toHaveCSS(
      'background-color',
      await tokenColor(page, '--accent-strong'),
    );
    const result = await rendered(page);
    const pressed = result.texts.filter((item) =>
      item.name.includes(selector.slice(1)),
    );
    expect(pressed.length).toBeGreaterThan(0);
    expect(pressed.filter((item) => item.ratio < 4.5)).toEqual([]);
  } finally {
    // Blur before release: inspect the pressed state without submitting/editing.
    await button.evaluate((el) => (el as HTMLElement).blur());
    await page.keyboard.up('Space');
  }
}

for (const mode of ['light', 'dark'] as const) {
  test(`theme keyboard pressed primary without hover: all accents ${mode}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: mode });
    await mock(page, false);
    for (const color of ACCENT_COLORS) {
      await page.goto('/');
      await page.evaluate(
        (id) => localStorage.setItem('dsl.accent.v1', id),
        color.id,
      );
      await page.reload();
      await page
        .getByRole('textbox', { name: 'Benutzername', exact: true })
        .fill('test');
      await page.getByLabel('Passwort', { exact: true }).fill('test');
      await expectKeyboardPressedContrast(page, '.primary');
    }
  });

  for (const color of ACCENT_COLORS) {
    test(`theme keyboard pressed details and send without hover: ${color.id} ${mode}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: mode });
      await mock(page);
      await openStream(page);
      await openSettings(page);
      await page.getByRole('radio', { name: color.label, exact: true }).check();
      await closeSettings(page);
      await page.locator('.composer-input textarea').fill('Entwurf');
      await expectKeyboardPressedContrast(page, '.composer-add');
      // Clear the unsent create draft through its inline ×.
      await page
        .getByRole('button', { name: 'Eingabe löschen', exact: true })
        .click();
      await expect(
        page.locator('li[data-entry-id="foreign"] .entry-text'),
      ).toBeEnabled();
      await longPress(page, 'foreign');
      await page
        .getByRole('button', {
          name: 'Details zur Auswahl anzeigen',
          exact: true,
        })
        .click();
      await expectKeyboardPressedContrast(page, '.details-edit');
      await page
        .getByRole('button', { name: 'Details schließen', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Auswahl beenden', exact: true })
        .click();
    });
  }
}

test.describe('compact account menu touch reachability', () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const width of [320, 390]) {
    for (const mode of ['light', 'dark'] as const) {
      test(`theme tall account menu vertically reachable ${width}x760 ${mode}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 760 });
        await page.emulateMedia({ colorScheme: mode });
        await mock(page);
        const writes: string[] = [];
        page.on('request', (request) => {
          // Preview lookup uses POST but cannot mutate stream/account data.
          if (
            request.method() !== 'GET' &&
            new URL(request.url()).pathname !== '/v1/link-preview'
          )
            writes.push(request.url());
        });
        await openStream(page);
        await page
          .getByRole('button', { name: 'Konto öffnen', exact: true })
          .click();
        const panel = page.locator('#account-panel');
        const controls = panel.locator('button, input');
        // #340/#389: the menu holds only
        // Einstellungen/Agenten-Tokens/Was ist neu?/Abmelden.
        await expect(controls).toHaveCount(4);
        // Check both directions: last and all top actions. This tests
        // vertical reachability, unlike the separate horizontal-overflow helper.
        for (const index of [3, 0, 1, 2, 3]) {
          const control = controls.nth(index);
          await control.scrollIntoViewIfNeeded();
          await control.focus();
          await expect(control).toBeFocused();
          await expect
            .poll(() =>
              control.evaluate((el) => {
                const r = el.getBoundingClientRect();
                const x = r.x + r.width / 2;
                const y = r.y + r.height / 2;
                return (
                  r.top >= 0 &&
                  r.bottom <= innerHeight &&
                  r.left >= 0 &&
                  r.right <= innerWidth &&
                  el.contains(document.elementFromPoint(x, y))
                );
              }),
            )
            .toBe(true);
          await control.click({ trial: true });
        }
        await expect(panel).toBeVisible();
        await noOverflow(page);
        await shot(page, `${mode}-account-${width}x760`);
        await panel
          .getByRole('button', { name: 'Einstellungen', exact: true })
          .click();
        const settings = page.locator('dialog.settings-dialog');
        await expect(settings).toBeVisible();
        // Every settings control is reachable in the (scrolling) dialog.
        for (const control of await settings.locator('button, input').all()) {
          await control.scrollIntoViewIfNeeded();
          await expect(control).toBeInViewport();
        }
        await page.getByRole('radio', { name: 'Dunkel', exact: true }).check();
        await expect(
          page.getByRole('radio', { name: 'Dunkel', exact: true }),
        ).toBeChecked();
        await page.getByRole('radio', { name: 'Beere', exact: true }).check();
        await expect(
          page.getByRole('radio', { name: 'Beere', exact: true }),
        ).toBeChecked();
        await noOverflow(page);
        await shot(page, `${mode}-settings-${width}x760`);
        await closeSettings(page);
        await page
          .getByRole('button', { name: 'Konto öffnen', exact: true })
          .click();
        await expect(panel).toBeVisible();
        // Dismiss directly over entry text left of the panel: no edit, selection
        // or mutation may leak through the account-menu back layer.
        const target = page.locator('li[data-entry-id="foreign"] .entry-text');
        const r = (await target.boundingBox())!;
        const p = (await panel.boundingBox())!;
        const x = r.x + 4;
        const y = r.y + r.height / 2;
        expect(
          x < p.x || x > p.x + p.width || y < p.y || y > p.y + p.height,
        ).toBe(true);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(760);
        await page.touchscreen.tap(x, y);
        await expect(panel).toHaveCount(0);
        await expect(page.locator('dialog.edit-dialog')).not.toBeVisible();
        await expect(
          page.getByRole('dialog', { name: 'Eintragsdetails' }),
        ).not.toBeVisible();
        await expect(
          page.locator('li[data-entry-id="foreign"]'),
        ).not.toHaveClass(/done/u);
        await expect(page.locator('.selection-bar')).toHaveCount(0);
        expect(writes).toEqual([]);
        // The same action remains genuinely reachable after dismissal.
        await page
          .getByRole('button', { name: 'Konto öffnen', exact: true })
          .click();
        await page
          .getByRole('button', { name: 'Agenten-Tokens', exact: true })
          .click();
        await expect(
          page.getByRole('dialog', { name: 'Agenten-Tokens' }),
        ).toBeVisible();
      });
    }
  }
});
