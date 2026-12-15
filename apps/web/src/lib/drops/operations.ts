import { PublicKey, type Transaction } from "@solana/web3.js";
import type { Viewer } from "../auth/session";
import {
  findDropById,
  findDropByPublicId,
  findOpenOperations,
  findOperation,
  markDropFunded,
  markOperationConfirmed,
  markOperationFailed,
  markOperationSubmitted,
  markSlotClaimed,
  reserveCosign,
  type DropRecord,
  type OperationKind,
  type OperationRecord,
  type OperationState,
} from "../db/drop-store";
import { ChainSendError, ChainUnavailableError, type ConfirmOutcome } from "../solana/chain";
import { isSlotClaimed, type MemeDropAccount } from "../solana/codec";
import { TransactionMismatchError, cosign, signatureOf, verifySignedTransaction } from "../solana/transactions";
import { claimBudgetRefusal, claimRefusal } from "./claim";
import type { DropDeps } from "./deps";
import { DropError, chainRefusalReason } from "./errors";
import { isOperationId, isPublicId } from "./inputs";

/**
 * Submitting and recovering operations. A signed transaction is accepted only if it is the exact one
 * the server prepared. A claim is co-signed at most once. "Funded" and "claimed" are recorded only
 * after the chain confirms them and the account on chain says so.
 */

export interface OperationView {
  readonly id: string;
  readonly kind: OperationKind;
  readonly state: OperationState;
  readonly signature: string | null;
  readonly failureReason: string | null;
  readonly publicId: string;
}

const EXPIRED_REASON = "The approval window closed before the transaction landed. Start again.";

const toView = (op: OperationRecord, drop: DropRecord, patch: Partial<OperationView> = {}): OperationView => ({
  id: op.id,
  kind: op.kind,
  state: op.state,
  signature: op.signature,
  failureReason: op.failureReason,
  publicId: drop.publicId,
  ...patch,
});

async function load(deps: DropDeps, viewer: Viewer, operationId: string): Promise<{ op: OperationRecord; drop: DropRecord }> {
  const op = isOperationId(operationId) ? await findOperation(deps.db, operationId) : null;
  // Someone else's operation looks the same as one that does not exist.
  if (!op || op.identityId !== viewer.identityId) throw new DropError("not_found", "That request was not found.");
  const drop = await findDropById(deps.db, op.dropId);
  if (!drop) throw new DropError("not_found", "That request was not found.");
  return { op, drop };
}

export async function submitOperation(deps: DropDeps, viewer: Viewer, operationId: string, signed: unknown): Promise<OperationView> {
  const { op, drop } = await load(deps, viewer, operationId);
  // A repeat submit, or one racing another tab, reports the current state instead of sending again.
  if (op.state !== "prepared") return refresh(deps, op, drop);

  let tx: Transaction;
  try {
    tx = verifySignedTransaction(typeof signed === "string" ? signed : "", op.messageBase64, new PublicKey(op.wallet));
  } catch (error) {
    if (error instanceof TransactionMismatchError) throw new DropError("transaction_mismatch", error.message);
    throw error;
  }

  if (op.kind === "claim") {
    // The slot was picked by the server when the claim was prepared; it must still be this account's own.
    const refusal = claimRefusal(drop, viewer, deps.now(), op.slotIndex ?? 0) ?? (await claimBudgetRefusal(deps, viewer));
    if (refusal) throw refusal;
    if (!(await reserveCosign(deps.db, op.id, deps.now()))) return refresh(deps, op, drop);
  }

  let raw: Uint8Array;
  let signature: string;
  try {
    raw = op.kind === "claim" ? cosign(tx, deps.approver, op.messageBase64) : new Uint8Array(tx.serialize({ requireAllSignatures: true, verifySignatures: true }));
    signature = signatureOf(tx);
  } catch {
    await markOperationFailed(deps.db, op.id, "The signed transaction could not be completed. Start again.", deps.now());
    throw new DropError("transaction_mismatch", "The signed transaction could not be completed.");
  }

  if (!(await markOperationSubmitted(deps.db, op.id, signature, deps.now()))) return refresh(deps, op, drop);
  const submitted: OperationRecord = { ...op, state: "submitted", signature };

  try {
    await deps.chain.sendRaw(raw);
  } catch (error) {
    if (error instanceof ChainSendError) {
      const reason = chainRefusalReason(error.logs, error.message);
      await markOperationFailed(deps.db, op.id, reason, deps.now());
      return toView(submitted, drop, { state: "failed", failureReason: reason });
    }
    // The send may or may not have reached the network; the operation can be checked again later.
    if (error instanceof ChainUnavailableError) return toView(submitted, drop);
    throw error;
  }

  try {
    const outcome = await deps.chain.confirm(signature, op.blockhash, op.lastValidBlockHeight);
    return await settle(deps, submitted, drop, outcome);
  } catch (error) {
    if (error instanceof ChainUnavailableError) return toView(submitted, drop);
    throw error;
  }
}

