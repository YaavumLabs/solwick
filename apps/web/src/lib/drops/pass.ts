import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { parseGithubHandle, type GithubAccount } from "../auth/github";
import type { Viewer } from "../auth/session";
import {
  findDropById,
  findDropByPublicId,
  findOperationByKey,
  insertDrop,
  insertOperation,
  type DropRecord,
  type NewDrop,
  type OperationRecord,
} from "../db/drop-store";
import { isUniqueViolation } from "../db/types";
import { canPassAtDepth, isSlotClaimed } from "../solana/codec";
import { associatedTokenAddress, claimAndPassInstruction, dropAddress } from "../solana/instructions";
import { buildUnsignedTransaction, unsignedTransactionFromMessage } from "../solana/transactions";
import { formatTokenAmount } from "./amount";
import { claimBudgetRefusal, claimRefusal, inFlightRefusal, viewerSlotIndex, wrongAccount } from "./claim";
import { singleGuestCommitment } from "./commitment";
import { checkCaption } from "./compose";
import { lifetimeEnd, resolveRecipient } from "./create";
import { giftLifetimeOf, type DropDeps } from "./deps";
import { DropError } from "./errors";
import { isPublicId, parseWallet, requestDigest, scopedIdempotencyKey } from "./inputs";
import { computeSplit, type PassSplit } from "./split";
import { defaultAltText, findTemplate } from "./templates";

/**
 * Passing a gift on ("Keep some, pass the rest"). The recipient keeps part of their share and the rest
 * becomes a new one-person gift for someone else, in one `claim_and_pass` transaction. As with a claim,
 * the server builds the exact transaction with its approver as fee payer and co-signer, and the
 * recipient's wallet signs it. The split is worked out here in base units; the browser only shows it.
 * The new gift's link is not handed out until the chain confirms it exists (see operations.ts).
 */

export interface PassSplitView {
  /** Exact base units, as decimal strings. */
  readonly keepUnits: string;
  readonly passUnits: string;
  readonly keepDisplay: string;
  readonly passDisplay: string;
  readonly keepPercent: number;
  readonly symbol: string;
  readonly decimals: number;
}

export interface PassPreview {
  readonly split: PassSplitView;
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  readonly recipient: { readonly login: string; readonly avatarUrl: string | null };
  /** When the new gift will expire if nobody claims it. Its tokens then go back to the person passing it on. */
  readonly expiresAt: string;
}

export interface PreparedPass {
  readonly operationId: string;
  /** The unsigned `claim_and_pass` transaction for the wallet, base64. */
  readonly transaction: string;
  readonly keepUnits: string;
  readonly passUnits: string;
}

interface PassInput {
  readonly caption: string;
  readonly recipientLogin: string;
  readonly split: PassSplit;
}

/** A passed-on gift has one guest, in slot 0. The slot being passed from comes from viewerSlotIndex, as for a claim. */
const CHILD_SLOT = 0;
const DEPTH_REACHED = "This gift has been passed on as many times as allowed. Keep it instead.";

const asRecord = (input: unknown): Record<string, unknown> =>
  input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

/**
 * Why this viewer cannot pass this gift on now, or null if they can: everything that stops a claim of their
 * own slot, plus the depth cap. A Token Rain guest passes on only their own share.
 */
export function passRefusal(drop: DropRecord, viewer: Viewer, now: Date, slotIndex?: number): DropError | null {
  const refusal = claimRefusal(drop, viewer, now, slotIndex);
  if (refusal) return refusal;
  if (!canPassAtDepth(drop.depth)) return new DropError("max_depth", DEPTH_REACHED);
  return null;
}

async function loadPassable(deps: DropDeps, viewer: Viewer, publicId: string): Promise<DropRecord> {
  const drop = isPublicId(publicId) ? await findDropByPublicId(deps.db, publicId) : null;
  if (!drop) throw new DropError("not_found", "There is no gift at this link.");
  const refusal = passRefusal(drop, viewer, deps.now());
  if (refusal) throw refusal;
  return drop;
}

const splitView = (drop: DropRecord, split: PassSplit): PassSplitView => ({
  keepUnits: split.keepUnits.toString(),
  passUnits: split.passUnits.toString(),
  keepDisplay: formatTokenAmount(split.keepUnits, drop.asset.decimals),
  passDisplay: formatTokenAmount(split.passUnits, drop.asset.decimals),
  keepPercent: split.keepPercent,
  symbol: drop.asset.symbol,
  decimals: drop.asset.decimals,
});

