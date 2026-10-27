export function readListenConfig(environment: NodeJS.ProcessEnv): {
  host: string;
  port: number;
} {
  const host = environment['DREAM_STREAM_HOST'] ?? '127.0.0.1';
  if (host !== '127.0.0.1' && host !== '0.0.0.0') {
    throw new Error('DREAM_STREAM_HOST must be 127.0.0.1 or 0.0.0.0.');
  }
  const value = environment['DREAM_STREAM_PORT'];
  if (value === undefined) return { host, port: 0 };
  if (!/^(0|[1-9][0-9]*)$/u.test(value) || Number(value) > 65535) {
    throw new Error('DREAM_STREAM_PORT must be an integer from 0 to 65535.');
  }
  return { host, port: Number(value) };
}