/** The latest state of an operation, checking the chain if its result is not known yet. */
export async function readOperation(deps: DropDeps, viewer: Viewer, operationId: string): Promise<OperationView> {
  const { op, drop } = await load(deps, viewer, operationId);
  try {
    return await refresh(deps, op, drop);
  } catch (error) {
    if (error instanceof ChainUnavailableError) return toView(op, drop);
    throw error;
  }
}

/**
 * Settles this gift's sent transactions whose result is not recorded yet, for when the person who sent
 * them left before the network confirmed. The gift and share pages call it, so a funded or claimed gift
 * shows as such without that person's browser. It only reads the chain; it never sends anything.
 */
export async function reconcileDrop(deps: DropDeps, publicId: string): Promise<void> {
  if (!isPublicId(publicId)) return;
  const drop = await findDropByPublicId(deps.db, publicId);
  if (!drop) return;
  for (const op of await findOpenOperations(deps.db, drop.id)) {
    try {
      await refresh(deps, op, drop);
    } catch (error) {
      // The network may be down; the page shows what the database knows and a later visit tries again.
      if (!(error instanceof ChainUnavailableError)) throw error;
    }
  }
}

async function refresh(deps: DropDeps, op: OperationRecord, drop: DropRecord): Promise<OperationView> {
  if (op.state === "confirmed" || op.state === "failed") return toView(op, drop);

  if (op.state === "submitted" && op.signature) {
    const state = await deps.chain.signatureState(op.signature);
    if (state === "confirmed" || state === "failed") return settle(deps, op, drop, state);
    if ((await deps.chain.blockHeight()) <= op.lastValidBlockHeight) return toView(op, drop);
    // Past its last valid block: look once more, since it may have landed at the very end.
    const last = await deps.chain.signatureState(op.signature);
    return settle(deps, op, drop, last === "confirmed" || last === "failed" ? last : "expired");
  }

  // Prepared but never submitted, or stuck while co-signing: it fails once its blockhash runs out.
  if ((await deps.chain.blockHeight()) > op.lastValidBlockHeight) {
    await markOperationFailed(deps.db, op.id, EXPIRED_REASON, deps.now());
    return toView(op, drop, { state: "failed", failureReason: EXPIRED_REASON });
  }
  return toView(op, drop);
}

async function settle(deps: DropDeps, op: OperationRecord, drop: DropRecord, outcome: ConfirmOutcome): Promise<OperationView> {
  const now = deps.now();
  if (outcome === "pending") return toView(op, drop);
  if (outcome === "failed" || outcome === "expired") {
    const reason = outcome === "failed" ? "The transaction failed on chain." : EXPIRED_REASON;
    await markOperationFailed(deps.db, op.id, reason, now);
    return toView(op, drop, { state: "failed", failureReason: reason });
  }

  const signature = op.signature ?? "";
  const account = await deps.chain.readDrop(new PublicKey(drop.dropAddress));
  const problem = account ? mismatch(deps, op, drop, account) : "The gift was not found on chain.";
  if (problem) {
    await markOperationFailed(deps.db, op.id, problem, now);
    return toView(op, drop, { state: "failed", failureReason: problem });
  }

  await deps.db.transaction(async (tx) => {
    if (op.kind === "fund") await markDropFunded(tx, drop.id, signature, now);
    else await markSlotClaimed(tx, { dropId: drop.id, slotIndex: op.slotIndex ?? 0, wallet: op.wallet, identityId: op.identityId, signature }, now);
    await markOperationConfirmed(tx, op.id, now);
  });
  return toView(op, drop, { state: "confirmed", signature });
}

/** Checks the account on chain is the gift the database describes. Null when it matches. */
function mismatch(deps: DropDeps, op: OperationRecord, drop: DropRecord, account: MemeDropAccount): string | null {
  if (op.kind === "claim") return isSlotClaimed(account, op.slotIndex ?? 0) ? null : "The claim did not reach the gift on chain.";
  const matches =
    Buffer.from(account.dropId).toString("hex") === drop.dropIdHex &&
    account.funder.toBase58() === op.wallet &&
    account.approver.equals(deps.approver.publicKey) &&
    account.mint.toBase58() === drop.asset.mint &&
    account.shareUnits === drop.shareUnits &&
    account.slotCount === drop.slotCount &&
    account.expiresAt === BigInt(drop.expiresAt.getTime() / 1000) &&
    Buffer.from(account.rosterCommitment).toString("hex") === drop.rosterCommitmentHex;
  return matches ? null : "The gift on chain does not match the one prepared.";
}