/** Every field problem at once, so the drawer can mark them all. */
function checkPassInput(drop: DropRecord, fields: Record<string, unknown>): PassInput {
  const errors: Record<string, string> = {};
  const caption = checkCaption(fields.caption);
  if (!caption.ok) errors.caption = caption.error;
  const recipientLogin = typeof fields.recipient === "string" ? parseGithubHandle(fields.recipient) : null;
  if (recipientLogin === null) errors.recipient = "Enter a GitHub username or profile link.";
  let split: PassSplit | null = null;
  try {
    split = computeSplit(drop.shareUnits, drop.asset.decimals, fields);
  } catch (error) {
    if (!(error instanceof DropError) || !error.fields?.keep) throw error;
    errors.keep = error.fields.keep;
  }
  if (!caption.ok || recipientLogin === null || split === null) throw new DropError("invalid_input", "Check the highlighted fields.", errors);
  return { caption: caption.caption, recipientLogin, split };
}

function childAltText(drop: DropRecord, caption: string): string {
  const template = findTemplate(drop.templateId);
  return template ? defaultAltText(template, caption) : caption;
}

/** The exact split for a keep percentage or amount, for the drawer's slider. Reads the database only. */
export async function previewSplit(deps: DropDeps, viewer: Viewer, publicId: string, input: unknown): Promise<PassSplitView> {
  const drop = await loadPassable(deps, viewer, publicId);
  return splitView(drop, computeSplit(drop.shareUnits, drop.asset.decimals, input));
}

/** The review step: the split, the caption and the next recipient's account, checked the same way as a new gift's. */
export async function previewPass(deps: DropDeps, viewer: Viewer, publicId: string, input: unknown): Promise<PassPreview> {
  const drop = await loadPassable(deps, viewer, publicId);
  const { caption, recipientLogin, split } = checkPassInput(drop, asRecord(input));
  const refusal = await claimBudgetRefusal(deps, viewer);
  if (refusal) throw refusal;
  const recipient = await resolveRecipient(deps, viewer, recipientLogin);
  return {
    split: splitView(drop, split),
    caption,
    templateId: drop.templateId,
    altText: childAltText(drop, caption),
    recipient: { login: recipient.login, avatarUrl: recipient.avatarUrl },
    expiresAt: lifetimeEnd(deps.now(), giftLifetimeOf(deps)).toISOString(),
  };
}

/** The chain is the source of truth: check the slot, the approver, the depth and the share there before preparing anything. */
async function checkPassableOnChain(deps: DropDeps, drop: DropRecord, slot: number): Promise<void> {
  const account = await deps.chain.readDrop(new PublicKey(drop.dropAddress));
  if (!account) throw new DropError("not_funded", "This gift is not on chain yet.");
  if (isSlotClaimed(account, slot)) throw new DropError("already_claimed", "This gift was already claimed.");
  if (!account.approver.equals(deps.approver.publicKey)) throw new DropError("conflict", "This gift was created with a different approver key.");
  if (!canPassAtDepth(account.depth)) throw new DropError("max_depth", DEPTH_REACHED);
  if (account.shareUnits !== drop.shareUnits) throw new DropError("conflict", "This gift on chain does not match the one saved.");
}

/** The new one-guest gift: its on-chain id, address, expiry and roster commitment, fixed before the transaction is built. */
interface ChildPlan {
  readonly dropId: Uint8Array;
  readonly address: PublicKey;
  readonly salt: Uint8Array;
  readonly expiresAt: Date;
  readonly rosterCommitment: Uint8Array;
}

function planChild(deps: DropDeps, recipient: GithubAccount, passUnits: bigint, now: Date): ChildPlan {
  const dropId = new Uint8Array(randomBytes(16));
  const salt = new Uint8Array(randomBytes(32));
  const rosterCommitment = singleGuestCommitment({ dropId, slot: CHILD_SLOT, shareUnits: passUnits, salt, provider: "github", providerUserId: recipient.id });
  return { dropId, address: dropAddress(deps.programId, dropId), salt, expiresAt: lifetimeEnd(now, giftLifetimeOf(deps)), rosterCommitment };
}

function childRecord(deps: DropDeps, drop: DropRecord, viewer: Viewer, wallet: PublicKey, plan: ChildPlan, pass: PassInput, recipient: GithubAccount): NewDrop {
  const mint = new PublicKey(drop.asset.mint);
  return {
    parentDropId: drop.id,
    depth: drop.depth + 1,
    publicId: randomBytes(16).toString("base64url"),
    dropIdHex: Buffer.from(plan.dropId).toString("hex"),
    programId: deps.programId.toBase58(),
    dropAddress: plan.address.toBase58(),
    vaultAddress: associatedTokenAddress(mint, plan.address).toBase58(),
    assetId: drop.asset.id,
    senderIdentityId: viewer.identityId,
    // The program records the person passing it on as the new gift's funder, so an expiry refunds them.
    funderWallet: wallet.toBase58(),
    approver: deps.approver.publicKey.toBase58(),
    shareUnits: pass.split.passUnits,
    slotCount: 1,
    rosterCommitmentHex: Buffer.from(plan.rosterCommitment).toString("hex"),
    expiresAt: plan.expiresAt,
    caption: pass.caption,
    templateId: drop.templateId,
    altText: childAltText(drop, pass.caption),
    slot: { provider: "github", providerUserId: recipient.id, recipientLogin: recipient.login, saltHex: Buffer.from(plan.salt).toString("hex") },
  };
}

