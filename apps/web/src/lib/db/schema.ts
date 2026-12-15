import type { Queryable } from "./types";

/**
 * The schema. `CREATE ... IF NOT EXISTS` keeps it safe to run again; `pnpm db:migrate` applies it. The
 * `ALTER` statements bring a database created by an earlier milestone up to date, and do nothing on a new one.
 *
 * M3 adds passing a gift on: a child gift records its parent and depth, a `pass` operation records the
 * child it funds, and a `handoff` row is written only once the chain confirms the split. M4 adds Token
 * Rain guest lists (`mode 'rain'`, one slot per account). M5 adds refunds of expired gifts.
 *
 * Money is stored in integer base units as NUMERIC(20,0), which holds every u64 exactly, and is read
 * back as text so it never passes through a float. A gift is called `meme_drop` because DROP is an SQL
 * keyword. The database helps recover the UI; the program on chain decides every payout.
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS asset (
  id BIGSERIAL PRIMARY KEY,
  network TEXT NOT NULL CHECK (network IN ('devnet')),
  mint TEXT NOT NULL,
  token_program TEXT NOT NULL,
  decimals SMALLINT NOT NULL CHECK (decimals BETWEEN 0 AND 18),
  symbol TEXT NOT NULL,
  name TEXT NOT NULL,
  is_test_token BOOLEAN NOT NULL,
  approved BOOLEAN NOT NULL DEFAULT TRUE,
  market_id TEXT,
  reference_mint TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (network, mint)
);

CREATE TABLE IF NOT EXISTS identity (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('github')),
  provider_user_id TEXT NOT NULL CHECK (provider_user_id ~ '^[1-9][0-9]{0,19}$'),
  login TEXT NOT NULL,
  avatar_url TEXT,
  verified_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (provider, provider_user_id)
);

CREATE TABLE IF NOT EXISTS auth_flow (
  id TEXT PRIMARY KEY,
  state_hash TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_session (
  id TEXT PRIMARY KEY,
  identity_id BIGINT NOT NULL REFERENCES identity(id),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS auth_session_expires_idx ON auth_session (expires_at);
-- M5: finds who last signed in holding a login, to drop a stale cached GitHub lookup.
CREATE INDEX IF NOT EXISTS identity_login_idx ON identity (provider, lower(login));

CREATE TABLE IF NOT EXISTS meme_drop (
  id BIGSERIAL PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  network TEXT NOT NULL DEFAULT 'devnet' CHECK (network IN ('devnet')),
  drop_id_hex TEXT NOT NULL UNIQUE CHECK (drop_id_hex ~ '^[0-9a-f]{32}$'),
  program_id TEXT NOT NULL,
  drop_address TEXT NOT NULL UNIQUE,
  vault_address TEXT NOT NULL,
  parent_drop_id BIGINT REFERENCES meme_drop(id),
  depth SMALLINT NOT NULL DEFAULT 0 CHECK (depth BETWEEN 0 AND 5),
  asset_id BIGINT NOT NULL REFERENCES asset(id),
  sender_identity_id BIGINT NOT NULL REFERENCES identity(id),
  funder_wallet TEXT NOT NULL,
  approver TEXT NOT NULL,
  share_units NUMERIC(20,0) NOT NULL CHECK (share_units > 0 AND share_units <= 18446744073709551615),
  slot_count SMALLINT NOT NULL CHECK (slot_count BETWEEN 1 AND 100),
  roster_commitment_hex TEXT NOT NULL CHECK (roster_commitment_hex ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  mode TEXT NOT NULL DEFAULT 'single' CHECK (mode IN ('single', 'rain')),
  visibility TEXT NOT NULL DEFAULT 'link' CHECK (visibility IN ('link')),
  caption TEXT NOT NULL,
  template_id TEXT NOT NULL,
  alt_text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'funding' CHECK (state IN ('funding', 'funded')),
  funding_signature TEXT UNIQUE,
  funded_at TIMESTAMPTZ,
  refund_signature TEXT UNIQUE,
  refunded_units NUMERIC(20,0) CHECK (refunded_units > 0),
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS guest_slot (
  id BIGSERIAL PRIMARY KEY,
  drop_id BIGINT NOT NULL REFERENCES meme_drop(id) ON DELETE CASCADE,
  slot_index SMALLINT NOT NULL CHECK (slot_index BETWEEN 0 AND 99),
  provider TEXT NOT NULL CHECK (provider IN ('github')),
  provider_user_id TEXT NOT NULL CHECK (provider_user_id ~ '^[1-9][0-9]{0,19}$'),
  recipient_login TEXT NOT NULL,
  salt_hex TEXT NOT NULL CHECK (salt_hex ~ '^[0-9a-f]{64}$'),
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'claimed')),
  claimed_by_identity_id BIGINT REFERENCES identity(id),
  bound_wallet TEXT,
  claim_signature TEXT UNIQUE,
  claimed_at TIMESTAMPTZ,
  UNIQUE (drop_id, slot_index)
);
-- One slot per account in a gift, so a guest list can never hold the same person twice (M4 Token Rain).
CREATE UNIQUE INDEX IF NOT EXISTS guest_slot_account_idx ON guest_slot (drop_id, provider, provider_user_id);
-- Databases created before Token Rain allowed only 'single'. Dropping and re-adding keeps this safe to rerun.
ALTER TABLE meme_drop DROP CONSTRAINT IF EXISTS meme_drop_mode_check;
ALTER TABLE meme_drop ADD CONSTRAINT meme_drop_mode_check CHECK (mode IN ('single', 'rain'));

CREATE TABLE IF NOT EXISTS handoff (
  id BIGSERIAL PRIMARY KEY,
  parent_slot_id BIGINT NOT NULL UNIQUE REFERENCES guest_slot(id),
  child_drop_id BIGINT UNIQUE REFERENCES meme_drop(id),
  kept_units NUMERIC(20,0) NOT NULL DEFAULT 0 CHECK (kept_units >= 0),
  passed_units NUMERIC(20,0) NOT NULL DEFAULT 0 CHECK (passed_units >= 0),
  destination TEXT,
  signature TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS operation (
  id TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{16,64}$'),
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('fund', 'claim', 'pass', 'refund')),
  identity_id BIGINT NOT NULL REFERENCES identity(id),
  drop_id BIGINT NOT NULL REFERENCES meme_drop(id),
  child_drop_id BIGINT REFERENCES meme_drop(id),
  slot_index SMALLINT CHECK (slot_index BETWEEN 0 AND 99),
  wallet TEXT NOT NULL,
  request_digest TEXT NOT NULL,
  message_base64 TEXT NOT NULL,
  blockhash TEXT NOT NULL,
  last_valid_block_height BIGINT NOT NULL,
  state TEXT NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared', 'cosigning', 'submitted', 'confirmed', 'failed')),
  signature TEXT UNIQUE,
  failure_reason TEXT,
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS operation_drop_idx ON operation (drop_id);
CREATE INDEX IF NOT EXISTS operation_identity_idx ON operation (identity_id, created_at);

ALTER TABLE meme_drop ADD COLUMN IF NOT EXISTS depth SMALLINT NOT NULL DEFAULT 0 CHECK (depth BETWEEN 0 AND 5);
ALTER TABLE meme_drop DROP CONSTRAINT IF EXISTS meme_drop_parent_depth_check;
ALTER TABLE meme_drop ADD CONSTRAINT meme_drop_parent_depth_check CHECK ((parent_drop_id IS NULL) = (depth = 0));
CREATE INDEX IF NOT EXISTS meme_drop_parent_idx ON meme_drop (parent_drop_id);

ALTER TABLE operation ADD COLUMN IF NOT EXISTS child_drop_id BIGINT REFERENCES meme_drop(id);
ALTER TABLE operation DROP CONSTRAINT IF EXISTS operation_kind_check;
ALTER TABLE operation ADD CONSTRAINT operation_kind_check CHECK (kind IN ('fund', 'claim', 'pass', 'refund'));
ALTER TABLE operation DROP CONSTRAINT IF EXISTS operation_child_check;
ALTER TABLE operation ADD CONSTRAINT operation_child_check CHECK ((kind = 'pass') = (child_drop_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS operation_child_idx ON operation (child_drop_id);
CREATE UNIQUE INDEX IF NOT EXISTS operation_slot_in_flight_idx ON operation (drop_id, slot_index) WHERE kind IN ('claim', 'pass') AND state IN ('cosigning', 'submitted');

-- M5: refunding an expired gift. The program returns the unclaimed shares to the recorded funder; the
-- database records it once the chain confirms. One refund of a gift may be in flight at a time.
ALTER TABLE meme_drop ADD COLUMN IF NOT EXISTS refund_signature TEXT UNIQUE;
ALTER TABLE meme_drop ADD COLUMN IF NOT EXISTS refunded_units NUMERIC(20,0) CHECK (refunded_units > 0);
ALTER TABLE meme_drop ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS operation_refund_in_flight_idx ON operation (drop_id) WHERE kind = 'refund' AND state IN ('cosigning', 'submitted');
`;

/** Runs the statements one at a time, since a prepared query may hold only one. */
export async function applySchema(db: Queryable): Promise<void> {
  const statements = SCHEMA_SQL.split(/;\s*\n/)
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) await db.query(statement);
}
