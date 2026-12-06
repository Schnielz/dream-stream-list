import type { Page } from '@playwright/test';

/**
 * #199: mock API with two streams (overview list, content search) and
 * delete with a five-second undo. Synthetic texts only.
 */
export interface MockEntry {
  entryId: string;
  streamId: string;
  type: 'item' | 'heading';
  createdAt: string;
  content: { text: string; checked?: boolean };
}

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

export const STREAMS = [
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

export async function mockStreams(
  page: Page,
  options: { undoMs?: number; fillerRows?: number } = {},
): Promise<{ mutations: { kind: string }[] }> {
  const data: Record<string, MockEntry[]> = {
    home: [
      item('home', 'milk', 'Milch'),
      item('home', 'bread', 'Brot', true),
      item('home', 'apples', 'Grüne Äpfel kaufen'),
    ],
    garden: [
      item('garden', 'mow', 'Rasen mähen'),
      item('garden', 'cut', 'Äpfel ernten'),
      item('garden', 'water', 'Pflanzen gießen', true),
      item('garden', 'seed', 'Saatgut bestellen'),
      ...Array.from({ length: options.fillerRows ?? 3 }, (_, i) =>
        item('garden', `fill-${i}`, `Füllzeile ${i}`),
      ),
    ],
  };
  const versions: Record<string, number> = { home: 1, garden: 1 };
  const mutations: { kind: string }[] = [];
  await page.route('**/v1/**', async (route) => {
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
    if (path === '/v1/streams')
      return route.fulfill({ json: { streams: STREAMS } });
    const images = /^\/v1\/streams\/([^/]+)\/images$/u.exec(path);
    if (images)
      return route.fulfill({
        json: { revision: String(versions[images[1]!] ?? 0), images: [] },
      });
    const entries = /^\/v1\/streams\/([^/]+)\/entries$/u.exec(path);
    if (entries) {
      const id = entries[1]!;
      const list = data[id] ?? [];
      return route.fulfill({
        json: {
          precondition: `p-${id}-${versions[id]}`,
          revision: String(versions[id]),
          orderRevision: String(versions[id]),
          order: list.map((entry) => entry.entryId),
          entries: list,
        },
      });
    }
    const mutation = /^\/v1\/streams\/([^/]+)\/mutations$/u.exec(path);
    if (mutation) {
      const id = mutation[1]!;
      const body = route.request().postDataJSON() as {
        operationId: string;
        command: { kind: string; entryIds?: string[]; entryId?: string };
      };
      mutations.push(body.command);
      const removed =
        body.command.kind === 'deleteMany'
          ? (body.command.entryIds ?? [])
          : body.command.kind === 'delete'
            ? [body.command.entryId!]
            : [];
      data[id] = data[id]!.filter((entry) => !removed.includes(entry.entryId));
      versions[id]!++;
      return route.fulfill({
        json: {
          operationId: body.operationId,
          outcome: 'applied',
          precondition: `p-${id}-${versions[id]}`,
          undo: removed.length
            ? {
                deleteOperationId: body.operationId,
                expiresAt: new Date(
                  Date.now() + (options.undoMs ?? 5_000),
                ).toISOString(),
              }
            : null,
        },
      });
    }
    if (path === '/v1/search') {
      const needle = (url.searchParams.get('q') ?? '').toLocaleLowerCase('de');
      const hits = STREAMS.flatMap((stream) =>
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
  return { mutations };
}

/** Opens a stream from the overview list by its name. */
export async function openStream(page: Page, name: string): Promise<void> {
  await page
    .getByRole('list', { name: 'Streams' })
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .click();
  await page.locator('.stream-title', { hasText: name }).waitFor();
}

/** Starts selection mode with a long press on an entry's text. */
export async function longPress(page: Page, entryId: string): Promise<void> {
  const text = page.locator(`li[data-entry-id="${entryId}"] .entry-text`);
  await text.scrollIntoViewIfNeeded();
  const box = (await text.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + box.height / 2);
  await page.mouse.down();
  await page.locator('.selection-bar').waitFor();
  await page.mouse.up();
}

/** Focus is somewhere meaningful, never on <body>. */
export function focusOnBody(page: Page): Promise<boolean> {
  return page.evaluate(
    () => !document.activeElement || document.activeElement === document.body,
  );
}

export async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['SHOTS_DIR'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}
