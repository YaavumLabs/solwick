import type { Queryable } from "./types";

/** SQL for assets, gifts, guest slots and recoverable operations. Units are read back as text. */

export interface NewAsset {
  readonly network: "devnet";
  readonly mint: string;
  readonly tokenProgram: string;
  readonly decimals: number;
  readonly symbol: string;
  readonly name: string;
  readonly isTestToken: boolean;
  readonly marketId: string | null;
  readonly referenceMint: string | null;
}

export interface NewDrop {
  /** The gift this one was passed on from, or null for a gift funded from someone's wallet. */
  readonly parentDropId: string | null;
  /** How many times the tokens were passed on before reaching this gift. 0 for a root. */
  readonly depth: number;
  readonly publicId: string;
  readonly dropIdHex: string;
  readonly programId: string;
  readonly dropAddress: string;
  readonly vaultAddress: string;
  readonly assetId: string;
  readonly senderIdentityId: string;
  readonly funderWallet: string;
  readonly approver: string;
  readonly shareUnits: bigint;
  readonly slotCount: number;
  readonly rosterCommitmentHex: string;
  readonly expiresAt: Date;
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  /** Slot 0: a one-person gift's only guest, or the first guest of a Token Rain. */
  readonly slot: NewGuestSlot;
  /** "rain" for a Token Rain guest list. Defaults to "single". */
  readonly mode?: DropMode;
  /** Token Rain guests after the first, in roster order, each with its own slot index from 1. */
  readonly additionalSlots?: readonly (NewGuestSlot & { readonly index: number })[];
}

export interface NewGuestSlot {
  readonly provider: "github";
  readonly providerUserId: string;
  readonly recipientLogin: string;
  readonly saltHex: string;
}

export type DropMode = "single" | "rain";
export type DropState = "funding" | "funded";
export type SlotStatus = "reserved" | "claimed";

export interface GuestSlotRecord {
  /** The row ID, which a handoff points at. */
  readonly id: string;
  readonly index: number;
  readonly provider: "github";
  readonly providerUserId: string;
  readonly recipientLogin: string;
  readonly saltHex: string;
  readonly status: SlotStatus;
  readonly boundWallet: string | null;
  readonly claimSignature: string | null;
  readonly claimedAt: Date | null;
}

export interface DropRecord {
  readonly id: string;
  readonly publicId: string;
  readonly dropIdHex: string;
  readonly programId: string;
  readonly dropAddress: string;
  readonly vaultAddress: string;
  readonly parentDropId: string | null;
  readonly depth: number;
  readonly senderIdentityId: string;
  readonly senderLogin: string;
  /** The sender's stable GitHub account ID. Never shown; used to tell who took part in a trail. */
  readonly senderProviderUserId: string;
  readonly funderWallet: string;
  readonly approver: string;
  readonly shareUnits: bigint;
  readonly fundedUnits: bigint;
  readonly slotCount: number;
  readonly rosterCommitmentHex: string;
  readonly expiresAt: Date;
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  readonly mode: DropMode;
  readonly state: DropState;
  readonly fundingSignature: string | null;
  /** The confirmed `refund_expired` transaction, once the unclaimed shares went back to the funder. */
  readonly refundSignature: string | null;
  /** What the refund returned, in base units, as the chain recorded it. */
  readonly refundedUnits: bigint | null;
  readonly createdAt: Date;
  readonly asset: {
    readonly id: string;
    readonly mint: string;
    readonly tokenProgram: string;
    readonly decimals: number;
    readonly symbol: string;
    readonly name: string;
    readonly isTestToken: boolean;
  };
  /**
   * Slot 0. For a one-person gift (and every child gift) it is the only slot. Token Rain code must use
   * `slots` and `selectSlot` (lib/drops/slots.ts) instead: slot 0 belongs to the first guest only.
   */
  readonly slot: GuestSlotRecord;
  /** Every guest slot, in slot order. One for a one-person gift, up to four for Token Rain. */
  readonly slots: readonly GuestSlotRecord[];
}

