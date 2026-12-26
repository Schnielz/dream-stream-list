/** #386: Enter in a list line of the composer or the edit dialog. */
export interface ListEdit {
  readonly start: number;
  readonly end: number;
  readonly insert: string;
}

const PREFIX = /^([-*]|(\d{1,9})\.) +/;

/**
 * The next item, or the removal of an empty item's marker; null when Enter
 * keeps its usual meaning.
 */
export function listEnter(
  text: string,
  start: number,
  end: number,
): ListEdit | null {
  const from = start ? text.lastIndexOf('\n', start - 1) + 1 : 0;
  const newline = text.indexOf('\n', end);
  const to = newline < 0 ? text.length : newline;
  const line = text.slice(from, to);
  const match = PREFIX.exec(line);
  if (!match || start < from + match[0].length) return null;
  if (!line.slice(match[0].length).trim())
    return { start: from, end: to, insert: '' };
  const marker = match[2] ? `${Number(match[2]) + 1}.` : match[1];
  return { start, end, insert: `\n${marker} ` };
}
