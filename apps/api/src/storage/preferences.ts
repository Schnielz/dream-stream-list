import { isLanguage, type Language } from '@dream-stream/contracts';
import { readSessionAccount } from './agent-tokens.js';
import type { DatabaseConnection } from './index.js';
import { OnlineAccessError } from './online.js';

/**
 * #352 (ADR-39 §2/§3): the account's own language preference. One column
 * on `users`, written by the owner only (cookie session), read by the push
 * planner for the recipient's language. `NULL` = not chosen yet.
 */

function requireSession(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): string {
  const account = readSessionAccount(db, sessionHash, now);
  if (!account) throw new OnlineAccessError(401);
  return account.userId;
}

/** `GET /v1/preferences`: `undefined` only when the session itself is invalid. */
export function getAccountLanguage(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
): Language | null | undefined {
  return db.transaction(() => {
    const account = readSessionAccount(db, sessionHash, now);
    if (!account) return undefined;
    const row = db
      .prepare('SELECT language FROM users WHERE id = ?')
      .get(account.userId) as { language: string | null } | undefined;
    const language = row?.language ?? null;
    return language && isLanguage(language) ? language : null;
  })();
}

/** `PUT /v1/preferences`: idempotent, last writer wins; no revision. */
export function setAccountLanguage(
  db: DatabaseConnection,
  sessionHash: string,
  now: string,
  language: Language,
): Language {
  return db
    .transaction(() => {
      const userId = requireSession(db, sessionHash, now);
      db.prepare('UPDATE users SET language = ? WHERE id = ?').run(
        language,
        userId,
      );
      return language;
    })
    .immediate();
}

/**
 * The recipient's account language for push texts (ADR-39 §5): `NULL`
 * (not chosen) resolves to `'en'` at the call site, not here, so this
 * function stays a pure lookup.
 */
export function languageForUser(
  db: DatabaseConnection,
  userId: string,
): Language | null {
  const row = db
    .prepare('SELECT language FROM users WHERE id = ?')
    .get(userId) as { language: string | null } | undefined;
  return row?.language && isLanguage(row.language) ? row.language : null;
}