/**
 * "pass" keeps part of a slot's share and funds a child gift with the rest (`claim_and_pass`). "refund"
 * returns an expired gift's unclaimed shares to its funder (`refund_expired`); only the approver signs it.
 */
export type OperationKind = "fund" | "claim" | "pass" | "refund";
export type OperationState = "prepared" | "cosigning" | "submitted" | "confirmed" | "failed";

export interface NewOperation {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly kind: OperationKind;
  readonly identityId: string;
  /** The gift funded ("fund") or whose slot is used ("claim", "pass"). */
  readonly dropId: string;
  /** For "pass" only: the child gift it funds. */
  readonly childDropId: string | null;
  readonly slotIndex: number | null;
  readonly wallet: string;
  readonly requestDigest: string;
  readonly messageBase64: string;
  readonly blockhash: string;
  readonly lastValidBlockHeight: number;
}

export interface OperationRecord extends NewOperation {
  readonly state: OperationState;
  readonly signature: string | null;
  readonly failureReason: string | null;
  readonly createdAt: Date;
}

export async function upsertAsset(db: Queryable, asset: NewAsset, now: Date = new Date()): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO asset (network, mint, token_program, decimals, symbol, name, is_test_token, market_id, reference_mint, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
     ON CONFLICT (network, mint) DO UPDATE SET
       token_program = EXCLUDED.token_program, decimals = EXCLUDED.decimals, symbol = EXCLUDED.symbol, name = EXCLUDED.name,
       is_test_token = EXCLUDED.is_test_token, market_id = EXCLUDED.market_id, reference_mint = EXCLUDED.reference_mint,
       updated_at = EXCLUDED.updated_at
     RETURNING id::text`,
    [asset.network, asset.mint, asset.tokenProgram, asset.decimals, asset.symbol, asset.name, asset.isTestToken, asset.marketId, asset.referenceMint, now],
  );
  return rows[0].id;
}

export async function findAssetByMint(db: Queryable, network: "devnet", mint: string): Promise<{ id: string; decimals: number } | null> {
  const { rows } = await db.query<{ id: string; decimals: number }>(
    "SELECT id::text, decimals FROM asset WHERE network = $1 AND mint = $2 AND approved",
    [network, mint],
  );
  return rows[0] ?? null;
}

/** Saves a gift and its guest slots. Pass a transaction when there are additional slots, so all land together. */
export async function insertDrop(db: Queryable, drop: NewDrop, now: Date): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `WITH new_drop AS (
       INSERT INTO meme_drop (public_id, drop_id_hex, program_id, drop_address, vault_address, asset_id, sender_identity_id,
         funder_wallet, approver, share_units, slot_count, roster_commitment_hex, expires_at, caption, template_id, alt_text, created_at,
         mode, parent_drop_id, depth)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::numeric, $11, $12, $13, $14, $15, $16, $17, $22, $23, $24)
       RETURNING id
     ), new_slot AS (
       INSERT INTO guest_slot (drop_id, slot_index, provider, provider_user_id, recipient_login, salt_hex)
       SELECT id, 0, $18, $19, $20, $21 FROM new_drop
     )
     SELECT id::text FROM new_drop`,
    [
      drop.publicId,
      drop.dropIdHex,
      drop.programId,
      drop.dropAddress,
      drop.vaultAddress,
      drop.assetId,
      drop.senderIdentityId,
      drop.funderWallet,
      drop.approver,
      drop.shareUnits.toString(),
      drop.slotCount,
      drop.rosterCommitmentHex,
      drop.expiresAt,
      drop.caption,
      drop.templateId,
      drop.altText,
      now,
      drop.slot.provider,
      drop.slot.providerUserId,
      drop.slot.recipientLogin,
      drop.slot.saltHex,
      drop.mode ?? "single",
      drop.parentDropId,
      drop.depth,
    ],
  );
  const id = rows[0].id;
  for (const slot of drop.additionalSlots ?? []) {
    await db.query(
      "INSERT INTO guest_slot (drop_id, slot_index, provider, provider_user_id, recipient_login, salt_hex) VALUES ($1, $2, $3, $4, $5, $6)",
      [id, slot.index, slot.provider, slot.providerUserId, slot.recipientLogin, slot.saltHex],
    );
  }
  return id;
}

interface DropRow {
  id: string;
  public_id: string;
  drop_id_hex: string;
  program_id: string;
  drop_address: string;
  vault_address: string;
  parent_drop_id: string | null;
  depth: number;
  sender_identity_id: string;
  sender_login: string;
  sender_provider_user_id: string;
  funder_wallet: string;
  approver: string;
  share_units: string;
  slot_count: number;
  roster_commitment_hex: string;
  expires_at: Date;
  caption: string;
  template_id: string;
  alt_text: string;
  mode: DropMode;
  state: DropState;
  funding_signature: string | null;
  refund_signature: string | null;
  refunded_units: string | null;
  created_at: Date;
  asset_id: string;
  mint: string;
  token_program: string;
  decimals: number;
  symbol: string;
  name: string;
  is_test_token: boolean;
  slot_id: string;
  slot_index: number;
  provider: "github";
  provider_user_id: string;
  recipient_login: string;
  salt_hex: string;
  status: SlotStatus;
  bound_wallet: string | null;
  claim_signature: string | null;
  claimed_at: Date | null;
}

const DROP_SELECT = `
  SELECT d.id::text, d.public_id, d.drop_id_hex, d.program_id, d.drop_address, d.vault_address,
    d.parent_drop_id::text, d.depth,
    d.sender_identity_id::text, sender.login AS sender_login, sender.provider_user_id AS sender_provider_user_id,
    d.funder_wallet, d.approver, d.share_units::text,
    d.slot_count, d.roster_commitment_hex, d.expires_at, d.caption, d.template_id, d.alt_text, d.mode, d.state,
    d.funding_signature, d.refund_signature, d.refunded_units::text, d.created_at,
    a.id::text AS asset_id, a.mint, a.token_program, a.decimals, a.symbol, a.name, a.is_test_token,
    s.id::text AS slot_id, s.slot_index, s.provider, s.provider_user_id, s.recipient_login, s.salt_hex, s.status, s.bound_wallet,
    s.claim_signature, s.claimed_at
  FROM meme_drop d
  JOIN identity sender ON sender.id = d.sender_identity_id
  JOIN asset a ON a.id = d.asset_id
  JOIN guest_slot s ON s.drop_id = d.id AND s.slot_index = 0`;

interface SlotRow {
  slot_id: string;
  slot_index: number;
  provider: "github";
  provider_user_id: string;
  recipient_login: string;
  salt_hex: string;
  status: SlotStatus;
  bound_wallet: string | null;
  claim_signature: string | null;
  claimed_at: Date | null;
}

const toSlot = (row: SlotRow): GuestSlotRecord => ({
  id: row.slot_id,
  index: row.slot_index,
  provider: row.provider,
  providerUserId: row.provider_user_id,
  recipientLogin: row.recipient_login,
  saltHex: row.salt_hex,
  status: row.status,
  boundWallet: row.bound_wallet,
  claimSignature: row.claim_signature,
  claimedAt: row.claimed_at ? new Date(row.claimed_at) : null,
});

function toDrop(row: DropRow, slots: readonly GuestSlotRecord[]): DropRecord {
  const shareUnits = BigInt(row.share_units);
  return {
    id: row.id,
    publicId: row.public_id,
    dropIdHex: row.drop_id_hex,
    programId: row.program_id,
    dropAddress: row.drop_address,
    vaultAddress: row.vault_address,
    parentDropId: row.parent_drop_id,
    depth: row.depth,
    senderIdentityId: row.sender_identity_id,
    senderLogin: row.sender_login,
    senderProviderUserId: row.sender_provider_user_id,
    funderWallet: row.funder_wallet,
    approver: row.approver,
    shareUnits,
    fundedUnits: shareUnits * BigInt(row.slot_count),
    slotCount: row.slot_count,
    rosterCommitmentHex: row.roster_commitment_hex,
    expiresAt: new Date(row.expires_at),
    caption: row.caption,
    templateId: row.template_id,
    altText: row.alt_text,
    mode: row.mode,
    state: row.state,
    fundingSignature: row.funding_signature,
    refundSignature: row.refund_signature,
    refundedUnits: row.refunded_units === null ? null : BigInt(row.refunded_units),
    createdAt: new Date(row.created_at),
    asset: {
      id: row.asset_id,
      mint: row.mint,
      tokenProgram: row.token_program,
      decimals: row.decimals,
      symbol: row.symbol,
      name: row.name,
      isTestToken: row.is_test_token,
    },
    slot: toSlot(row),
    slots,
  };
}

async function withSlots(db: Queryable, row: DropRow | undefined): Promise<DropRecord | null> {
  if (!row) return null;
  const { rows } = await db.query<SlotRow>(
    `SELECT id::text AS slot_id, slot_index, provider, provider_user_id, recipient_login, salt_hex, status, bound_wallet, claim_signature, claimed_at
     FROM guest_slot WHERE drop_id = $1 ORDER BY slot_index`,
    [row.id],
  );
  return toDrop(row, rows.map(toSlot));
}

export async function findDropByPublicId(db: Queryable, publicId: string): Promise<DropRecord | null> {
  const { rows } = await db.query<DropRow>(`${DROP_SELECT} WHERE d.public_id = $1`, [publicId]);
  return withSlots(db, rows[0]);
}

export async function findDropById(db: Queryable, id: string): Promise<DropRecord | null> {
  const { rows } = await db.query<DropRow>(`${DROP_SELECT} WHERE d.id = $1`, [id]);
  return withSlots(db, rows[0]);
}

/** Records the confirmed funding transaction. True only for the call that made the change. */
export async function markDropFunded(db: Queryable, dropId: string, signature: string, now: Date): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    "UPDATE meme_drop SET state = 'funded', funding_signature = $2, funded_at = $3 WHERE id = $1 AND state = 'funding' RETURNING id::text",
    [dropId, signature, now],
  );
  return rows.length === 1;
}

/** Records the confirmed refund and what it returned. True only for the call that made the change. */
export async function markDropRefunded(db: Queryable, dropId: string, signature: string, units: bigint, now: Date): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    "UPDATE meme_drop SET refund_signature = $2, refunded_units = $3::numeric, refunded_at = $4 WHERE id = $1 AND refund_signature IS NULL RETURNING id::text",
    [dropId, signature, units.toString(), now],
  );
  return rows.length === 1;
}

export interface SlotClaim {
  readonly dropId: string;
  readonly slotIndex: number;
  readonly wallet: string;
  readonly identityId: string;
  readonly signature: string;
}

/** Records the confirmed claim. True only for the call that made the change. */
export async function markSlotClaimed(db: Queryable, claim: SlotClaim, now: Date): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    `UPDATE guest_slot SET status = 'claimed', bound_wallet = $3, claimed_by_identity_id = $4, claim_signature = $5, claimed_at = $6
     WHERE drop_id = $1 AND slot_index = $2 AND status = 'reserved' RETURNING id::text`,
    [claim.dropId, claim.slotIndex, claim.wallet, claim.identityId, claim.signature, now],
  );
  return rows.length === 1;
}

interface OperationRow {
  id: string;
  idempotency_key: string;
  kind: OperationKind;
  identity_id: string;
  drop_id: string;
  child_drop_id: string | null;
  slot_index: number | null;
  wallet: string;
  request_digest: string;
  message_base64: string;
  blockhash: string;
  last_valid_block_height: string;
  state: OperationState;
  signature: string | null;
  failure_reason: string | null;
  created_at: Date;
}

const OPERATION_SELECT = `
  SELECT id, idempotency_key, kind, identity_id::text, drop_id::text, child_drop_id::text, slot_index, wallet, request_digest, message_base64,
    blockhash, last_valid_block_height::text, state, signature, failure_reason, created_at
  FROM operation`;

const toOperation = (row: OperationRow): OperationRecord => ({
  id: row.id,
  idempotencyKey: row.idempotency_key,
  kind: row.kind,
  identityId: row.identity_id,
  dropId: row.drop_id,
  childDropId: row.child_drop_id,
  slotIndex: row.slot_index,
  wallet: row.wallet,
  requestDigest: row.request_digest,
  messageBase64: row.message_base64,
  blockhash: row.blockhash,
  lastValidBlockHeight: Number(row.last_valid_block_height),
  state: row.state,
  signature: row.signature,
  failureReason: row.failure_reason,
  createdAt: new Date(row.created_at),
});

export async function insertOperation(db: Queryable, op: NewOperation, now: Date): Promise<void> {
  await db.query(
    `INSERT INTO operation (id, idempotency_key, kind, identity_id, drop_id, slot_index, wallet, request_digest, message_base64,
       blockhash, last_valid_block_height, created_at, updated_at, child_drop_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13)`,
    [
      op.id,
      op.idempotencyKey,
      op.kind,
      op.identityId,
      op.dropId,
      op.slotIndex,
      op.wallet,
      op.requestDigest,
      op.messageBase64,
      op.blockhash,
      op.lastValidBlockHeight,
      now,
      op.childDropId,
    ],
  );
}

export async function findOperation(db: Queryable, id: string): Promise<OperationRecord | null> {
  const { rows } = await db.query<OperationRow>(`${OPERATION_SELECT} WHERE id = $1`, [id]);
  return rows[0] ? toOperation(rows[0]) : null;
}

export async function findOperationByKey(db: Queryable, idempotencyKey: string): Promise<OperationRecord | null> {
  const { rows } = await db.query<OperationRow>(`${OPERATION_SELECT} WHERE idempotency_key = $1`, [idempotencyKey]);
  return rows[0] ? toOperation(rows[0]) : null;
}

/** Claims the right to co-sign a prepared operation. Only one caller ever gets true. */
/**
 * Reserves the approver's signature for one operation: true once, false if it was already taken. For a
 * claim or pass it throws a unique violation while another operation on the same slot is in flight
 * (operation_slot_in_flight_idx), so two tabs can never both get a co-signed transaction for one slot.
 */
export async function reserveCosign(db: Queryable, id: string, now: Date): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    "UPDATE operation SET state = 'cosigning', updated_at = $2 WHERE id = $1 AND state = 'prepared' RETURNING id",
    [id, now],
  );
  return rows.length === 1;
}

export async function markOperationSubmitted(db: Queryable, id: string, signature: string, now: Date): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    `UPDATE operation SET state = 'submitted', signature = $2, last_checked_at = $3, updated_at = $3
     WHERE id = $1 AND state IN ('prepared', 'cosigning') RETURNING id`,
    [id, signature, now],
  );
  return rows.length === 1;
}

export async function markOperationConfirmed(db: Queryable, id: string, now: Date): Promise<void> {
  await db.query(
    "UPDATE operation SET state = 'confirmed', last_checked_at = $2, updated_at = $2 WHERE id = $1 AND state IN ('submitted', 'confirmed')",
    [id, now],
  );
}

export async function markOperationFailed(db: Queryable, id: string, reason: string, now: Date): Promise<void> {
  await db.query(
    "UPDATE operation SET state = 'failed', failure_reason = $2, last_checked_at = $3, updated_at = $3 WHERE id = $1 AND state <> 'confirmed'",
    [id, reason, now],
  );
}

export async function touchOperation(db: Queryable, id: string, now: Date): Promise<void> {
  await db.query("UPDATE operation SET last_checked_at = $2 WHERE id = $1", [id, now]);
}

/**
 * Operations touching this gift that were sent or are being co-signed, whose result is not recorded yet:
 * its funding and claims, and a pass that funds it as a child.
 */
export async function findOpenOperations(db: Queryable, dropId: string): Promise<OperationRecord[]> {
  const { rows } = await db.query<OperationRow>(
    `${OPERATION_SELECT} WHERE (drop_id = $1 OR child_drop_id = $1) AND state IN ('cosigning', 'submitted') ORDER BY created_at`,
    [dropId],
  );
  return rows.map(toOperation);
}

/** Whether this account has a claim or pass on this gift that was sent but whose result is not known yet. */
export async function hasOpenOperationFor(db: Queryable, dropId: string, identityId: string): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM operation WHERE drop_id = $1 AND identity_id = $2 AND kind IN ('claim', 'pass') AND state IN ('cosigning', 'submitted') LIMIT 1",
    [dropId, identityId],
  );
  return rows.length > 0;
}

/** Whether a refund of this gift was sent, or is being signed, and its result is not recorded yet. */
export async function hasOpenRefund(db: Queryable, dropId: string): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM operation WHERE drop_id = $1 AND kind = 'refund' AND state IN ('cosigning', 'submitted') LIMIT 1",
    [dropId],
  );
  return rows.length > 0;
}

/** Claims and passes an account has had co-signed since a moment, whether or not they have confirmed yet. */
export async function countClaimsSince(db: Queryable, identityId: string, since: Date): Promise<number> {
  const { rows } = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM operation
     WHERE identity_id = $1 AND kind IN ('claim', 'pass') AND state IN ('cosigning', 'submitted', 'confirmed') AND created_at > $2`,
    [identityId, since],
  );
  return Number(rows[0]?.count ?? "0");
}

