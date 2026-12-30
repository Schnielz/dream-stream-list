import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi, type Mock } from 'vitest';
import { type Storage } from '../src/storage/index.js';
import { startServer } from '../src/server-bootstrap.js';

function expectStartupFailure(
  error: Mock<(...data: unknown[]) => void>,
  baits: readonly string[],
) {
  expect(error).toHaveBeenCalledOnce();
  const [line, ...rest] = error.mock.calls[0] as [string, ...unknown[]];
  expect(rest).toEqual([]);
  expect(line.startsWith('Server startup failed. {"name":"')).toBe(true);
  for (const bait of baits) expect(line).not.toContain(bait);
}

describe('executable server bootstrap', () => {
  it('writes server error lines of the app to the error output', async () => {
    const error = vi.fn();
    let logError: ((line: string) => void) | undefined;
    const directory = mkdtempSync(join(tmpdir(), 'dream-stream-server-'));

    try {
      await startServer({
        console: { error, log: vi.fn() },
        dependencies: {
          openStorage: () => ({}) as Storage,
          buildApp: (options) => {
            logError = options.logError;
            throw new Error('stop after wiring');
          },
        },
        environment: {
          DREAM_STREAM_DATABASE_PATH: join(directory, 'dream-stream.sqlite'),
        },
        setExitCode: vi.fn(),
      });
      error.mockClear();
      logError?.('{"error":{}}');

      expect(error).toHaveBeenCalledExactlyOnceWith('{"error":{}}');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    { DREAM_STREAM_PORT: 'invalid' },
    { DREAM_STREAM_HOST: 'host.example' },
  ])(
    'validates listener configuration before opening storage',
    async (environment) => {
      const openStorage = vi.fn();
      const error = vi.fn();
      const exit = vi.fn();
      await startServer({
        dependencies: { openStorage },
        environment,
        console: { error, log: vi.fn() },
        setExitCode: exit,
      });
      expect(openStorage).not.toHaveBeenCalled();
      expectStartupFailure(error, ['host.example']);
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    },
  );
  it('validates the application origin before opening a database', async () => {
    const error = vi.fn();
    const openStorage = vi.fn(() => {
      throw new Error('storage must not open');
    });
    const directory = mkdtempSync(join(tmpdir(), 'dream-stream-server-'));

    try {
      await startServer({
        console: { error, log: vi.fn() },
        dependencies: { openStorage },
        environment: {
          DREAM_STREAM_APPLICATION_ORIGIN: 'http://unsafe.example',
          DREAM_STREAM_DATABASE_PATH: join(directory, 'dream-stream.sqlite'),
        },
        setExitCode: vi.fn(),
      });

      expect(openStorage).not.toHaveBeenCalled();
      expectStartupFailure(error, ['unsafe.example', 'storage must not open']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    ['missing', null],
    ['short', 'too-short-media-key'],
  ])(
    'refuses a %s media key file before opening storage, without printing it',
    async (_label, key) => {
      const error = vi.fn();
      const log = vi.fn();
      const openStorage = vi.fn();
      const directory = mkdtempSync(join(tmpdir(), 'dream-stream-server-'));
      const keyFile = join(directory, 'media_internal_key');
      if (key !== null) writeFileSync(keyFile, `${key}\n`);
      try {
        await startServer({
          console: { error, log },
          dependencies: { openStorage },
          environment: {
            DREAM_STREAM_DATABASE_PATH: join(directory, 'dream-stream.sqlite'),
            DREAM_STREAM_MEDIA_ORIGIN: 'http://media:3002',
            DREAM_STREAM_MEDIA_INTERNAL_KEY_FILE: keyFile,
          },
          setExitCode: vi.fn(),
        });
        expect(openStorage).not.toHaveBeenCalled();
        expectStartupFailure(error, ['too-short', directory]);
        expect(
          JSON.stringify([error.mock.calls, log.mock.calls]),
        ).not.toContain('too-short');
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it.each([
    [
      'security configuration',
      {
        readRuntimeSecurityConfig: () => {
          throw new Error('correct horse battery staple');
        },
      },
    ],
    [
      'storage construction',
      {
        openStorage: () => {
          throw new Error('session-id');
        },
      },
    ],
    [
      'application construction',
      {
        openStorage: () => ({}) as Storage,
        buildApp: () => {
          throw new Error('entry body');
        },
      },
    ],
  ])(
    'reports class and locations but no message when %s fails',
    async (_label, dependencies) => {
      const error = vi.fn();
      const setExitCode = vi.fn();
      const directory = mkdtempSync(join(tmpdir(), 'dream-stream-server-'));

      try {
        await startServer({
          console: { error, log: vi.fn() },
          dependencies,
          environment: {
            DREAM_STREAM_DATABASE_PATH: join(directory, 'dream-stream.sqlite'),
          },
          setExitCode,
        });

        expectStartupFailure(error, [
          'correct horse',
          'session-id',
          'entry body',
          directory,
        ]);
        expect(setExitCode).toHaveBeenCalledExactlyOnceWith(1);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});
