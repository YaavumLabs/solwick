import { PublicKey, Transaction } from "@solana/web3.js";
import type { Viewer } from "../auth/session";
import {
  findDropById,
  findDropByPublicId,
  findOpenOperations,
  findOperation,
  insertHandoff,
  markDropFunded,
  markDropRefunded,
  markOperationConfirmed,
  markOperationFailed,
  markOperationSubmitted,
  markSlotClaimed,
  reserveCosign,
  type DropRecord,
  type GuestSlotRecord,
  type OperationKind,
  type OperationRecord,
  type OperationState,
} from "../db/drop-store";
import { isUniqueViolation } from "../db/types";
import { ChainSendError, ChainUnavailableError, type ConfirmOutcome } from "../solana/chain";
import { isSlotClaimed, type MemeDropAccount } from "../solana/codec";
import { TransactionMismatchError, cosign, signatureOf, unsignedTransactionFromMessage, verifySignedTransaction } from "../solana/transactions";
import { claimBudgetRefusal, claimRefusal, inFlightConflict, inFlightRefusal, wrongAccount } from "./claim";
import type { DropDeps } from "./deps";
import { DropError, chainRefusalReason } from "./errors";
import { isOperationId, isPublicId } from "./inputs";
import { passRefusal } from "./pass";

/**
 * Submitting and recovering operations. A signed transaction is accepted only if it is the exact one
 * the server prepared. A claim or a pass is co-signed at most once. "Funded", "claimed" and "passed on"
 * are recorded only after the chain confirms them and the accounts on chain say so; a passed-on gift's
 * new link is given out only then.
 */

export interface OperationView {
  readonly id: string;
  readonly kind: OperationKind;
  readonly state: OperationState;
  readonly signature: string | null;
  readonly failureReason: string | null;
  readonly publicId: string;
  /** For a pass: the new gift's link, once the chain has confirmed it. Null before then and for other kinds. */
  readonly childPublicId: string | null;
}

/** An operation with the gift it acts on and, for a pass, the new gift it creates. */
interface Context {
  readonly op: OperationRecord;
  readonly drop: DropRecord;
  readonly child: DropRecord | null;
}

type ViewPatch = Partial<Pick<OperationView, "state" | "signature" | "failureReason">>;

const EXPIRED_REASON = "The approval window closed before the transaction landed. Start again.";

function toView(ctx: Context, patch: ViewPatch = {}): OperationView {
  const view = {
    id: ctx.op.id,
    kind: ctx.op.kind,
    state: ctx.op.state,
    signature: ctx.op.signature,
    failureReason: ctx.op.failureReason,
    publicId: ctx.drop.publicId,
    ...patch,
  };
  return { ...view, childPublicId: view.state === "confirmed" && ctx.child ? ctx.child.publicId : null };
}

async function contextOf(deps: DropDeps, op: OperationRecord): Promise<Context | null> {
  const drop = await findDropById(deps.db, op.dropId);
  if (!drop) return null;
  const child = op.childDropId ? await findDropById(deps.db, op.childDropId) : null;
  if (op.kind === "pass" && !child) return null;
  return { op, drop, child };
}

async function load(deps: DropDeps, viewer: Viewer, operationId: string): Promise<Context> {
  const op = isOperationId(operationId) ? await findOperation(deps.db, operationId) : null;
  // Someone else's operation looks the same as one that does not exist.
  const ctx = op && op.identityId === viewer.identityId ? await contextOf(deps, op) : null;
  if (!ctx) throw new DropError("not_found", "That request was not found.");
  return ctx;
}

/**
 * Takes the approver's one signature for this operation. The database refuses it while another claim or
 * pass of the same slot is on its way (two tabs racing past the in-flight check), so only one of them
 * is ever co-signed and sent.
 */
