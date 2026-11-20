import { execFileSync } from 'node:child_process';
import { createECDH, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type {
  OnlineCommand,
  StreamEntriesResponse,
} from '@dream-stream/contracts';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { openStorage, type Storage } from '../src/storage/index.js';
import { generateVapidKeys } from '../src/push/web-push-crypto.js';

it('restores a live application snapshot in isolation and fences pre-restore writers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dream-stream-restore-'));
  const sourcePath = join(dir, 'source.sqlite');
  const backupPath = join(dir, 'snapshot.sqlite');
  const restoredPath = join(dir, 'restored.sqlite');
  const origin = 'https://dream-stream.invalid';
  type App = ReturnType<typeof buildApp>;
  const apps: App[] = [];
  const storages = new Map<App, Storage>();
  const start = (databasePath: string) => {
    const storage = openStorage({ databasePath });
    const app = buildApp({ storage });
    apps.push(app);
    storages.set(app, storage);
    return app;
  };
  const login = async (app: App, username: string, register = false) => {
    const payload = { username, password: 'test password' };
    if (register) {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/auth/register',
            headers: { origin },
            payload,
          })
        ).statusCode,
      ).toBe(201);
    }
    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      headers: { origin },
      payload,
    });
    expect(response.statusCode).toBe(200);
    const cookie = response.cookies
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
    const csrf = response.cookies.find(
      (c) => c.name === 'dream_stream_csrf',
    )!.value;
    return {
      streamId: response.json<{ defaultStreamId: string }>().defaultStreamId,
      headers: { origin, cookie, 'x-dream-stream-csrf': csrf },
    };
  };
  type User = Awaited<ReturnType<typeof login>>;
  const read = async (app: App, user: User) => {
    const response = await app.inject({
      method: 'GET',
      url: `/v1/streams/${user.streamId}/entries`,
      headers: user.headers,
    });
    expect(response.statusCode).toBe(200);
    return response.json<StreamEntriesResponse>();
  };
  const mutate = (
    app: App,
    user: User,
    precondition: string,
    command: OnlineCommand,
  ) =>
    app.inject({
      method: 'POST',
      url: `/v1/streams/${user.streamId}/mutations`,
      headers: user.headers,
      payload: { operationId: randomUUID(), precondition, command },
    });
  const send = async (app: App, user: User, command: OnlineCommand) => {
    expect(
      (await mutate(app, user, (await read(app, user)).precondition, command))
        .statusCode,
    ).toBe(200);
  };
  try {
    const source = start(sourcePath);
    const alice = await login(source, 'BackupAlice', true);
    const bob = await login(source, 'BackupBob', true);
    await send(source, alice, {
      kind: 'create',
      type: 'item',
      content: {
        text: 'First',
        checked: true,
        price: { amountMinor: 1299, currency: 'EUR' },
        due: { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' },
        remind: { before: { value: 1, unit: 'days' }, zone: 'Europe/Berlin' },
      },
    });
    // #262: personal reminder, push device and VAPID key are in the backup.
    const firstId = (await read(source, alice)).entries[0]!.entryId;
    expect(
      (
        await source.inject({
          method: 'PUT',
          url: `/v1/streams/${alice.streamId}/entries/${firstId}/personal-reminder`,
          headers: alice.headers,
          payload: {
            before: { value: 2, unit: 'hours' },
            zone: 'America/Los_Angeles',
          },
        })
      ).statusCode,
    ).toBe(200);
    const device = createECDH('prime256v1');
    device.generateKeys();
    expect(
      (
        await source.inject({
          method: 'PUT',
          url: '/v1/account/push-subscriptions',
          headers: alice.headers,
          payload: {
            endpoint: 'https://fcm.googleapis.com/fcm/send/backup-device',
            keys: {
              p256dh: device.getPublicKey().toString('base64url'),
              auth: Buffer.alloc(16, 3).toString('base64url'),
            },
            zone: 'Europe/Berlin',
          },
        })
      ).statusCode,
    ).toBe(200);
    const vapid = storages
      .get(source)!
      .vapidKeys(generateVapidKeys, new Date().toISOString());
    await send(source, alice, {
      kind: 'create',
      type: 'heading',
      content: { text: 'Second' },
    });
    const initial = await read(source, alice);
    await send(source, alice, {
      kind: 'reorder',
      order: [...initial.order].reverse(),
    });
    await send(source, bob, {
      kind: 'create',
      type: 'item',
      content: { text: 'Private', checked: false },
    });
    const savedAlice = await read(source, alice);
    const savedBob = await read(source, bob);
    expect(savedAlice.order).toEqual([...initial.order].reverse());
    expect(
      savedAlice.entries.every((entry) => entry.createdAt.length > 0),
    ).toBe(true);
    expect(existsSync(sourcePath + '-wal')).toBe(true);
    expect(statSync(sourcePath + '-wal').size).toBeGreaterThan(0);
    execFileSync('python3', [
      resolve('scripts/backup_snapshot.py'),
      sourcePath,
      backupPath,
    ]);
    expect(() =>
      execFileSync(
        'python3',
        [resolve('scripts/backup_snapshot.py'), sourcePath, backupPath],
        { stdio: 'pipe' },
      ),
    ).toThrow();
    await send(source, alice, {
      kind: 'create',
      type: 'heading',
      content: { text: 'After backup' },
    });
    const later = await read(source, alice);
    expect(later.entries).toHaveLength(3);
    copyFileSync(backupPath, restoredPath);
    const restored = start(restoredPath);
    const restoredAlice = await login(restored, 'BackupAlice');
    const restoredBob = await login(restored, 'BackupBob');
    expect(restoredAlice.streamId).toBe(alice.streamId);
    expect(restoredBob.streamId).toBe(bob.streamId);
    const recoveredAlice = await read(restored, restoredAlice);
    const recoveredBob = await read(restored, restoredBob);
    expect(recoveredAlice.entries).toEqual(savedAlice.entries);
    // #202/#125: price and due date survive snapshot and restore.
    expect(
      recoveredAlice.entries.find((entry) => entry.type === 'item')?.content,
    ).toEqual({
      text: 'First',
      checked: true,
      price: { amountMinor: 1299, currency: 'EUR' },
      due: { at: '2026-11-17T13:30:00Z', zone: 'Europe/Berlin' },
      remind: { before: { value: 1, unit: 'days' }, zone: 'Europe/Berlin' },
    });
    const personal = await restored.inject({
      method: 'GET',
      url: `/v1/streams/${alice.streamId}/personal-reminders`,
      headers: restoredAlice.headers,
    });
    expect(personal.json()).toEqual({
      reminders: [
        {
          entryId: firstId,
          before: { value: 2, unit: 'hours' },
          zone: 'America/Los_Angeles',
        },
      ],
    });
    expect(
      storages.get(restored)!.vapidKeys(() => {
        throw new Error('restored key must be reused');
      }, new Date().toISOString()),
    ).toEqual(vapid);
    const restoredDb = new Database(restoredPath, { readonly: true });
    try {
      expect(
        restoredDb
          .prepare('SELECT COUNT(*) AS n FROM push_subscriptions')
          .get(),
      ).toEqual({ n: 1 });
    } finally {
      restoredDb.close();
    }
    expect(recoveredAlice.order).toEqual(savedAlice.order);
    expect(recoveredBob.entries).toEqual(savedBob.entries);
    expect(recoveredBob.order).toEqual(savedBob.order);
    expect(recoveredAlice.revision).toBe(savedAlice.revision);
    expect(recoveredAlice.precondition).not.toBe(savedAlice.precondition);
    expect(
      (
        await restored.inject({
          method: 'GET',
          url: `/v1/streams/${alice.streamId}/entries`,
          headers: restoredBob.headers,
        })
      ).statusCode,
    ).toBe(403);
    for (const token of [savedAlice.precondition, later.precondition]) {
      expect(
        (
          await mutate(restored, restoredAlice, token, {
            kind: 'delete',
            entryId: savedAlice.order[0]!,
          })
        ).statusCode,
      ).toBe(409);
    }
    expect((await read(restored, restoredAlice)).entries).toEqual(
      savedAlice.entries,
    );
    await restored.close();
    const restarted = start(restoredPath);
    const afterRestart = await read(restarted, restoredAlice);
    expect(afterRestart.entries).toEqual(savedAlice.entries);
    expect(afterRestart.order).toEqual(savedAlice.order);
    expect(afterRestart.precondition).not.toBe(recoveredAlice.precondition);
    expect(
      (
        await mutate(restarted, restoredAlice, recoveredAlice.precondition, {
          kind: 'delete',
          entryId: savedAlice.order[0]!,
        })
      ).statusCode,
    ).toBe(409);
    expect((await read(restarted, restoredAlice)).entries).toEqual(
      savedAlice.entries,
    );
    expect((await read(source, alice)).entries).toEqual(later.entries);
    await send(restarted, restoredAlice, {
      kind: 'create',
      type: 'heading',
      content: { text: 'Fresh after restore' },
    });
    expect((await read(restarted, restoredAlice)).entries).toHaveLength(3);
  } finally {
    for (const app of apps.reverse()) await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
