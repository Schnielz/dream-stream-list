import { common } from './messages/common.js';
import { settings } from './messages/settings.js';
import { shell } from './messages/shell.js';
import { streams } from './messages/streams.js';
import { editor } from './messages/editor.js';

/**
 * #352 (ADR-39 §4): merges every area catalog into one `de` and one `en`
 * map. Each area file owns its own keys (namespaced `area.camelCase`);
 * later leaves only add area files/keys here, never touch another area's
 * file. `assertNoDuplicateKeys` backs the unit test that catches a key
 * collision between areas.
 */
const areas = [common, settings, shell, streams, editor] as const;

export function assertNoDuplicateKeys(): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const area of areas)
    for (const key of Object.keys(area.de)) {
      if (seen.has(key)) duplicates.push(key);
      seen.add(key);
    }
  return duplicates;
}

export const de: Record<string, string> = Object.fromEntries(
  areas.flatMap((area) => Object.entries(area.de)),
);
export const en: Record<string, string> = Object.fromEntries(
  areas.flatMap((area) => Object.entries(area.en)),
);

export type MessageKey = keyof typeof de;
