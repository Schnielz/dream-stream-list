/* global window, Blob, IDBObjectStore, IDBFactory, DOMException, indexedDB */
import process from 'node:process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Exercise the actual cache implementation against Chromium IndexedDB.
test('transfer fences survive reopen, logout and account changes without replacement', async () => {
  const bundle = await build({
    stdin: {
      contents:
        "import { OfflineCache } from './apps/web/src/app/offline-cache.ts'; window.TestCache = OfflineCache;",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/chromium',
  });
  try {
    const page = await browser.newPage();
    await page.route('https://cache-test.invalid/**', (route) =>
      route.fulfill({ status: 200, body: '<!doctype html>' }),
    );
    await page.goto('https://cache-test.invalid/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const result = await page.evaluate(async () => {
      const account = (accountId) => ({
        accountId,
        username: accountId,
        defaultStreamId: 'source',
        authenticationGeneration: '1',
        sessionExpiresAt: '2030-01-01T00:00:00Z',
      });
      const fence = {
        accountId: 'a',
        operationId: 'op-1',
        sourceStreamId: 'source',
        targetStreamIds: ['target'],
      };
      const cache = new window.TestCache();
      await cache.claim(account('a'));
      const created = await cache.transferFenceCreate(fence);
      const duplicate = await cache.transferFenceCreate({
        ...fence,
        operationId: 'op-2',
      });
      await cache.wipe();
      const reopened = new window.TestCache();
      await reopened.claim(account('b'));
      const foreign = await reopened.transferFenceRead('b');
      await reopened.claim(account('a'));
      const restored = await reopened.transferFenceRead('a');
      return { created, duplicate, foreign, restored };
    });
    assert.deepEqual(result, {
      created: true,
      duplicate: false,
      foreign: null,
      restored: {
        accountId: 'a',
        operationId: 'op-1',
        sourceStreamId: 'source',
        targetStreamIds: ['target'],
      },
    });
  } finally {
    await browser.close();
  }
});

test('fences gate all cache data and reject pre-transfer tickets after atomic settlement', async () => {
  const bundle = await build({
    stdin: {
      contents:
        "import { OfflineCache } from './apps/web/src/app/offline-cache.ts'; window.TestCache = OfflineCache;",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/chromium',
  });
  try {
    const context = await browser.newContext();
    await context.route('https://cache-test.invalid/**', (route) =>
      route.fulfill({ status: 200, body: '<!doctype html>' }),
    );
    const page = await context.newPage();
    await page.goto('https://cache-test.invalid/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const result = await page.evaluate(async () => {
      const cache = new window.TestCache();
      await cache.claim({ accountId: 'a' });
      await cache.saveStreams('a', [
        { streamId: 'source' },
        { streamId: 'target' },
      ]);
      await cache.saveEntries('a', 'source', [{ entryId: 'original' }]);
      await cache.saveImageIndex('a', 'source', {
        images: [{ imageId: 'image' }],
      });
      await cache.saveThumbnail('a', 'source', 'image', new Blob(['bytes']));
      const ticket = await cache.captureTicket('a', 'source');
      const fence = {
        accountId: 'a',
        operationId: 'op',
        sourceStreamId: 'source',
        targetStreamIds: ['target'],
      };
      await cache.transferFenceCreate(fence);
      const blocked = [
        await cache.readEntries('a', 'source'),
        await cache.readImageIndex('a', 'source'),
        await cache.readThumbnail('a', 'source', 'image'),
      ];
      await cache.saveEntries('a', 'target', [{ entryId: 'stale' }]);
      const targetBlocked = await cache.readEntries('a', 'target');
      // Inject an actual transaction failure, not a cache service mock.
      const original = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function (key) {
        if (this.name === 'entries') throw new Error('disk failure');
        return original.call(this, key);
      };
      const failed = await cache.transferFenceSettle('a', 'op', 'applied');
      IDBObjectStore.prototype.delete = original;
      const retained = await cache.transferFenceRead('a');
      const settled = await cache.transferFenceSettle('a', 'op', 'applied');
      await cache.saveEntries(
        'a',
        'source',
        [{ entryId: 'late' }],
        undefined,
        null,
        ticket,
      );
      await cache.saveImageIndex(
        'a',
        'source',
        { images: [{ imageId: 'late' }] },
        ticket,
      );
      await cache.saveThumbnail(
        'a',
        'source',
        'late',
        new Blob(['late']),
        ticket,
      );
      return {
        blocked,
        targetBlocked,
        failed,
        retained: retained?.operationId,
        settled,
        valid: await cache.ticketValid(ticket),
        entries: await cache.readEntries('a', 'source'),
        images: await cache.readImageIndex('a', 'source'),
        thumbnail: await cache.readThumbnail('a', 'source', 'image'),
        lateThumbnail: await cache.readThumbnail('a', 'source', 'late'),
        fence: await cache.transferFenceRead('a'),
      };
    });
    assert.deepEqual(result, {
      blocked: [null, null, null],
      targetBlocked: null,
      failed: false,
      retained: 'op',
      settled: true,
      valid: false,
      entries: null,
      images: null,
      thumbnail: null,
      lateThumbnail: null,
      fence: null,
    });
  } finally {
    await browser.close();
  }
});

