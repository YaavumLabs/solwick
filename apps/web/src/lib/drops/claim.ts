import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import type { Viewer } from "../auth/session";
import {
  countClaimsSince,
  findDropByPublicId,
  findOperationByKey,
  hasOpenOperationFor,
  insertOperation,
  type DropRecord,
  type OperationRecord,
} from "../db/drop-store";
import { isUniqueViolation } from "../db/types";
import { isSlotClaimed } from "../solana/codec";
import { claimInstruction } from "../solana/instructions";
import { buildUnsignedTransaction, unsignedTransactionFromMessage } from "../solana/transactions";
import { CLAIM_CUTOFF_MS, limitsOf, type DropDeps } from "./deps";
import { DropError } from "./errors";
import { isPublicId, parseWallet, requestDigest, scopedIdempotencyKey } from "./inputs";

/**
 * Preparing a claim. The recipient must be signed in as the account the gift is bound to. The server
 * builds the exact "Keep all" claim, with its approver as fee payer; the recipient's wallet signing that
 * exact transaction is the proof that they control it.
 */

export interface PreparedClaim {
  readonly operationId: string;
  /** The unsigned claim transaction for the wallet, base64. */
  readonly transaction: string;
  readonly units: string;
}

const SLOT = 0;
const DAY_MS = 86_400_000;
const IN_FLIGHT = "We're checking the transfer. You don't need to send again.";

const asRecord = (input: unknown): Record<string, unknown> =>
  input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

/**
 * The gift's slot that belongs to this viewer, or null if none does. Claims and passes both pick their
 * slot here and nowhere else. Every gift so far has a single guest, in slot 0.
 */
export function viewerSlotIndex(drop: DropRecord, viewer: Viewer): number | null {
  return viewer.provider === drop.slot.provider && viewer.providerUserId === drop.slot.providerUserId ? SLOT : null;
}

export const wrongAccount = (): DropError => new DropError("wrong_account", "This gift belongs to a different account.");

/** Why this viewer cannot claim this gift now, or null if they can. Order matters for the message shown. */
export function claimRefusal(drop: DropRecord, viewer: Viewer, now: Date): DropError | null {
  if (drop.state !== "funded") return new DropError("not_funded", "This gift is not funded yet.");
  if (drop.slot.status === "claimed") return new DropError("already_claimed", "This gift was already claimed.");
  if (viewerSlotIndex(drop, viewer) === null) return wrongAccount();
  if (now.getTime() >= drop.expiresAt.getTime() - CLAIM_CUTOFF_MS) return new DropError("expired", "This gift has expired.");
  return null;
}

/**
 * The approver pays for every claim, so each account gets a daily allowance, and claims pause while the
 * approver is low on SOL. Checked when a claim is prepared and again just before it is co-signed.
 */
export async function claimBudgetRefusal(deps: DropDeps, viewer: Viewer): Promise<DropError | null> {
  const limits = limitsOf(deps);
  const since = new Date(deps.now().getTime() - DAY_MS);
  if ((await countClaimsSince(deps.db, viewer.identityId, since)) >= limits.claimsPerDay) {
    return new DropError("claim_limit", "You have claimed as many gifts as allowed today. Try again tomorrow.");
  }
  if ((await deps.chain.lamports(deps.approver.publicKey)) < limits.approverFloorLamports) {
    return new DropError("claims_paused", "Claims are paused while the service tops up its devnet SOL. Try again later.");
  }
  return null;
}

/**
 * Another claim or pass of this gift by this account is already on its way. Sending a second would only
 * fail on chain and cost the approver a fee, so it waits until the first one is settled.
 */
export async function inFlightRefusal(deps: DropDeps, drop: DropRecord, viewer: Viewer): Promise<DropError | null> {
  return (await hasOpenOperationFor(deps.db, drop.id, viewer.identityId)) ? inFlightConflict() : null;
}

export const inFlightConflict = (): DropError => new DropError("conflict", IN_FLIGHT);

export async function prepareClaim(deps: DropDeps, viewer: Viewer, publicId: string, input: unknown): Promise<PreparedClaim> {
  if (!isPublicId(publicId)) throw new DropError("not_found", "There is no gift at this link.");
  const fields = asRecord(input);
  const key = scopedIdempotencyKey(viewer.identityId, fields.idempotencyKey);
  const wallet = parseWallet(fields.wallet);
  if (wallet.equals(deps.approver.publicKey)) throw new DropError("invalid_input", "Use your own wallet.", { wallet: "Use your own wallet." });

  const drop = await findDropByPublicId(deps.db, publicId);
  if (!drop) throw new DropError("not_found", "There is no gift at this link.");
  const slot = viewerSlotIndex(drop, viewer);
  const digest = requestDigest({ kind: "claim", drop: drop.id, slot: slot ?? "none", wallet: wallet.toBase58() });

  const existing = await findOperationByKey(deps.db, key);
  if (existing) return replay(existing, digest, drop);

  const refusal = claimRefusal(drop, viewer, deps.now()) ?? (await inFlightRefusal(deps, drop, viewer)) ?? (await claimBudgetRefusal(deps, viewer));
  if (refusal) throw refusal;
  if (slot === null) throw wrongAccount();

  // The chain is the source of truth: check the slot there too before preparing anything.
  const account = await deps.chain.readDrop(new PublicKey(drop.dropAddress));
  if (!account) throw new DropError("not_funded", "This gift is not on chain yet.");
  if (isSlotClaimed(account, slot)) throw new DropError("already_claimed", "This gift was already claimed.");
  if (!account.approver.equals(deps.approver.publicKey)) throw new DropError("conflict", "This gift was created with a different approver key.");

  const { blockhash, lastValidBlockHeight } = await deps.chain.latestBlockhash();
  const instruction = claimInstruction({
    programId: deps.programId,
    payer: deps.approver.publicKey,
    recipient: wallet,
    approver: deps.approver.publicKey,
    mint: new PublicKey(drop.asset.mint),
    dropId: Buffer.from(drop.dropIdHex, "hex"),
    slot,
  });
  const built = buildUnsignedTransaction([instruction], deps.approver.publicKey, blockhash);
  const operationId = randomBytes(16).toString("base64url");

  try {
    await insertOperation(
      deps.db,
      {
        id: operationId,
        idempotencyKey: key,
        kind: "claim",
        identityId: viewer.identityId,
        dropId: drop.id,
        childDropId: null,
        slotIndex: slot,
        wallet: wallet.toBase58(),
        requestDigest: digest,
        messageBase64: built.message,
        blockhash,
        lastValidBlockHeight,
      },
      deps.now(),
    );
  } catch (error) {
    const raced = isUniqueViolation(error) ? await findOperationByKey(deps.db, key) : null;
    if (raced) return replay(raced, digest, drop);
    throw error;
  }

  return { operationId, transaction: built.transaction, units: drop.shareUnits.toString() };
}

function replay(op: OperationRecord, digest: string, drop: DropRecord): PreparedClaim {
  if (op.kind !== "claim" || op.requestDigest !== digest) {
    throw new DropError("conflict", "This request was already used for something else. Reload and try again.");
  }
  if (op.state !== "prepared") throw new DropError("conflict", "That claim request already finished. Start a new one.");
  return { operationId: op.id, transaction: unsignedTransactionFromMessage(op.messageBase64), units: drop.shareUnits.toString() };
}