async function reserveSlotCosign(deps: DropDeps, operationId: string): Promise<boolean> {
  try {
    return await reserveCosign(deps.db, operationId, deps.now());
  } catch (error) {
    if (isUniqueViolation(error)) throw inFlightConflict();
    throw error;
  }
}

/**
 * The same checks as when the claim or pass was prepared, run again just before the approver co-signs.
 * The slot was picked by the server when the operation was prepared; it must still be this account's own.
 */
async function cosignRefusal(deps: DropDeps, viewer: Viewer, ctx: Context): Promise<DropError | null> {
  const now = deps.now();
  const slotIndex = ctx.op.slotIndex;
  if (slotIndex === null) return wrongAccount(ctx.drop);
  const refusal = ctx.op.kind === "pass" ? passRefusal(ctx.drop, viewer, now, slotIndex) : claimRefusal(ctx.drop, viewer, now, slotIndex);
  return refusal ?? (await inFlightRefusal(deps, ctx.drop, viewer)) ?? (await claimBudgetRefusal(deps, viewer));
}

/** The guest slot a claim or pass acts on. Null for funding, or if the slot is missing. */
const operationSlot = (ctx: Context): GuestSlotRecord | null =>
  ctx.op.slotIndex === null ? null : (ctx.drop.slots.find((slot) => slot.index === ctx.op.slotIndex) ?? null);

export async function submitOperation(deps: DropDeps, viewer: Viewer, operationId: string, signed: unknown): Promise<OperationView> {
  const ctx = await load(deps, viewer, operationId);
  const { op } = ctx;
  // A repeat submit, or one racing another tab, reports the current state instead of sending again. A
  // refund is signed by the approver alone (sendRefund), so a copy from the browser is never used.
  if (op.state !== "prepared" || op.kind === "refund") return refresh(deps, ctx);

  let tx: Transaction;
  try {
    tx = verifySignedTransaction(typeof signed === "string" ? signed : "", op.messageBase64, new PublicKey(op.wallet));
  } catch (error) {
    if (error instanceof TransactionMismatchError) throw new DropError("transaction_mismatch", error.message);
    throw error;
  }

  const cosigned = op.kind !== "fund";
  if (cosigned) {
    const refusal = await cosignRefusal(deps, viewer, ctx);
    if (refusal) throw refusal;
    if (!(await reserveSlotCosign(deps, op.id))) return refresh(deps, ctx);
  }

  let raw: Uint8Array;
  let signature: string;
  try {
    raw = cosigned ? cosign(tx, deps.approver, op.messageBase64) : new Uint8Array(tx.serialize({ requireAllSignatures: true, verifySignatures: true }));
    signature = signatureOf(tx);
  } catch {
    await markOperationFailed(deps.db, op.id, "The signed transaction could not be completed. Start again.", deps.now());
    throw new DropError("transaction_mismatch", "The signed transaction could not be completed.");
  }
  return sendAndSettle(deps, ctx, raw, signature);
}

/**
 * Sends a refund, which only the approver signs: the program fixes its amount (the unclaimed shares) and its
 * destination (the recorded funder), so no wallet has to approve it. lib/drops/refund.ts checks who may ask.
 */
export async function sendRefund(deps: DropDeps, viewer: Viewer, operationId: string): Promise<OperationView> {
  const ctx = await load(deps, viewer, operationId);
  const { op } = ctx;
  if (op.kind !== "refund") throw new DropError("not_found", "That request was not found.");
  if (op.state !== "prepared") return refresh(deps, ctx);
  // The database refuses this while another refund of the same gift is on its way.
  if (!(await reserveSlotCosign(deps, op.id))) return refresh(deps, ctx);

  let raw: Uint8Array;
  let signature: string;
  try {
    const tx = Transaction.from(Buffer.from(unsignedTransactionFromMessage(op.messageBase64), "base64"));
    raw = cosign(tx, deps.approver, op.messageBase64);
    signature = signatureOf(tx);
  } catch {
    await markOperationFailed(deps.db, op.id, "The refund could not be signed. Start again.", deps.now());
    throw new DropError("transaction_mismatch", "The refund could not be signed.");
  }
  return sendAndSettle(deps, ctx, raw, signature);
}