test('two current tabs fence stale writers, isolate accounts and reject a recreated database incarnation', async () => {
  const bundle = await build({
    stdin: {
      contents:
        "import { OfflineCache } from './apps/web/src/app/offline-cache.ts'; window.TestCache = OfflineCache;",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/chromium',
  });
  try {
    const context = await browser.newContext();
    await context.route('https://cache-test.invalid/**', (route) =>
      route.fulfill({ status: 200, body: '<!doctype html>' }),
    );
    const first = await context.newPage(),
      second = await context.newPage();
    for (const page of [first, second]) {
      await page.goto('https://cache-test.invalid/');
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
    }
    await first.evaluate(async () => {
      window.cache = new window.TestCache();
      await window.cache.claim({ accountId: 'a' });
      window.ticket = await window.cache.captureTicket('a', 'source');
      await window.cache.saveEntries('a', 'source', [{ entryId: 'old' }]);
    });
    await second.evaluate(async () => {
      window.cache = new window.TestCache();
      await window.cache.transferFenceCreate({
        accountId: 'a',
        operationId: 'op',
        sourceStreamId: 'source',
        targetStreamIds: ['target'],
      });
    });
    assert.equal(
      await first.evaluate(() => window.cache.readEntries('a', 'source')),
      null,
    );
    assert.equal(
      await second.evaluate(() =>
        window.cache.transferFenceSettle('a', 'op', 'applied'),
      ),
      true,
    );
    // Another tab can settle the same proven outcome without deleting a newer operation.
    assert.equal(
      await first.evaluate(() =>
        window.cache.transferFenceSettle('a', 'op', 'applied'),
      ),
      true,
    );
    await first.evaluate(() =>
      window.cache.saveEntries(
        'a',
        'source',
        [{ entryId: 'stale' }],
        undefined,
        null,
        window.ticket,
      ),
    );
    assert.equal(
      await second.evaluate(() => window.cache.readEntries('a', 'source')),
      null,
    );
    await second.evaluate(async () => {
      await window.cache.claim({ accountId: 'b' });
      await window.cache.saveEntries('b', 'source', [{ entryId: 'private-b' }]);
    });
    assert.equal(
      await first.evaluate(() => window.cache.readEntries('a', 'source')),
      null,
    );
    await first.evaluate(async () => {
      await window.cache.claim({ accountId: 'a' });
      window.ticket = await window.cache.captureTicket('a', 'source');
    });
    await second.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const request = indexedDB.deleteDatabase('dream-stream-offline');
          request.onsuccess = resolve;
          request.onerror = reject;
        }),
    );
    const result = await first.evaluate(async () => {
      await window.cache.claim({ accountId: 'a' });
      await window.cache.saveEntries(
        'a',
        'source',
        [{ entryId: 'from-deleted-db' }],
        undefined,
        null,
        window.ticket,
      );
      return {
        valid: await window.cache.ticketValid(window.ticket),
        entries: await window.cache.readEntries('a', 'source'),
      };
    });
    assert.deepEqual(result, { valid: false, entries: null });
  } finally {
    await browser.close();
  }
});

test('blocked and synchronously failed opens recover without leaking late connections', async () => {
  const bundle = await build({
    stdin: {
      contents:
        "import { OfflineCache } from './apps/web/src/app/offline-cache.ts'; window.TestCache = OfflineCache;",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
  });
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/chromium',
  });
  try {
    const page = await browser.newPage();
    await page.route('https://cache-test.invalid/**', (route) =>
      route.fulfill({ status: 200, body: '<!doctype html>' }),
    );
    await page.goto('https://cache-test.invalid/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const result = await page.evaluate(async () => {
      const cache = new window.TestCache();
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function () {
        throw new DOMException('denied', 'SecurityError');
      };
      const denied = await cache.owner();
      IDBFactory.prototype.open = open;
      const old = await new Promise((resolve, reject) => {
        const request = indexedDB.open('dream-stream-offline', 4);
        request.onsuccess = () => resolve(request.result);
        request.onerror = reject;
      });
      // Deliberately keep the old connection open until onblocked resolves.
      const blocked = await cache.owner();
      old.close();
      await cache.claim({ accountId: 'a' });
      const owner = await cache.owner();
      const unowned = await cache.captureTicket(
        'not-the-cache-owner',
        'source',
      );
      const unownedFreshUsable = await cache.ticketValid(unowned, true);
      const unownedCacheBlocked = !(await cache.ticketValid(unowned));
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        if (this.name === 'transferFences')
          throw new DOMException('read denied', 'UnknownError');
        return get.call(this, key);
      };
      const unavailableTicket = await cache.captureTicket('a', 'source');
      const onlineUsable = await cache.ticketValid(unavailableTicket, true);
      IDBObjectStore.prototype.get = get;
      const recoveredRejectsOldRead = !(await cache.ticketValid(
        unavailableTicket,
        true,
      ));
      // Both the live and abandoned successful open must release on deletion.
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase('dream-stream-offline');
        request.onsuccess = resolve;
        request.onerror = reject;
      });
      return {
        denied,
        blocked,
        owner: owner?.accountId,
        unavailableTicket,
        onlineUsable,
        recoveredRejectsOldRead,
        unownedFreshUsable,
        unownedCacheBlocked,
      };
    });
    assert.deepEqual(result, {
      denied: null,
      blocked: null,
      owner: 'a',
      unavailableTicket: null,
      onlineUsable: true,
      recoveredRejectsOldRead: true,
      unownedFreshUsable: true,
      unownedCacheBlocked: true,
    });
  } finally {
    await browser.close();
  }
});