export interface NewHandoff {
  readonly parentSlotId: string;
  readonly childDropId: string;
  readonly keptUnits: bigint;
  readonly passedUnits: bigint;
  /** The wallet the kept units went to. It is also the child's funder and refund wallet. */
  readonly destination: string;
  readonly signature: string;
}

/** Records a confirmed split. A slot is passed on at most once; a repeat records nothing. */
export async function insertHandoff(db: Queryable, handoff: NewHandoff, now: Date): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO handoff (parent_slot_id, child_drop_id, kept_units, passed_units, destination, signature, created_at)
     VALUES ($1, $2, $3::numeric, $4::numeric, $5, $6, $7)
     ON CONFLICT (parent_slot_id) DO NOTHING RETURNING id::text`,
    [handoff.parentSlotId, handoff.childDropId, handoff.keptUnits.toString(), handoff.passedUnits.toString(), handoff.destination, handoff.signature, now],
  );
  return rows.length === 1;
}

export interface HandoffRecord {
  readonly childDropId: string;
  readonly keptUnits: bigint;
  readonly passedUnits: bigint;
  readonly signature: string | null;
}

/** The ID of the slot whose confirmed split funded this child gift, or null if none did. */
export async function findParentSlotIdOfChild(db: Queryable, childDropId: string): Promise<string | null> {
  const { rows } = await db.query<{ parent_slot_id: string }>("SELECT parent_slot_id::text FROM handoff WHERE child_drop_id = $1", [childDropId]);
  return rows[0]?.parent_slot_id ?? null;
}

/** The confirmed split of a gift's slot, or null if it was kept whole or not claimed. */
export async function findHandoffForSlot(db: Queryable, slotId: string): Promise<HandoffRecord | null> {
  const { rows } = await db.query<{ child_drop_id: string; kept_units: string; passed_units: string; signature: string | null }>(
    "SELECT child_drop_id::text, kept_units::text, passed_units::text, signature FROM handoff WHERE parent_slot_id = $1 AND child_drop_id IS NOT NULL",
    [slotId],
  );
  const row = rows[0];
  return row ? { childDropId: row.child_drop_id, keptUnits: BigInt(row.kept_units), passedUnits: BigInt(row.passed_units), signature: row.signature } : null;
}
