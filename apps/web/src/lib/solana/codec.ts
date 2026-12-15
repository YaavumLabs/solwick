import { PublicKey } from "@solana/web3.js";

/**
 * Byte layouts of the Meme Drops program, written out by hand from `idl/meme_drops.json` so the
 * website does not ship the Anchor client. The tests check every layout against Anchor's own coder.
 *
 * Borsh: little-endian integers, a byte for a bool, 32 bytes for a public key, fixed arrays inline.
 */

export const CREATE_DROP_DISCRIMINATOR = Uint8Array.of(157, 142, 145, 247, 92, 73, 59, 48);
export const CLAIM_DISCRIMINATOR = Uint8Array.of(62, 198, 214, 193, 213, 159, 108, 210);
export const CLAIM_AND_PASS_DISCRIMINATOR = Uint8Array.of(13, 151, 176, 133, 54, 228, 158, 112);
export const REFUND_EXPIRED_DISCRIMINATOR = Uint8Array.of(118, 153, 164, 244, 40, 128, 242, 250);
const MEME_DROP_DISCRIMINATOR = Uint8Array.of(2, 11, 52, 131, 78, 19, 43, 188);

/** Matches `MAX_SLOTS` in the program. */
export const MAX_SLOTS = 100;
/** Matches `MAX_DEPTH` in the program: how many times a gift can be passed on. A gift at this depth can still be kept. */
export const MAX_DEPTH = 5;
/** Whether a gift at this depth may still be passed on, by the program's rule `depth < MAX_DEPTH`. */
export const canPassAtDepth = (depth: number): boolean => depth < MAX_DEPTH;
export const DROP_ID_LENGTH = 16;
export const COMMITMENT_LENGTH = 32;
/** 8-byte discriminator plus the fields of `MemeDrop`. */
export const MEME_DROP_ACCOUNT_SIZE = 253;

const U64_MAX = 2n ** 64n - 1n;
const I64_MIN = -(2n ** 63n);
const I64_MAX = 2n ** 63n - 1n;

export interface CreateDropArgs {
  readonly dropId: Uint8Array;
  readonly shareUnits: bigint;
  readonly slotCount: number;
  /** Unix seconds on the cluster clock. */
  readonly expiresAt: bigint;
  readonly rosterCommitment: Uint8Array;
}

export interface MemeDropAccount {
  readonly dropId: Uint8Array;
  readonly bump: number;
  readonly mint: PublicKey;
  readonly funder: PublicKey;
  readonly approver: PublicKey;
  readonly parent: PublicKey;
  readonly depth: number;
  readonly shareUnits: bigint;
  readonly slotCount: number;
  readonly claimedCount: number;
  readonly claimedBitmap: bigint;
  readonly createdAt: bigint;
  readonly expiresAt: bigint;
  readonly rosterCommitment: Uint8Array;
  readonly refunded: boolean;
  readonly keptUnits: bigint;
  readonly passedUnits: bigint;
  readonly refundedUnits: bigint;
}

export function encodeCreateDrop(args: CreateDropArgs): Uint8Array {
  assertLength(args.dropId, DROP_ID_LENGTH, "drop id");
  assertLength(args.rosterCommitment, COMMITMENT_LENGTH, "roster commitment");
  if (args.shareUnits <= 0n || args.shareUnits > U64_MAX) throw new RangeError("A share must be between 1 and 2^64 - 1 units.");
  assertSlotCount(args.slotCount);
  if (args.expiresAt < I64_MIN || args.expiresAt > I64_MAX) throw new RangeError("The expiry does not fit in an i64.");

  const data = new Uint8Array(8 + DROP_ID_LENGTH + 8 + 1 + 8 + COMMITMENT_LENGTH);
  const view = new DataView(data.buffer);
  let offset = 0;
  data.set(CREATE_DROP_DISCRIMINATOR, offset);
  offset += 8;
  data.set(args.dropId, offset);
  offset += DROP_ID_LENGTH;
  view.setBigUint64(offset, args.shareUnits, true);
  offset += 8;
  view.setUint8(offset, args.slotCount);
  offset += 1;
  view.setBigInt64(offset, args.expiresAt, true);
  offset += 8;
  data.set(args.rosterCommitment, offset);
  return data;
}

export function encodeClaim(slot: number): Uint8Array {
  assertSlot(slot);
  const data = new Uint8Array(9);
  data.set(CLAIM_DISCRIMINATOR, 0);
  data[8] = slot;
  return data;
}

