import { expect, test } from '@playwright/test';
import { roadmapSnapshot } from '../apps/web/src/app/roadmap-data.js';

async function openAuthenticatedApp(page: import('@playwright/test').Page) {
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
        revision: '0',
        orderRevision: '0',
        order: [],
        entries: [],
      },
    }),
  );
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'Konto öffnen' }),
  ).toBeVisible();
}

for (const width of [320, 390, 1200]) {
  test(`five profile taps open the roadmap without breaking account controls at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 760 });
    await openAuthenticatedApp(page);
    const profile = page.locator('button.account');
    const roadmap = page.getByRole('dialog', { name: 'Entwicklungs-Roadmap' });
    for (let tap = 0; tap < 4; tap++) {
      await profile.click();
      await expect(roadmap).not.toBeVisible();
    }
    await expect(
      page.getByRole('button', { name: 'Konto öffnen' }),
    ).toBeVisible();
    await profile.click();
    await expect(roadmap).toBeVisible();
    await expect(roadmap).toContainText(/Stand: \d{2}\.\d{2}\.\d{4}/);
    await expect(roadmap).toContainText('kein Live-Status');
    await expect(
      roadmap.getByRole('region', { name: 'Statusübersicht' }),
    ).toContainText(
      new RegExp(
        `${
          roadmapSnapshot.epics
            .flatMap((epic) => epic.features)
            .filter((feature) => feature.status === 'paused').length
        }\\s*pausierte Teile`,
      ),
    );
    const onlineEpic = roadmap.locator('.epic').first();
    await onlineEpic
      .getByRole('button', { name: /Privat nutzbare Online-Liste/ })
      .click();
    await expect(onlineEpic.getByText('V1-B3')).toBeVisible();
    await expect(onlineEpic.getByText('V1-B4')).toBeVisible();
    await expect(onlineEpic.getByRole('link', { name: '#107' })).toHaveCount(0);
    await expect(onlineEpic.getByRole('link', { name: '#45' })).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Konto öffnen' }),
    ).toHaveAttribute('aria-expanded', 'false');

    await roadmap
      .getByRole('navigation', { name: 'Roadmap-Phasen' })
      .getByRole('button', { name: /Nach MVP/ })
      .click();
    await expect(
      roadmap.getByRole('heading', { name: 'Produktideen nach MVP' }),
    ).toBeVisible();
    await expect(
      roadmap.getByRole('heading', { name: 'Mehr Streams & visuelles Finish' }),
    ).toHaveCount(0);
    await roadmap
      .getByRole('button', { name: /Produktideen nach MVP/ })
      .click();
    await expect(roadmap.getByRole('link', { name: '#125' })).toHaveAttribute(
      'href',
      'https://github.com/Schnielz/dream-stream-list/issues/125',
    );
    await expect(roadmap.getByRole('link', { name: '#126' })).toBeVisible();
    const geometry = await roadmap.evaluate((dialog) => {
      const rect = dialog.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        clientWidth: dialog.clientWidth,
        scrollWidth: dialog.scrollWidth,
      };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(width);
    expect(geometry.top).toBeGreaterThanOrEqual(0);
    expect(geometry.bottom).toBeLessThanOrEqual(760);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);

    await page.keyboard.press('Escape');
    await expect(roadmap).not.toBeVisible();
    await expect(profile).toBeFocused();
    await profile.click();
    await expect(page.getByRole('button', { name: 'Abmelden' })).toBeVisible();
  });
}

test('roadmap is not available before authentication', async ({ page }) => {
  await page.route('**/v1/auth/session', (route) =>
    route.fulfill({ status: 401, json: { error: 'unauthorized' } }),
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Konto öffnen' })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('dialog', { name: 'Entwicklungs-Roadmap' }),
  ).toHaveCount(0);
});

for (const width of [320, 390, 1200]) {
  test(`progress graph groups every epic and scrolls locally at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 760 });
    await openAuthenticatedApp(page);
    const profile = page.locator('button.account');
    for (let tap = 0; tap < 5; tap++) await profile.click();

    const roadmap = page.getByRole('dialog', { name: 'Entwicklungs-Roadmap' });
    const chart = roadmap.getByRole('region', {
      name: 'Fortschritt nach Epic',
    });
    const rows = chart.locator('.progress-row');
    await expect(rows).toHaveCount(roadmapSnapshot.epics.length);
    for (const [index, epic] of roadmapSnapshot.epics.entries()) {
      const done = epic.features.filter(
        (feature) => feature.status === 'delivered',
      ).length;
      const inProgress = epic.features.filter(
        (feature) =>
          feature.status === 'active' || feature.status === 'evidence',
      ).length;
      const open = epic.features.filter(
        (feature) =>
          feature.status === 'planned' || feature.status === 'paused',
      ).length;
      const paused = epic.features.filter(
        (feature) => feature.status === 'paused',
      ).length;
      const row = rows.nth(index);
      await expect(row).toHaveAttribute(
        'aria-label',
        `Epic ${epic.id}: ${epic.title}. Done: ${done}, In Progress / Nachweis fehlt: ${inProgress}, Offen: ${open} von ${epic.features.length}. Davon ${paused} pausiert.`,
      );
      await expect(row.locator('.progress-total')).toHaveText(
        `${epic.features.length} Teile`,
      );
      if (paused) {
        await expect(row.locator('.progress-name small')).toHaveText(
          `${paused} pausiert`,
        );
      } else {
        await expect(row.locator('.progress-name small')).toHaveCount(0);
      }
    }
    await expect(chart).toContainText('Done');
    await expect(chart).toContainText('In Progress / Nachweis fehlt');
    await expect(chart).toContainText('Offen');
    await expect(chart).toContainText('Pausiert zählt als offen');
    await expect(
      rows.first().locator('[data-progress="done"]'),
    ).toHaveAttribute('aria-label', 'Done: 3 von 4');
    await expect(
      rows.first().locator('[data-progress="in-progress"]'),
    ).toHaveAttribute('aria-label', 'In Progress / Nachweis fehlt: 1 von 4');
    await expect(rows.nth(2).locator('[data-progress="open"]')).toHaveAttribute(
      'aria-label',
      'Offen: 1 von 3',
    );
    const firstBar = await rows
      .first()
      .locator('.progress-bar')
      .evaluate((bar) => {
        const segments = [...bar.children] as HTMLElement[];
        return segments.map((segment) => ({
          status: segment.dataset['progress'],
          color: getComputedStyle(segment).backgroundColor,
          width: segment.getBoundingClientRect().width,
        }));
      });
    expect(firstBar.map((segment) => segment.color)).toEqual([
      'rgb(39, 132, 94)',
      'rgb(245, 195, 67)',
    ]);
    expect(firstBar[0]!.width).toBeGreaterThan(firstBar[1]!.width);
    await expect(rows.nth(2).locator('[data-progress="open"]')).toHaveCSS(
      'background-color',
      'rgb(128, 97, 170)',
    );

    const geometry = await chart.evaluate((region) => {
      const dialog = region.closest('dialog')!;
      const scroller = region.querySelector('.progress-scroll') as HTMLElement;
      const barPeek =
        scroller.querySelector('.progress-bar')!.getBoundingClientRect().left <
        scroller.getBoundingClientRect().right;
      scroller.scrollLeft = scroller.scrollWidth;
      return {
        dialogOverflow: dialog.scrollWidth - dialog.clientWidth,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
        scrollLeft: scroller.scrollLeft,
        barPeek,
      };
    });
    expect(geometry.dialogOverflow).toBeLessThanOrEqual(0);
    if (width < 640) {
      expect(geometry.barPeek).toBe(true);
      expect(geometry.scrollWidth).toBeGreaterThan(geometry.clientWidth);
      expect(geometry.scrollLeft).toBeGreaterThan(0);
    }
    await roadmap
      .getByRole('navigation', { name: 'Roadmap-Phasen' })
      .getByRole('button', { name: /Nach MVP/ })
      .click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Produktideen nach MVP');
  });
}
