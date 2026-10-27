import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { type Storage } from '../src/storage/index.js';
import { startServer } from '../src/server-bootstrap.js';

describe('executable server bootstrap', () => {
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
      expect(error).toHaveBeenCalledExactlyOnceWith('Server startup failed.');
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
      expect(error).toHaveBeenCalledExactlyOnceWith('Server startup failed.');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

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
    'emits only the fixed startup message when %s fails',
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

        expect(error).toHaveBeenCalledExactlyOnceWith('Server startup failed.');
        expect(setExitCode).toHaveBeenCalledExactlyOnceWith(1);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});