export interface ClaimAndPassArgs {
  readonly slot: number;
  /** Units the recipient keeps; the rest of the share funds the child. Zero passes it all on. */
  readonly keepUnits: bigint;
  readonly childDropId: Uint8Array;
  /** Unix seconds on the cluster clock. */
  readonly childExpiresAt: bigint;
  readonly childRosterCommitment: Uint8Array;
}

/** `ClaimAndPassArgs` in program order: slot, keep_units, child_drop_id, child_expires_at, child_roster_commitment. */
export function encodeClaimAndPass(args: ClaimAndPassArgs): Uint8Array {
  assertSlot(args.slot);
  if (args.keepUnits < 0n || args.keepUnits > U64_MAX) throw new RangeError("The kept amount must fit in a u64.");
  assertLength(args.childDropId, DROP_ID_LENGTH, "child drop id");
  assertLength(args.childRosterCommitment, COMMITMENT_LENGTH, "child roster commitment");
  if (args.childExpiresAt < I64_MIN || args.childExpiresAt > I64_MAX) throw new RangeError("The child's expiry does not fit in an i64.");

  const data = new Uint8Array(8 + 1 + 8 + DROP_ID_LENGTH + 8 + COMMITMENT_LENGTH);
  const view = new DataView(data.buffer);
  let offset = 0;
  data.set(CLAIM_AND_PASS_DISCRIMINATOR, offset);
  offset += 8;
  view.setUint8(offset, args.slot);
  offset += 1;
  view.setBigUint64(offset, args.keepUnits, true);
  offset += 8;
  data.set(args.childDropId, offset);
  offset += DROP_ID_LENGTH;
  view.setBigInt64(offset, args.childExpiresAt, true);
  offset += 8;
  data.set(args.childRosterCommitment, offset);
  return data;
}

/** `refund_expired` takes no arguments: the amount and destination are read from the gift account. */
export function encodeRefundExpired(): Uint8Array {
  return Uint8Array.from(REFUND_EXPIRED_DISCRIMINATOR);
}

/** Reads a gift account. Throws if the bytes are not a `MemeDrop` account. */
export function decodeMemeDrop(data: Uint8Array): MemeDropAccount {
  if (data.length < MEME_DROP_ACCOUNT_SIZE || !startsWith(data, MEME_DROP_DISCRIMINATOR)) {
    throw new Error("The account is not a gift account of this program.");
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = 8;
  const take = (length: number) => {
    // A copy, so the result never aliases a caller's Buffer.
    const slice = new Uint8Array(data.subarray(offset, offset + length));
    offset += length;
    return slice;
  };
  const u8 = () => view.getUint8(offset++);
  const u64 = () => {
    const value = view.getBigUint64(offset, true);
    offset += 8;
    return value;
  };
  const i64 = () => {
    const value = view.getBigInt64(offset, true);
    offset += 8;
    return value;
  };
  const u128 = () => {
    const low = view.getBigUint64(offset, true);
    const high = view.getBigUint64(offset + 8, true);
    offset += 16;
    return (high << 64n) | low;
  };
  const key = () => new PublicKey(take(32));

  return {
    dropId: take(DROP_ID_LENGTH),
    bump: u8(),
    mint: key(),
    funder: key(),
    approver: key(),
    parent: key(),
    depth: u8(),
    shareUnits: u64(),
    slotCount: u8(),
    claimedCount: u8(),
    claimedBitmap: u128(),
    createdAt: i64(),
    expiresAt: i64(),
    rosterCommitment: take(COMMITMENT_LENGTH),
    refunded: u8() !== 0,
    keptUnits: u64(),
    passedUnits: u64(),
    refundedUnits: u64(),
  };
}

export function isSlotClaimed(drop: Pick<MemeDropAccount, "claimedBitmap">, slot: number): boolean {
  assertSlot(slot);
  return (drop.claimedBitmap & (1n << BigInt(slot))) !== 0n;
}

function assertSlot(slot: number): void {
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_SLOTS) throw new RangeError(`A slot is a whole number from 0 to ${MAX_SLOTS - 1}.`);
}

function assertSlotCount(count: number): void {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SLOTS) throw new RangeError(`A gift has between 1 and ${MAX_SLOTS} slots.`);
}

function assertLength(value: Uint8Array, length: number, label: string): void {
  if (value.length !== length) throw new RangeError(`The ${label} must be ${length} bytes.`);
}

function startsWith(data: Uint8Array, prefix: Uint8Array): boolean {
  return prefix.every((byte, index) => data[index] === byte);
}
