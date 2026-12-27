import { expect, test } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

for (const direction of ['down', 'up'] as const) {
  for (const shiftAtRelease of [false, true]) {
    test(`stationary drag targets the row under the pointer after scrolling ${direction}, release shift ${shiftAtRelease}`, async ({
      page,
    }) => {
      const ids = Array.from({ length: 40 }, (_, i) => `entry-${i}`);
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
              {
                streamId: 's',
                role: 'owner',
                revision: '0',
                orderRevision: '0',
              },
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
            order: ids,
            entries: ids.map((entryId) => ({
              entryId,
              streamId: 's',
              type: 'item',
              createdAt: '2026-01-01',
              content: { text: entryId, checked: false },
            })),
          },
        }),
      );
      await page.route('**/v1/streams/s/mutations', (route) =>
        route.fulfill({ status: 503, json: {} }),
      );
      await page.goto('/');
      await openOnlyStream(page);
      const viewport = page.getByLabel('Stream-Scrollbereich');
      await expect(viewport.locator('li')).toHaveCount(40);
      await viewport.evaluate((el, direction) => {
        el.scrollTop = direction === 'up' ? el.scrollHeight : 0;
      }, direction);
      const dragged = direction === 'down' ? 'entry-0' : 'entry-39';
      const handle = page.locator(`[data-entry-id="${dragged}"] .drag-handle`);
      await handle.scrollIntoViewIfNeeded();
      const handleBox = (await handle.boundingBox())!;
      expect(
        await handle.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return element.contains(
            document.elementFromPoint(
              rect.x + rect.width / 2,
              rect.y + rect.height / 2,
            ),
          );
        }),
      ).toBe(true);
      const bounds = (await viewport.boundingBox())!;
      const x = handleBox.x + handleBox.width / 2;
      const y =
        direction === 'down' ? bounds.y + bounds.height - 20 : bounds.y + 20;
      await page.mouse.move(x, handleBox.y + handleBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, y);
      const before = await viewport.evaluate((el) => el.scrollTop);
      await expect
        .poll(() => viewport.evaluate((el) => el.scrollTop))
        .not.toBe(before);
      await page.waitForTimeout(500);
      // Capture at pointerup before the component commits: auto-scroll can
      // continue between separate browser-protocol calls.
      await page.evaluate(
        ({ dragged, direction, shiftAtRelease }) => {
          document.addEventListener(
            'pointerup',
            (event) => {
              if (shiftAtRelease) {
                // Model geometry changing after the last animation-frame calculation,
                // before the handle's pointerup handler commits the reorder.
                const viewport = document.querySelector<HTMLElement>(
                  '[aria-label="Stream-Scrollbereich"]',
                )!;
                viewport.scrollTop += direction === 'up' ? -120 : 120;
              }
              const rows = [
                ...document.querySelectorAll<HTMLElement>('[data-entry-id]'),
              ].filter((row) => row.dataset['entryId'] !== dragged);
              const target =
                rows.find(
                  (row) => event.clientY < row.getBoundingClientRect().bottom,
                ) ?? rows.at(-1);
              if (!target) return;
              document.documentElement.dataset['releaseMeasure'] =
                JSON.stringify({
                  target: target.dataset['entryId'],
                  after:
                    event.clientY >
                    target.getBoundingClientRect().top +
                      target.offsetHeight / 2,
                });
            },
            { capture: true, once: true },
          );
        },
        { dragged, direction, shiftAtRelease },
      );
      const request = page.waitForRequest('**/v1/streams/s/mutations');
      await page.mouse.up();
      const measurement = await page.evaluate(
        () => document.documentElement.dataset['releaseMeasure'],
      );
      expect(measurement).toBeTruthy();
      const measured = JSON.parse(measurement!) as {
        target: string;
        after: boolean;
      };
      expect(ids).toContain(measured.target);
      const expected = ids.filter((id) => id !== dragged);
      expected.splice(
        expected.indexOf(measured.target) + (measured.after ? 1 : 0),
        0,
        dragged,
      );
      const body = JSON.parse((await request).postData() ?? '{}') as {
        command: { kind: string; order: string[] };
      };
      console.log(
        JSON.stringify({
          direction,
          before,
          after: await viewport.evaluate((el) => el.scrollTop),
          measured,
          command: body.command,
        }),
      );
      expect(body.command.order).toEqual(expected);
    });
  }
}
