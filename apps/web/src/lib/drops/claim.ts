import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import type { Viewer } from "../auth/session";
import { countClaimsSince, findDropByPublicId, findOperationByKey, insertOperation, type DropRecord, type OperationRecord } from "../db/drop-store";
import { isUniqueViolation } from "../db/types";
import { isSlotClaimed } from "../solana/codec";
import { claimInstruction } from "../solana/instructions";
import { buildUnsignedTransaction, unsignedTransactionFromMessage } from "../solana/transactions";
import { CLAIM_CUTOFF_MS, limitsOf, type DropDeps } from "./deps";
import { DropError } from "./errors";
import { isPublicId, parseWallet, requestDigest, scopedIdempotencyKey } from "./inputs";
import { claimedCount, selectSlot } from "./slots";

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

const DAY_MS = 86_400_000;

const asRecord = (input: unknown): Record<string, unknown> =>
  input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

/**
 * Why this viewer cannot claim this gift now, or null if they can. Order matters for the message shown.
 *
 * @param slotIndex  The slot an operation was prepared for. When given, it must be the viewer's own slot,
 *   so the approver never co-signs a claim for someone else's place on the roster.
 */
export function claimRefusal(drop: DropRecord, viewer: Viewer, now: Date, slotIndex?: number): DropError | null {
  if (drop.state !== "funded") return new DropError("not_funded", "This gift is not funded yet.");
  if (claimedCount(drop) === drop.slots.length) return new DropError("already_claimed", "This gift was already claimed.");
  const slot = selectSlot(drop, viewer);
  if (!slot || (slotIndex !== undefined && slot.index !== slotIndex)) {
    return new DropError("wrong_account", drop.slots.length > 1 ? "This gift is for a guest list you are not on." : "This gift belongs to a different account.");
  }
  if (slot.status === "claimed") return new DropError("already_claimed", "You already claimed your share of this gift.");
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

export async function prepareClaim(deps: DropDeps, viewer: Viewer, publicId: string, input: unknown): Promise<PreparedClaim> {
  if (!isPublicId(publicId)) throw new DropError("not_found", "There is no gift at this link.");
  const fields = asRecord(input);
  const key = scopedIdempotencyKey(viewer.identityId, fields.idempotencyKey);
  const wallet = parseWallet(fields.wallet);
  if (wallet.equals(deps.approver.publicKey)) throw new DropError("invalid_input", "Use your own wallet.", { wallet: "Use your own wallet." });

  const drop = await findDropByPublicId(deps.db, publicId);
  if (!drop) throw new DropError("not_found", "There is no gift at this link.");
  // The server picks the slot from the signed-in account; anything the browser sends about slots is ignored.
  const slotIndex = selectSlot(drop, viewer)?.index ?? 0;
  const digest = requestDigest({ kind: "claim", drop: drop.id, slot: slotIndex, wallet: wallet.toBase58() });

  const existing = await findOperationByKey(deps.db, key);
  if (existing) return replay(existing, digest, drop);

  const refusal = claimRefusal(drop, viewer, deps.now()) ?? (await claimBudgetRefusal(deps, viewer));
  if (refusal) throw refusal;

  // The chain is the source of truth: check the slot there too before preparing anything.
  const account = await deps.chain.readDrop(new PublicKey(drop.dropAddress));
  if (!account) throw new DropError("not_funded", "This gift is not on chain yet.");
  if (isSlotClaimed(account, slotIndex)) throw new DropError("already_claimed", "This gift was already claimed.");
  if (!account.approver.equals(deps.approver.publicKey)) throw new DropError("conflict", "This gift was created with a different approver key.");

  const { blockhash, lastValidBlockHeight } = await deps.chain.latestBlockhash();
  const instruction = claimInstruction({
    programId: deps.programId,
    payer: deps.approver.publicKey,
    recipient: wallet,
    approver: deps.approver.publicKey,
    mint: new PublicKey(drop.asset.mint),
    dropId: Buffer.from(drop.dropIdHex, "hex"),
    slot: slotIndex,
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
        slotIndex,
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
