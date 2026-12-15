import type { Queryable } from "./types";

/** SQL for verified accounts, sign-in flows and sessions. Every value is passed as a parameter. */

export interface VerifiedAccount {
  readonly provider: "github";
  /** The stable numeric account ID, as a decimal string. */
  readonly providerUserId: string;
  readonly login: string;
  readonly avatarUrl: string | null;
}

export interface IdentityRecord extends VerifiedAccount {
  readonly id: string;
}

export interface NewAuthFlow {
  /** Keyed hash of the flow cookie. */
  readonly id: string;
  /** Keyed hash of the state value sent to GitHub. */
  readonly stateHash: string;
  readonly codeVerifier: string;
  readonly returnTo: string;
  readonly expiresAt: Date;
}

export interface ConsumedAuthFlow {
  readonly stateHash: string;
  readonly codeVerifier: string;
  readonly returnTo: string;
}

export interface NewSession {
  /** Keyed hash of the session cookie. */
  readonly id: string;
  readonly identityId: string;
  readonly expiresAt: Date;
}

interface IdentityRow {
  id: string;
  provider: "github";
  provider_user_id: string;
  login: string;
  avatar_url: string | null;
}

const toIdentity = (row: IdentityRow): IdentityRecord => ({
  id: row.id,
  provider: row.provider,
  providerUserId: row.provider_user_id,
  login: row.login,
  avatarUrl: row.avatar_url,
});

/** Saves an account GitHub just verified. The row is keyed on the numeric ID; the login is display only. */
export async function upsertVerifiedIdentity(db: Queryable, account: VerifiedAccount, now: Date): Promise<IdentityRecord> {
  const { rows } = await db.query<IdentityRow>(
    `INSERT INTO identity (provider, provider_user_id, login, avatar_url, verified_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $5)
     ON CONFLICT (provider, provider_user_id)
     DO UPDATE SET login = EXCLUDED.login, avatar_url = EXCLUDED.avatar_url, verified_at = EXCLUDED.verified_at
     RETURNING id::text, provider, provider_user_id, login, avatar_url`,
    [account.provider, account.providerUserId, account.login, account.avatarUrl, now],
  );
  return toIdentity(rows[0]);
}

export async function findIdentityByProviderId(db: Queryable, provider: "github", providerUserId: string): Promise<IdentityRecord | null> {
  const { rows } = await db.query<IdentityRow>(
    `SELECT id::text, provider, provider_user_id, login, avatar_url FROM identity
     WHERE provider = $1 AND provider_user_id = $2 AND revoked_at IS NULL`,
    [provider, providerUserId],
  );
  return rows[0] ? toIdentity(rows[0]) : null;
}

/**
 * The account that most recently proved, by signing in after a moment, that it holds this login. GitHub
 * logins are case-insensitive. Used to drop a cached lookup once the login has changed hands.
 */
export async function findLoginHolderVerifiedSince(db: Queryable, provider: "github", login: string, since: Date): Promise<string | null> {
  const { rows } = await db.query<{ provider_user_id: string }>(
    `SELECT provider_user_id FROM identity
     WHERE provider = $1 AND lower(login) = lower($2) AND verified_at > $3 AND revoked_at IS NULL
     ORDER BY verified_at DESC LIMIT 1`,
    [provider, login, since],
  );
  return rows[0]?.provider_user_id ?? null;
}

export async function insertAuthFlow(db: Queryable, flow: NewAuthFlow, now: Date): Promise<void> {
  // Old flows nobody finished are cleared as new ones start.
  await db.query("DELETE FROM auth_flow WHERE expires_at < $1", [now]);
  await db.query(
    `INSERT INTO auth_flow (id, state_hash, code_verifier, return_to, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [flow.id, flow.stateHash, flow.codeVerifier, flow.returnTo, now, flow.expiresAt],
  );
}

/** Deletes the flow and returns it if it had not expired. A flow can be used once. */
export async function consumeAuthFlow(db: Queryable, id: string, now: Date): Promise<ConsumedAuthFlow | null> {
  const { rows } = await db.query<{ state_hash: string; code_verifier: string; return_to: string; expires_at: Date }>(
    "DELETE FROM auth_flow WHERE id = $1 RETURNING state_hash, code_verifier, return_to, expires_at",
    [id],
  );
  const row = rows[0];
  if (!row || new Date(row.expires_at).getTime() <= now.getTime()) return null;
  return { stateHash: row.state_hash, codeVerifier: row.code_verifier, returnTo: row.return_to };
}

export async function insertSession(db: Queryable, session: NewSession, now: Date): Promise<void> {
  await db.query("DELETE FROM auth_session WHERE expires_at < $1", [now]);
  await db.query("INSERT INTO auth_session (id, identity_id, created_at, expires_at) VALUES ($1, $2, $3, $4)", [
    session.id,
    session.identityId,
    now,
    session.expiresAt,
  ]);
}

export async function findActiveSession(db: Queryable, id: string, now: Date): Promise<IdentityRecord | null> {
  const { rows } = await db.query<IdentityRow>(
    `SELECT i.id::text, i.provider, i.provider_user_id, i.login, i.avatar_url
     FROM auth_session s JOIN identity i ON i.id = s.identity_id
     WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > $2 AND i.revoked_at IS NULL`,
    [id, now],
  );
  return rows[0] ? toIdentity(rows[0]) : null;
}

export async function revokeSession(db: Queryable, id: string, now: Date): Promise<void> {
  await db.query("UPDATE auth_session SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL", [id, now]);
}