/** Records the signature, sends the transaction and settles it once the network answers. */
async function sendAndSettle(deps: DropDeps, ctx: Context, raw: Uint8Array, signature: string): Promise<OperationView> {
  const { op } = ctx;
  if (!(await markOperationSubmitted(deps.db, op.id, signature, deps.now()))) return refresh(deps, ctx);
  const submitted: Context = { ...ctx, op: { ...op, state: "submitted", signature } };

  try {
    await deps.chain.sendRaw(raw);
  } catch (error) {
    if (error instanceof ChainSendError) {
      const reason = chainRefusalReason(error.logs, error.message);
      await markOperationFailed(deps.db, op.id, reason, deps.now());
      return toView(submitted, { state: "failed", failureReason: reason });
    }
    // The send may or may not have reached the network; the operation can be checked again later.
    if (error instanceof ChainUnavailableError) return toView(submitted);
    throw error;
  }

  try {
    const outcome = await deps.chain.confirm(signature, op.blockhash, op.lastValidBlockHeight);
    return await settle(deps, submitted, outcome);
  } catch (error) {
    if (error instanceof ChainUnavailableError) return toView(submitted);
    throw error;
  }
}

/** The latest state of an operation, checking the chain if its result is not known yet. */
export async function readOperation(deps: DropDeps, viewer: Viewer, operationId: string): Promise<OperationView> {
  const ctx = await load(deps, viewer, operationId);
  try {
    return await refresh(deps, ctx);
  } catch (error) {
    if (error instanceof ChainUnavailableError) return toView(ctx);
    throw error;
  }
}

/**
 * Settles the sent transactions of this gift whose result is not recorded yet, for when the person who
 * sent them left before the network confirmed. That includes a pass that creates this gift. The gift
 * and share pages call it, so a funded, claimed or passed-on gift shows as such without that person's
 * browser. It only reads the chain; it never sends anything.
 */
export async function reconcileDrop(deps: DropDeps, publicId: string): Promise<void> {
  if (!isPublicId(publicId)) return;
  const drop = await findDropByPublicId(deps.db, publicId);
  if (!drop) return;
  for (const op of await findOpenOperations(deps.db, drop.id)) {
    const ctx = await contextOf(deps, op);
    if (!ctx) continue;
    try {
      await refresh(deps, ctx);
    } catch (error) {
      // The network may be down; the page shows what the database knows and a later visit tries again.
      if (!(error instanceof ChainUnavailableError)) throw error;
    }
  }
}

async function refresh(deps: DropDeps, ctx: Context): Promise<OperationView> {
  const { op } = ctx;
  if (op.state === "confirmed" || op.state === "failed") return toView(ctx);

  if (op.state === "submitted" && op.signature) {
    const state = await deps.chain.signatureState(op.signature);
    if (state === "confirmed" || state === "failed") return settle(deps, ctx, state);
    if ((await deps.chain.blockHeight()) <= op.lastValidBlockHeight) return toView(ctx);
    // Past its last valid block: look once more, since it may have landed at the very end.
    const last = await deps.chain.signatureState(op.signature);
    return settle(deps, ctx, last === "confirmed" || last === "failed" ? last : "expired");
  }

  // Prepared but never submitted, or stuck while co-signing: it fails once its blockhash runs out.
  if ((await deps.chain.blockHeight()) > op.lastValidBlockHeight) {
    await markOperationFailed(deps.db, op.id, EXPIRED_REASON, deps.now());
    return toView(ctx, { state: "failed", failureReason: EXPIRED_REASON });
  }
  return toView(ctx);
}