/** Builds the `claim_and_pass` transaction and saves the new gift as "funding" until the chain confirms it. */
export async function preparePass(deps: DropDeps, viewer: Viewer, publicId: string, input: unknown): Promise<PreparedPass> {
  if (!isPublicId(publicId)) throw new DropError("not_found", "There is no gift at this link.");
  const fields = asRecord(input);
  const key = scopedIdempotencyKey(viewer.identityId, fields.idempotencyKey);
  const wallet = parseWallet(fields.wallet);
  if (wallet.equals(deps.approver.publicKey)) throw new DropError("invalid_input", "Use your own wallet.", { wallet: "Use your own wallet." });

  const drop = await findDropByPublicId(deps.db, publicId);
  if (!drop) throw new DropError("not_found", "There is no gift at this link.");
  const pass = checkPassInput(drop, fields);
  const slot = viewerSlotIndex(drop, viewer);
  const digest = requestDigest({
    kind: "pass",
    drop: drop.id,
    // A viewer with no slot here is refused below; their request never gets that far.
    slot: slot ?? "none",
    wallet: wallet.toBase58(),
    keep: pass.split.keepUnits.toString(),
    caption: pass.caption,
    recipient: pass.recipientLogin.toLowerCase(),
  });

  const existing = await findOperationByKey(deps.db, key);
  if (existing) return replay(deps, existing, digest, drop);

  const refusal = passRefusal(drop, viewer, deps.now()) ?? (await inFlightRefusal(deps, drop, viewer)) ?? (await claimBudgetRefusal(deps, viewer));
  if (refusal) throw refusal;
  if (slot === null) throw wrongAccount(drop);
  const recipient = await resolveRecipient(deps, viewer, pass.recipientLogin);
  await checkPassableOnChain(deps, drop, slot);

  const now = deps.now();
  const plan = planChild(deps, recipient, pass.split.passUnits, now);
  const { blockhash, lastValidBlockHeight } = await deps.chain.latestBlockhash();
  const instruction = claimAndPassInstruction({
    programId: deps.programId,
    payer: deps.approver.publicKey,
    recipient: wallet,
    approver: deps.approver.publicKey,
    mint: new PublicKey(drop.asset.mint),
    parentDropId: Buffer.from(drop.dropIdHex, "hex"),
    slot,
    keepUnits: pass.split.keepUnits,
    childDropId: plan.dropId,
    childExpiresAt: BigInt(plan.expiresAt.getTime() / 1000),
    childRosterCommitment: plan.rosterCommitment,
  });
  const built = buildUnsignedTransaction([instruction], deps.approver.publicKey, blockhash);
  const operationId = randomBytes(16).toString("base64url");

  try {
    await deps.db.transaction(async (tx) => {
      const childId = await insertDrop(tx, childRecord(deps, drop, viewer, wallet, plan, pass, recipient), now);
      await insertOperation(
        tx,
        {
          id: operationId,
          idempotencyKey: key,
          kind: "pass",
          identityId: viewer.identityId,
          dropId: drop.id,
          childDropId: childId,
          slotIndex: slot,
          wallet: wallet.toBase58(),
          requestDigest: digest,
          messageBase64: built.message,
          blockhash,
          lastValidBlockHeight,
        },
        now,
      );
    });
  } catch (error) {
    // Two copies of the same request raced; the first one won.
    const raced = isUniqueViolation(error) ? await findOperationByKey(deps.db, key) : null;
    if (raced) return replay(deps, raced, digest, drop);
    throw error;
  }

  return { operationId, transaction: built.transaction, keepUnits: pass.split.keepUnits.toString(), passUnits: pass.split.passUnits.toString() };
}

/** A repeated request returns the transaction it prepared the first time; a different one is refused. */
async function replay(deps: DropDeps, op: OperationRecord, digest: string, drop: DropRecord): Promise<PreparedPass> {
  if (op.kind !== "pass" || op.requestDigest !== digest) {
    throw new DropError("conflict", "This request was already used for something else. Reload and try again.");
  }
  if (op.state !== "prepared") throw new DropError("conflict", "That pass request already finished. Start a new one.");
  const child = op.childDropId ? await findDropById(deps.db, op.childDropId) : null;
  if (!child) throw new DropError("not_found", "That request was not found.");
  return {
    operationId: op.id,
    transaction: unsignedTransactionFromMessage(op.messageBase64),
    keepUnits: (drop.shareUnits - child.shareUnits).toString(),
    passUnits: child.shareUnits.toString(),
  };
}
