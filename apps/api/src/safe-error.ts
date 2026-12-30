/**
 * Error descriptions for logs (#410). Error messages may carry user input,
 * tokens or entry texts, so only class, code and code locations get out.
 */
export interface SafeError {
  name: string;
  code?: string;
  at: string[];
  cause?: SafeError;
}

const MAX_FRAMES = 8;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/u;
const FRAME =
  /^ {4}at (?:(?:async )?(?:new )?(.+?) \()?([^()]+):(\d+):(\d+)\)?$/u;
const FUNCTION_NAME = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$#][\w$]*)*$/u;
const NODE_PATH = /^node:[\w./]+$/u;
const REPOSITORY_PATH = /^(?:apps|packages|node_modules)\/[\w@.+~%/-]+$/u;

export function describeSafeError(error: unknown): SafeError {
  if (!isError(error)) return { name: 'NonError', at: [] };
  const described = describeOne(error);
  const cause = read(error, 'cause');
  if (cause !== undefined)
    described.cause = isError(cause)
      ? describeOne(cause)
      : { name: 'NonError', at: [] };
  return described;
}

export function formatSafeErrorForConsole(
  message: string,
  error: unknown,
): string {
  return `${message} ${JSON.stringify(describeSafeError(error))}`;
}

function describeOne(error: object): SafeError {
  const name = read(error, 'name');
  const code = read(error, 'code');
  return {
    name: typeof name === 'string' && NAME.test(name) ? name : 'Error',
    ...(typeof code === 'string' && CODE.test(code) ? { code } : {}),
    at: locations(read(error, 'stack'), read(error, 'message')),
  };
}

function isError(value: unknown): value is Error {
  try {
    return value instanceof Error;
  } catch {
    return false;
  }
}

function read(source: object, key: string): unknown {
  try {
    return (source as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/**
 * V8 starts `stack` with the message, which may span lines and imitate frames.
 * Only the lines after it count; if it cannot be found there are none.
 */
function locations(stack: unknown, message: unknown): string[] {
  if (typeof stack !== 'string' || typeof message !== 'string') return [];
  let start: number;
  if (message === '') {
    // The stack must start with a bare class name, not with an older message.
    start = /^[\w$]+(?: \[\w+\])?(?=\n {4}at )/u.exec(stack)?.[0].length ?? -1;
  } else {
    const index = stack.indexOf(message);
    start = index < 0 ? -1 : index + message.length;
  }
  if (start < 0) return [];

  const found: string[] = [];
  // The first element is the rest of the message's last line.
  for (const line of stack.slice(start).split('\n').slice(1)) {
    if (!line.startsWith('    at ') || found.length === MAX_FRAMES) break;
    const location = frameLocation(line);
    if (location !== undefined) found.push(location);
  }
  return found;
}

function frameLocation(line: string): string | undefined {
  const match = FRAME.exec(line);
  if (!match) return undefined;
  const [, name, rawPath, row, column] = match;
  const path = shortenPath(rawPath!);
  if (path === undefined) return undefined;
  const prefix = name && FUNCTION_NAME.test(name) ? `${name} ` : '';
  return `${prefix}${path}:${row}:${column}`;
}

/** Never an absolute path: host directories are cut off or the frame dropped. */
function shortenPath(path: string): string | undefined {
  if (NODE_PATH.test(path)) return path;
  if (!path.startsWith('/') && !path.startsWith('file:///')) return undefined;
  const dependency = path.indexOf('/node_modules/');
  const start =
    dependency >= 0
      ? dependency
      : Math.max(path.lastIndexOf('/apps/'), path.lastIndexOf('/packages/'));
  if (start < 0) return undefined;
  const relative = path.slice(start + 1);
  return REPOSITORY_PATH.test(relative) ? relative : undefined;
}