async function settle(deps: DropDeps, ctx: Context, outcome: ConfirmOutcome): Promise<OperationView> {
  const { op, drop, child } = ctx;
  const now = deps.now();
  if (outcome === "pending") return toView(ctx);
  if (outcome === "failed" || outcome === "expired") {
    const reason = outcome === "failed" ? "The transaction failed on chain." : EXPIRED_REASON;
    await markOperationFailed(deps.db, op.id, reason, now);
    return toView(ctx, { state: "failed", failureReason: reason });
  }

  const signature = op.signature ?? "";
  const account = await deps.chain.readDrop(new PublicKey(drop.dropAddress));
  const problem = await chainProblem(deps, ctx, account);
  if (problem) {
    await markOperationFailed(deps.db, op.id, problem, now);
    return toView(ctx, { state: "failed", failureReason: problem });
  }

  // The chain has confirmed all of this, so each write is idempotent: a false return only means another
  // settle (a second tab or a page visit) recorded it first. chainProblem has checked the slot exists.
  const slot = operationSlot(ctx);
  await deps.db.transaction(async (tx) => {
    if (op.kind === "fund") await markDropFunded(tx, drop.id, signature, now);
    else if (op.kind === "refund" && account) await markDropRefunded(tx, drop.id, signature, account.refundedUnits, now);
    else if (slot) await markSlotClaimed(tx, { dropId: drop.id, slotIndex: slot.index, wallet: op.wallet, identityId: op.identityId, signature }, now);
    if (op.kind === "pass" && child && slot) {
      await markDropFunded(tx, child.id, signature, now);
      await insertHandoff(
        tx,
        {
          // The passer's own slot: for a Token Rain gift that is not slot 0.
          parentSlotId: slot.id,
          childDropId: child.id,
          keptUnits: drop.shareUnits - child.shareUnits,
          passedUnits: child.shareUnits,
          destination: op.wallet,
          signature,
        },
        now,
      );
    }
    await markOperationConfirmed(tx, op.id, now);
  });
  return toView(ctx, { state: "confirmed", signature });
}

/** Checks the accounts on chain are what the database describes. Null when they match. */
async function chainProblem(deps: DropDeps, ctx: Context, account: MemeDropAccount | null): Promise<string | null> {
  const { op, drop, child } = ctx;
  if (!account) return "The gift was not found on chain.";
  if (op.kind === "fund") return matchesSaved(deps, drop, account, op.wallet) ? null : "The gift on chain does not match the one prepared.";
  if (op.kind === "refund") return account.refunded && account.refundedUnits > 0n ? null : "The refund did not reach the gift on chain.";
  const slot = operationSlot(ctx);
  if (!slot) return "The guest slot for this request was not found.";
  if (!isSlotClaimed(account, slot.index)) return "The claim did not reach the gift on chain.";
  if (op.kind === "claim") return null;

  if (!child) return "The new gift was not found.";
  const childAccount = await deps.chain.readDrop(new PublicKey(child.dropAddress));
  if (!childAccount) return "The new gift was not found on chain.";
  const matches =
    matchesSaved(deps, child, childAccount, op.wallet) && childAccount.parent.toBase58() === drop.dropAddress && childAccount.depth === drop.depth + 1;
  return matches ? null : "The new gift on chain does not match the one prepared.";
}

/** The gift account on chain is the one saved: same id, funder, approver, token, amounts, deadline and roster. */
function matchesSaved(deps: DropDeps, saved: DropRecord, account: MemeDropAccount, funder: string): boolean {
  return (
    Buffer.from(account.dropId).toString("hex") === saved.dropIdHex &&
    account.funder.toBase58() === funder &&
    account.approver.equals(deps.approver.publicKey) &&
    account.mint.toBase58() === saved.asset.mint &&
    account.shareUnits === saved.shareUnits &&
    account.slotCount === saved.slotCount &&
    account.expiresAt === BigInt(saved.expiresAt.getTime() / 1000) &&
    Buffer.from(account.rosterCommitment).toString("hex") === saved.rosterCommitmentHex
  );
}
