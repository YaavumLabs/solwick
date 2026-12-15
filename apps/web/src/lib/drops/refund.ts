import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import type { Viewer } from "../auth/session";
import { findDropByPublicId, findOperationByKey, hasOpenRefund, insertOperation, type DropRecord, type OperationRecord } from "../db/drop-store";
import { isUniqueViolation } from "../db/types";
import { refundExpiredInstruction } from "../solana/instructions";
import { buildUnsignedTransaction } from "../solana/transactions";
import { limitsOf, type DropDeps } from "./deps";
import { DropError } from "./errors";
import { isPublicId, requestDigest, scopedIdempotencyKey } from "./inputs";
import { readOperation, sendRefund, type OperationView } from "./operations";
import { isPastDeadline, unclaimedUnits } from "./slots";

/**
 * Refunding an expired gift ("Refund unclaimed"). Only the account whose wallet funded the gift may ask:
 * the sender of a gift, or whoever passed a child gift on (the program records them as its funder). The
 * server builds `refund_expired` with its approver as caller and fee payer and signs it alone, so no wallet
 * has to be connected. The program decides the amount (the unclaimed shares) and the destination (the
 * recorded funder's token account); nothing here can send the tokens anywhere else. The refund is recorded
 * only once the chain confirms it.
 */

const NOT_FOUND = "There is no gift at this link.";
const IN_FLIGHT = "We're checking the refund. You don't need to ask again.";
const NOTHING_LEFT = "Every share was claimed, so there is nothing to refund.";
const ALREADY = "This gift was already refunded.";

const asRecord = (input: unknown): Record<string, unknown> =>
  input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

const notExpiredYet = (drop: Pick<DropRecord, "expiresAt">): DropError =>
  new DropError("not_expired", `This gift can be refunded after it expires on ${drop.expiresAt.toUTCString()}.`);

/** Why this viewer cannot refund this gift now, or null if they can. Order matters for the message shown. */
export function refundRefusal(drop: DropRecord, viewer: Pick<Viewer, "identityId">, now: Date): DropError | null {
  if (drop.state !== "funded") return new DropError("not_funded", "This gift is not funded yet.");
  if (drop.senderIdentityId !== viewer.identityId) return new DropError("wrong_account", "Only the person who funded this gift can refund it.");
  if (drop.refundSignature) return new DropError("already_refunded", ALREADY);
  if (unclaimedUnits(drop) === 0n) return new DropError("nothing_to_refund", NOTHING_LEFT);
  if (!isPastDeadline(drop, now)) return notExpiredYet(drop);
  return null;
}

export async function refundDrop(deps: DropDeps, viewer: Viewer, publicId: string, input: unknown): Promise<OperationView> {
  if (!isPublicId(publicId)) throw new DropError("not_found", NOT_FOUND);
  const key = scopedIdempotencyKey(viewer.identityId, asRecord(input).idempotencyKey);
  const drop = await findDropByPublicId(deps.db, publicId);
  if (!drop) throw new DropError("not_found", NOT_FOUND);
  const digest = requestDigest({ kind: "refund", drop: drop.id });

  const existing = await findOperationByKey(deps.db, key);
  if (existing) return replay(deps, viewer, existing, digest);

  const refusal = refundRefusal(drop, viewer, deps.now()) ?? (await inFlightRefusal(deps, drop)) ?? (await approverRefusal(deps));
  if (refusal) throw refusal;
  await checkRefundableOnChain(deps, drop);

  const { blockhash, lastValidBlockHeight } = await deps.chain.latestBlockhash();
  const instruction = refundExpiredInstruction({
    programId: deps.programId,
    caller: deps.approver.publicKey,
    mint: new PublicKey(drop.asset.mint),
    dropId: Buffer.from(drop.dropIdHex, "hex"),
    funder: new PublicKey(drop.funderWallet),
  });
  const built = buildUnsignedTransaction([instruction], deps.approver.publicKey, blockhash);
  const operationId = randomBytes(16).toString("base64url");

  try {
    await insertOperation(
      deps.db,
      {
        id: operationId,
        idempotencyKey: key,
        kind: "refund",
        identityId: viewer.identityId,
        dropId: drop.id,
        childDropId: null,
        slotIndex: null,
        // Where the refund lands. The program sends it to the recorded funder whatever the server says.
        wallet: drop.funderWallet,
        requestDigest: digest,
        messageBase64: built.message,
        blockhash,
        lastValidBlockHeight,
      },
      deps.now(),
    );
  } catch (error) {
    const raced = isUniqueViolation(error) ? await findOperationByKey(deps.db, key) : null;
    if (raced) return replay(deps, viewer, raced, digest);
    throw error;
  }
  return sendRefund(deps, viewer, operationId);
}

/** A repeated request reports the refund it started the first time; a different request is refused. */
async function replay(deps: DropDeps, viewer: Viewer, op: OperationRecord, digest: string): Promise<OperationView> {
  if (op.kind !== "refund" || op.requestDigest !== digest) {
    throw new DropError("conflict", "This request was already used for something else. Reload and try again.");
  }
  return op.state === "prepared" ? sendRefund(deps, viewer, op.id) : readOperation(deps, viewer, op.id);
}

async function inFlightRefusal(deps: DropDeps, drop: DropRecord): Promise<DropError | null> {
  return (await hasOpenRefund(deps.db, drop.id)) ? new DropError("conflict", IN_FLIGHT) : null;
}

/** The approver pays the refund's fee, so refunds pause with claims while it is low on SOL. */
async function approverRefusal(deps: DropDeps): Promise<DropError | null> {
  if ((await deps.chain.lamports(deps.approver.publicKey)) < limitsOf(deps).approverFloorLamports) {
    return new DropError("claims_paused", "Refunds are paused while the service tops up its devnet SOL. Try again later.");
  }
  return null;
}

/** The chain is the source of truth: the gift must exist, match, hold unclaimed shares and be past its deadline there too. */
async function checkRefundableOnChain(deps: DropDeps, drop: DropRecord): Promise<void> {
  const account = await deps.chain.readDrop(new PublicKey(drop.dropAddress));
  if (!account) throw new DropError("not_funded", "This gift is not on chain.");
  if (account.refunded) throw new DropError("already_refunded", ALREADY);
  if (account.funder.toBase58() !== drop.funderWallet) throw new DropError("conflict", "This gift on chain does not match the one saved.");
  if (account.claimedCount >= account.slotCount) throw new DropError("nothing_to_refund", NOTHING_LEFT);
  if (BigInt(Math.floor(deps.now().getTime() / 1000)) < account.expiresAt) throw notExpiredYet(drop);
}
