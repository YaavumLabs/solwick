import { findActiveSession, insertSession, revokeSession } from "../db/auth-store";
import type { Queryable } from "../db/types";
import { hashToken, randomToken } from "./pkce";

/**
 * A short claim session. The cookie holds a random token; the database holds only its keyed hash, so
 * a copy of the database cannot be replayed as a cookie.
 */

export const SESSION_TTL_MS = 60 * 60_000;

/** A token from `randomToken(32)`: 43 base64url characters. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface Viewer {
  readonly identityId: string;
  readonly provider: "github";
  readonly providerUserId: string;
  readonly login: string;
  readonly avatarUrl: string | null;
}

export async function startSession(db: Queryable, secret: string, identityId: string, now: Date): Promise<string> {
  const token = randomToken(32);
  await insertSession(db, { id: hashToken(secret, token), identityId, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) }, now);
  return token;
}

export async function readSession(db: Queryable, secret: string, token: string | undefined, now: Date): Promise<Viewer | null> {
  if (!token || !TOKEN.test(token)) return null;
  const identity = await findActiveSession(db, hashToken(secret, token), now);
  if (!identity) return null;
  return {
    identityId: identity.id,
    provider: identity.provider,
    providerUserId: identity.providerUserId,
    login: identity.login,
    avatarUrl: identity.avatarUrl,
  };
}

export async function endSession(db: Queryable, secret: string, token: string | undefined, now: Date): Promise<void> {
  if (!token || !TOKEN.test(token)) return;
  await revokeSession(db, hashToken(secret, token), now);
}
