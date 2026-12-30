import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { closeSettings, openSettings } from '../e2e/settings.js';
import { composerAction } from './composer.js';
import { openStreamEditor } from './helpers/stream-editor.js';
import { openOnlyStream } from './open.js';
import { composerIdle } from './sync.js';

// #412: the production build under the headers of docker/security-headers.conf
// (sent by e2e-real/server.mjs), with the real service worker.
test.use({
  serviceWorkers: 'allow',
  viewport: { width: 390, height: 844 },
  // Chromium refuses to register a service worker on the self-signed test
  // certificate, even with `ignoreHTTPSErrors`.
  launchOptions: async ({ launchOptions }, use) => {
    await use({ ...launchOptions, args: ['--ignore-certificate-errors'] });
  },
});

/** Violation events and CSP console messages, from the first document on. */
async function watchViolations(page: Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction('reportViolation', (violation: string) => {
    violations.push(violation);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      (
        window as unknown as { reportViolation(violation: string): void }
      ).reportViolation(
        `${event.effectiveDirective} ${event.blockedURI} ${event.sample}`,
      );
    });
  });
  // The context also reports messages of the service worker.
  page.context().on('console', (message) => {
    if (/Content Security Policy/iu.test(message.text()))
      violations.push(message.text());
  });
  return violations;
}

async function registerAndLogin(page: Page, username: string) {
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort').fill('synthetic password');
  await page.getByRole('button', { name: 'Registrieren', exact: true }).click();
  await expect(page.getByRole('status')).toContainText(
    'Registrierung erfolgreich',
  );
  await page.getByLabel('Passwort').fill('synthetic password');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await openOnlyStream(page);
}

const rows = (page: Page) =>
  page.getByRole('list', { name: 'Bestätigte Einträge' }).getByRole('listitem');
const composer = (page: Page) => page.getByRole('region', { name: 'Composer' });
const loaded = (image: HTMLImageElement) =>
  image.complete && image.naturalWidth > 0;

test('the app works under the deployed headers without a CSP violation', async ({
  page,
}) => {
  test.skip(
    process.env['COMPOSER_DIAGNOSTIC_DEV_BUILD'] === '1',
    'The development build registers no service worker.',
  );
  test.setTimeout(120_000);
  const violations = await watchViolations(page);
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain(
    "script-src 'self';",
  );
  await registerAndLogin(page, 'CspReal');

  await test.step('service worker controls the reloaded app', async () => {
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
      .toBe(true);
    await openOnlyStream(page);
  });

  await test.step('entry', async () => {
    await composerIdle(page);
    await composer(page).getByRole('textbox').fill('Ohne Bild');
    await composer(page)
      .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
      .click();
    await expect(
      rows(page).getByRole('button', { name: 'Ohne Bild', exact: true }),
    ).toBeVisible();
  });

  const image = await sharp({
    create: { width: 80, height: 40, channels: 3, background: '#9257bd' },
  })
    .png()
    .toBuffer();

  await test.step('image upload, thumbnail and viewer', async () => {
    await composerIdle(page);
    await (await composerAction(composer(page), 'Bilder auswählen')).click();
    const picker = composer(page).getByRole('dialog', {
      name: 'Bilder auswählen',
    });
    await picker.locator('input[type=file]:not([capture])').setInputFiles({
      name: 'synthetic.png',
      mimeType: 'image/png',
      buffer: image,
    });
    await expect
      .poll(() => picker.locator('figure img').evaluate(loaded))
      .toBe(true);
    await picker.getByRole('button', { name: 'Übernehmen' }).click();
    await composer(page).getByRole('textbox').fill('Mit Bild');
    await composer(page)
      .getByRole('button', { name: 'Eintrag hinzufügen', exact: true })
      .click();
    const thumbnail = rows(page)
      .filter({ hasText: 'Mit Bild' })
      .locator('.thumbnail img');
    await expect.poll(() => thumbnail.evaluate(loaded)).toBe(true);
    await rows(page).locator('.thumbnail').click();
    const viewer = page.getByRole('dialog', { name: 'Bildansicht' });
    await expect
      .poll(() => viewer.locator('[data-slide="0"] img').evaluate(loaded))
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
  });

  await test.step('emoji picker', async () => {
    await openStreamEditor(page);
    const manager = page.getByRole('dialog', { name: 'Stream bearbeiten' });
    await manager.getByRole('button', { name: 'Icon ändern' }).click();
    const dialog = page.getByRole('dialog', { name: 'Icon' });
    await dialog.getByRole('button', { name: 'Emoji wählen' }).click();
    const picker = dialog.locator('emoji-picker');
    await picker.getByRole('combobox', { name: 'Suchen' }).fill('Einkauf');
    await picker
      .getByRole('option', { name: /🛒|Einkaufswagen/u })
      .first()
      .click();
    await dialog.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(dialog).toBeHidden();
    await manager
      .getByRole('button', { name: 'Schließen', exact: true })
      .click();
    await expect(manager).toBeHidden();
    await expect(page.getByText('🛒').first()).toBeVisible();
  });

  await test.step('settings: push, dark mode, accent colour', async () => {
    const settings = await openSettings(page);
    await expect(settings.getByTestId('push-settings')).toBeVisible();
    const paper = () =>
      settings.evaluate((node) => getComputedStyle(node).backgroundColor);
    const light = await paper();
    await settings.getByRole('radio', { name: 'Dunkel' }).check();
    await expect.poll(paper).not.toBe(light);
    const accent = settings.getByRole('radio', { name: 'Grün' });
    await accent.check();
    await expect(accent).toBeChecked();
    await closeSettings(page);
  });

  let shareViolations: string[] = [];
  await test.step('share view', async () => {
    // A new tab, like Android's share target. Closing the settings above runs
    // an asynchronous `history.back()` that could abort a navigation here.
    const share = await page.context().newPage();
    shareViolations = await watchViolations(share);
    await share.goto('/share?title=Kuchenrezept&text=&url=');
    await expect(
      share.getByRole('textbox', { name: 'Eintragstext' }),
    ).toHaveValue('Kuchenrezept');
    // Images arrive as a POST that the service worker takes over (form-action).
    await share.evaluate(
      (bytes) => {
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = '/share';
        form.enctype = 'multipart/form-data';
        const input = document.createElement('input');
        input.type = 'file';
        input.name = 'images';
        const files = new DataTransfer();
        files.items.add(
          new File([new Uint8Array(bytes)], 'shared.png', {
            type: 'image/png',
          }),
        );
        input.files = files.files;
        form.append(input);
        document.body.append(form);
        form.submit();
      },
      [...image],
    );
    await expect
      .poll(() => share.locator('app-share-view img').first().evaluate(loaded))
      .toBe(true);
  });

  expect([...violations, ...shareViolations]).toEqual([]);
});

test('the policy is active: an injected inline script is blocked and reported', async ({
  page,
}) => {
  const violations = await watchViolations(page);
  await page.goto('/');
  await expect(page.getByLabel('Benutzername')).toBeVisible();
  expect(violations).toEqual([]);
  const ran = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.inlineScriptRan = true';
    document.head.append(script);
    return 'inlineScriptRan' in window;
  });
  expect(ran).toBe(false);
  await expect
    .poll(() => violations.join('\n'))
    .toContain('script-src-elem inline');
});
