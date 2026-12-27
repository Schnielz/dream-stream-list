import { expect, test, type Page } from '@playwright/test';
import { openOnlyStream } from './helpers/open-only-stream.js';

/**
 * #386: markdown is shown formatted in rows, headings and details; names and
 * search use the visible text. UI against mocked API answers.
 */

// Tuesday 17.11.2026, 10:00 in Berlin.
const NOW = new Date('2026-11-17T09:00:00Z');
test.use({ timezoneId: 'Europe/Berlin', locale: 'de-DE' });

type Due = { date: string } | { at: string; zone: string };
interface Price {
  amountMinor: number;
  currency: 'EUR';
}
interface MockEntry {
  entryId: string;
  streamId: 's';
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean; price?: Price; due?: Due };
}
interface Posted {
  operationId: string;
  precondition: string;
  command: {
    kind: string;
    type?: string;
    entryId?: string;
    content?: MockEntry['content'];
  };
}

const item = (
  entryId: string,
  text: string,
  extras: { price?: Price; due?: Due } = {},
): MockEntry => ({
  entryId,
  streamId: 's',
  type: 'item',
  createdAt: '2026-10-20T08:00:00Z',
  content: { text, checked: false, ...extras },
});

async function setup(page: Page, width: number, initial: MockEntry[]) {
  await page.clock.setFixedTime(NOW);
  await page.setViewportSize({ width, height: 800 });
  let entries = initial;
  let version = 1;
  const posts: Posted[] = [];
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
            name: 'Dein Stream',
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
        precondition: `p${version}`,
        revision: String(version),
        orderRevision: String(version),
        order: entries.map((entry) => entry.entryId),
        entries,
      },
    }),
  );
  await page.route('**/v1/streams/s/mutations', async (route) => {
    const body = route.request().postDataJSON() as Posted;
    posts.push(body);
    const { command } = body;
    if (command.kind === 'create' && command.content)
      entries = [
        ...entries,
        { ...item(`n${posts.length}`, ''), content: command.content },
      ];
    if (command.kind === 'edit' && command.content)
      entries = entries.map((entry) =>
        entry.entryId === command.entryId
          ? { ...entry, content: command.content! }
          : entry,
      );
    version++;
    await route.fulfill({
      json: {
        operationId: body.operationId,
        outcome: 'applied',
        precondition: `p${version}`,
        undo: null,
      },
    });
  });
  return { posts };
}

const sample = (): MockEntry[] => [
  {
    ...item('head', '**Obst** und _Gemüse_'),
    type: 'heading',
    content: { text: '**Obst** und _Gemüse_' },
  },
  item('bold', '*Äpfel* ~alt~ `2*3*4`'),
  item(
    'list',
    'Einkauf\n- **Milch** und noch viel mehr Text, der in der schmalen Blase umbrechen muss\n- Brot\n1. [Rezept](https://example.com/kuchen)',
  ),
];

for (const width of [320, 1200]) {
  test(`formatted rows, names and search at ${width}px (#386)`, async ({
    page,
  }) => {
    await setup(page, width, sample());
    await page.goto('/');
    await openOnlyStream(page);
    const list = page.locator('li[data-entry-id="list"]');
    const text = list.locator('.entry-text');
    await expect(
      page.getByRole('button', { name: 'Äpfel alt 2*3*4', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: 'Äpfel alt 2*3*4', exact: true }),
    ).toBeVisible();
    await expect(page.locator('h3.entry-text')).toHaveText('Obst und Gemüse');
    await expect(text).not.toContainText('**');
    await expect(list.locator('.entry-link, .preview-card')).not.toHaveCount(0);
    await expect(text.locator('.md-bold')).toHaveCSS('font-weight', '700');

    // List lines: stacked, hanging indent, inside the bubble.
    const lines = text.locator('.md-line');
    await expect(lines).toHaveCount(3);
    const boxes = await Promise.all(
      [0, 1, 2].map(async (i) => (await lines.nth(i).boundingBox())!),
    );
    const bubble = (await list.locator('.bubble').boundingBox())!;
    expect(boxes[1]!.y).toBeGreaterThanOrEqual(
      boxes[0]!.y + boxes[0]!.height - 1,
    );
    expect(boxes[2]!.y - (boxes[1]!.y + boxes[1]!.height)).toBeLessThan(4);
    for (const box of boxes)
      expect(box.x + box.width).toBeLessThanOrEqual(bubble.x + bubble.width);

    await page.getByRole('button', { name: 'Suche öffnen' }).click();
    await page.getByRole('searchbox').fill('pfel alt');
    await expect(page.getByTestId('match-count')).toHaveText('1/1');
    await expect(page.locator('mark')).toHaveText(['pfel', ' ', 'alt']);
    await page.getByRole('searchbox').fill('**');
    await expect(page.getByTestId('match-count')).toHaveText('0/0');
  });
}
