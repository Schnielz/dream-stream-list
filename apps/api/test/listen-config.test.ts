import { describe, expect, it } from 'vitest';
import { readListenConfig } from '../src/listen-config.js';

describe('listen configuration', () => {
  it('preserves loopback ephemeral defaults for existing callers', () => {
    expect(readListenConfig({})).toEqual({ host: '127.0.0.1', port: 0 });
  });
  it('supports a fixed loopback port behind a private Compose proxy', () => {
    expect(readListenConfig({ DREAM_STREAM_PORT: '3000' })).toEqual({
      host: '127.0.0.1',
      port: 3000,
    });
  });
  it('permits an explicit bridge-network listener only when requested', () => {
    expect(
      readListenConfig({
        DREAM_STREAM_HOST: '0.0.0.0',
        DREAM_STREAM_PORT: '3000',
      }),
    ).toEqual({ host: '0.0.0.0', port: 3000 });
    expect(readListenConfig({ DREAM_STREAM_PORT: '65535' }).port).toBe(65535);
  });
  it.each(['', 'localhost', '::', 'host.example', ' 0.0.0.0'])(
    'rejects an unsupported host %j',
    (host) => {
      expect(() => readListenConfig({ DREAM_STREAM_HOST: host })).toThrow();
    },
  );
  it.each(['-1', '65536', '3.5', '', '3000oops', ' 3000', '03000'])(
    'rejects an invalid port %j',
    (port) => {
      expect(() => readListenConfig({ DREAM_STREAM_PORT: port })).toThrow();
    },
  );
});
