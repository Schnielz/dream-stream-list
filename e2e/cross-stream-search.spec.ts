import { expect, test, type Page } from '@playwright/test';

// #179 / ADR-27: content search in the stream overview, hit → stream →
// in-stream hit navigation. Mock API; the real endpoint has API tests.

type MockEntry = {
  entryId: string;
  streamId: string;
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean };
};
const item = (
  streamId: string,
  entryId: string,
  text: string,
  checked = false,
): MockEntry => ({
  entryId,
  streamId,
  type: 'item',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text, checked },
});
const heading = (
  streamId: string,
  entryId: string,
  text: string,
): MockEntry => ({
  entryId,
  streamId,
  type: 'heading',
  createdAt: '2030-01-01T00:00:00Z',
  content: { text },
});

const streams = [
  {
    streamId: 'home',
    name: 'Einkauf',
    createdAt: '2030-01-01T00:00:00Z',
    role: 'owner',
    revision: '0',
    orderRevision: '0',
  },
  {
    streamId: 'garden',
    name: 'Garten',
    createdAt: '2030-01-02T00:00:00Z',
    role: 'owner',
    revision: '0',
    orderRevision: '0',
  },
];
const filler = (streamId: string, from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) =>
    item(streamId, `${streamId}-f${from + i}`, `Füllzeile ${from + i}`),
  );
const data: Record<string, MockEntry[]> = {
  home: [
    item('home', 'home-a', 'Grüne Äpfel kaufen', true),
    ...filler('home', 0, 5),
  ],
  garden: [
    heading('garden', 'garden-h', 'ÄPFEL ernten'),
    ...filler('garden', 0, 25),
    item(
      'garden',
      'garden-target',
      'Im Herbst die alten Bäume schneiden, danach die Äpfel <b>lagern</b> und den Rest verschenken',
    ),
    ...filler('garden', 25, 50),
    item('garden', 'garden-last', 'Apfelmus mit äpfeln'),
  ],
};

async function mockServer(page: Page): Promise<{ searches: string[] }> {
  const searches: string[] = [];
  await page.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/v1/auth/session')
      return route.fulfill({
        json: {
          accountId: 'a',
          defaultStreamId: 'home',
          authenticationGeneration: '1',
          sessionExpiresAt: '2030-01-01T00:00:00Z',
        },
      });
    if (path === '/v1/streams') return route.fulfill({ json: { streams } });
    const entries = /^\/v1\/streams\/([^/]+)\/entries$/u.exec(path);
    if (entries) {
      const list = data[entries[1]!] ?? [];
      return route.fulfill({
        json: {
          precondition: `p-${entries[1]}`,
          revision: '0',
          orderRevision: '0',
          order: list.map((entry) => entry.entryId),
          entries: list,
        },
      });
    }
    if (path === '/v1/search') {
      const q = url.searchParams.get('q') ?? '';
      searches.push(q);
      const needle = q.toLocaleLowerCase('de');
      const hits = streams.flatMap((stream) =>
        data[stream.streamId]!.filter((entry) =>
          entry.content.text.toLocaleLowerCase('de').includes(needle),
        ).map((entry) => ({
          streamId: stream.streamId,
          streamName: stream.name,
          entryId: entry.entryId,
          type: entry.type,
          checked: entry.type === 'item' ? !!entry.content.checked : null,
          text: entry.content.text,
        })),
      );
      return route.fulfill({
        headers: { 'cache-control': 'no-store' },
        json: { hits, truncated: false },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  return { searches };
}

async function noHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [390, 1200]) {
  test(`content hit opens the stream at the entry with hit navigation at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 760 });
    const { searches } = await mockServer(page);
    await page.goto('/');
    const names = page.getByRole('list', { name: 'Streams' });
    // ADR-36 (#283 part 2): each row now also has an „Optionen für …“ menu
    // button next to the open button.
    await expect(names.getByRole('button')).toHaveCount(4);

    const box = page.getByRole('searchbox', {
      name: 'Streams und Einträge durchsuchen',
    });
    await box.fill('äpfel');
    // #328: no name contains „äpfel“ → the stream list renders nothing
    // (no empty message), not even one `li`.
    await expect(names.locator('li')).toHaveCount(0);
    const section = page.getByRole('region', { name: 'In Einträgen' });
    const hits = section.getByRole('list', { name: 'Treffer in Einträgen' });
    // #328 review: no FAB padding gap between the search box and the
    // content hits when no stream matches.
    await expect(section).toBeVisible();
    const gap =
      (await section.boundingBox())!.y -
      ((await box.boundingBox())!.y + (await box.boundingBox())!.height);
    expect(gap).toBeLessThan(48);
    await expect(hits.getByRole('button')).toHaveCount(4);
    expect(searches).toEqual(['äpfel']);
    const rows = hits.getByRole('button');
    await expect(rows.nth(0)).toContainText('Einkauf');
    await expect(rows.nth(0)).toContainText('Erledigt');
    await expect(rows.nth(1)).toContainText('Garten');
    await expect(rows.nth(1)).toContainText('Überschrift');
    // Snippet: cut with ellipsis, markup shown as text, hit marked.
    const target = rows.nth(2);
    await expect(target).toContainText('…');
    await expect(target).toContainText('<b>lagern</b>');
    await expect(target.locator('b')).toHaveCount(0);
    await expect(target.locator('mark')).toHaveText(['Äpfel']);
    await noHorizontalOverflow(page);

    await target.click();
    await expect(page.locator('.stream-title')).toHaveText('Garten');
    const input = page.getByRole('searchbox', {
      name: 'Einträge und Überschriften suchen',
    });
    await expect(input).toHaveValue('äpfel');
    // Hits in Garten: heading, target, last entry → the target is hit 2.
    await expect(page.getByTestId('match-count')).toHaveText('2/3');
    const active = page.locator(
      'li[data-entry-id="garden-target"] mark.active-match',
    );
    await expect(active).toHaveText('Äpfel');
    await expect(active).toBeInViewport();
    // Keyboard lands on the hit navigation; Enter goes to the next hit.
    const next = page.getByRole('button', { name: 'Nächster Treffer' });
    await expect(next).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('match-count')).toHaveText('3/3');
    await expect(
      page.locator('li[data-entry-id="garden-last"] mark.active-match'),
    ).toBeInViewport();

    // Back first closes the stream search (#199), then returns to the
    // overview, which keeps the query and its results.
    await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
    await expect(input).toHaveCount(0);
    await page.getByRole('button', { name: 'Zurück zur Streamliste' }).click();
    await expect(box).toHaveValue('äpfel');
    await expect(hits.getByRole('button')).toHaveCount(4);
  });
}

test('content search is usable by keyboard and fits 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mockServer(page);
  await page.goto('/');
  const box = page.getByRole('searchbox', {
    name: 'Streams und Einträge durchsuchen',
  });
  await box.fill('ernten');
  const hits = page
    .getByRole('region', { name: 'In Einträgen' })
    .getByRole('list', { name: 'Treffer in Einträgen' });
  await expect(hits.getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('status')).toContainText('1 Treffer');
  await noHorizontalOverflow(page);
  const hitBox = (await hits.getByRole('button').boundingBox())!;
  expect(hitBox.height).toBeGreaterThanOrEqual(44);
  expect(hitBox.x + hitBox.width).toBeLessThanOrEqual(320);
  await hits.getByRole('button').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.stream-title')).toHaveText('Garten');
  await expect(page.getByTestId('match-count')).toHaveText('1/1');
  await expect(
    page.locator('li[data-entry-id="garden-h"] mark.active-match'),
  ).toHaveText('ernten');
});
