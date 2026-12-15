import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { GithubError, lookupGithubUser, type GithubAccount } from "../auth/github";
import type { Viewer } from "../auth/session";
import { findDropById, findOperationByKey, insertDrop, insertOperation, upsertAsset, type OperationRecord } from "../db/drop-store";
import { isUniqueViolation } from "../db/types";
import { createDropInstruction, associatedTokenAddress, dropAddress } from "../solana/instructions";
import { buildUnsignedTransaction, unsignedTransactionFromMessage } from "../solana/transactions";
import { formatTokenAmount } from "./amount";
import { singleGuestCommitment } from "./commitment";
import { validateDraft, type ValidDraft } from "./compose";
import { GIFT_LIFETIME_MS, type DropDeps, type DropToken } from "./deps";
import { DropError } from "./errors";
import { parseWallet, requestDigest, scopedIdempotencyKey } from "./inputs";

/** Previewing and creating a gift. Nothing is shown as funded here: that waits for confirmation. */

export interface DropPreview {
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  readonly recipient: { readonly login: string; readonly avatarUrl: string | null };
  readonly token: { readonly symbol: string; readonly name: string; readonly mint: string; readonly decimals: number; readonly isTestToken: boolean };
  /** Exact base units, as a decimal string. */
  readonly units: string;
  readonly amountDisplay: string;
  readonly expiresAt: string;
}

export interface CreatedDrop {
  readonly operationId: string;
  readonly publicId: string;
  /** The unsigned funding transaction for the wallet, base64. */
  readonly transaction: string;
  readonly units: string;
  readonly expiresAt: string;
}

interface ResolvedDraft {
  readonly draft: ValidDraft;
  readonly token: DropToken;
  readonly recipient: GithubAccount;
}

const asRecord = (input: unknown): Record<string, unknown> =>
  input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

function checkDraft(deps: DropDeps, input: unknown): { draft: ValidDraft; token: DropToken } {
  const result = validateDraft(input, deps.tokens);
  if (!result.ok) throw new DropError("invalid_input", "Check the highlighted fields.", result.errors);
  const token = deps.tokens.find((candidate) => candidate.mint === result.draft.token.mint);
  if (!token) throw new DropError("invalid_input", "Pick a token.", { token: "That token cannot be sent." });
  return { draft: result.draft, token };
}

/**
 * Resolves the recipient's login to their numeric account, which is what the gift is bound to. Refuses
 * an account that does not exist, an organization and the viewer's own account. Passing a gift on uses it too.
 */
export async function resolveRecipient(deps: DropDeps, viewer: Viewer, login: string): Promise<GithubAccount> {
  let account: GithubAccount | null;
  try {
    account = await lookupGithubUser(deps.github.fetch, login, deps.github.token);
  } catch (error) {
    if (error instanceof GithubError) throw new DropError("github_unavailable", "GitHub could not be reached. Try again in a moment.");
    throw error;
  }
  if (!account) throw new DropError("recipient_not_found", "No GitHub account has that username.", { recipient: "No GitHub account has that username." });
  if (account.type !== "User") throw new DropError("recipient_not_user", "Gifts go to a person's account, not an organization.", { recipient: "That is an organization." });
  if (account.id === viewer.providerUserId) throw new DropError("self_send", "You cannot send a gift to yourself.", { recipient: "That is your own account." });
  return account;
}

async function resolveDraft(deps: DropDeps, viewer: Viewer, input: unknown): Promise<ResolvedDraft> {
  const { draft, token } = checkDraft(deps, input);
  const recipient = await resolveRecipient(deps, viewer, draft.recipientLogin);
  return { draft, token, recipient };
}

/** A new gift's deadline: seven days from now, in whole seconds as the program stores it. Each child starts its own. */
export const lifetimeEnd = (now: Date): Date => new Date(Math.floor((now.getTime() + GIFT_LIFETIME_MS) / 1000) * 1000);

export async function previewDrop(deps: DropDeps, viewer: Viewer, input: unknown): Promise<DropPreview> {
  const { draft, token, recipient } = await resolveDraft(deps, viewer, input);
  return {
    caption: draft.caption,
    templateId: draft.templateId,
    altText: draft.altText,
    recipient: { login: recipient.login, avatarUrl: recipient.avatarUrl },
    token: { symbol: token.symbol, name: token.name, mint: token.mint, decimals: token.decimals, isTestToken: token.isTestToken },
    units: draft.units.toString(),
    amountDisplay: formatTokenAmount(draft.units, token.decimals),
    expiresAt: lifetimeEnd(deps.now()).toISOString(),
  };
}

/** Builds the funding transaction for a reviewed draft and saves the gift as "funding". */
export async function createDrop(deps: DropDeps, viewer: Viewer, input: unknown): Promise<CreatedDrop> {
  const fields = asRecord(input);
  const key = scopedIdempotencyKey(viewer.identityId, fields.idempotencyKey);
  const wallet = parseWallet(fields.wallet);
  const { draft, token } = checkDraft(deps, fields);
  const digest = requestDigest({
    kind: "fund",
    caption: draft.caption,
    templateId: draft.templateId,
    altText: draft.altText,
    recipient: draft.recipientLogin.toLowerCase(),
    mint: token.mint,
    units: draft.units.toString(),
    wallet: wallet.toBase58(),
  });

  const existing = await findOperationByKey(deps.db, key);
  if (existing) return replay(deps, existing, digest);

  const recipient = await resolveRecipient(deps, viewer, draft.recipientLogin);
  if (wallet.equals(deps.approver.publicKey)) throw new DropError("invalid_input", "Use your own wallet.", { wallet: "Use your own wallet." });
  await checkBalance(deps, wallet, token, draft.units);

  const now = deps.now();
  const assetId = await upsertAsset(
    deps.db,
    {
      network: "devnet",
      mint: token.mint,
      tokenProgram: token.tokenProgram,
      decimals: token.decimals,
      symbol: token.symbol,
      name: token.name,
      isTestToken: token.isTestToken,
      marketId: token.marketId,
      referenceMint: token.referenceMint,
    },
    now,
  );

  const mint = new PublicKey(token.mint);
  const dropId = new Uint8Array(randomBytes(16));
  const salt = new Uint8Array(randomBytes(32));
  const expiresAt = lifetimeEnd(now);
  const rosterCommitment = singleGuestCommitment({ dropId, slot: 0, shareUnits: draft.units, salt, provider: "github", providerUserId: recipient.id });
  const drop = dropAddress(deps.programId, dropId);

  const { blockhash, lastValidBlockHeight } = await deps.chain.latestBlockhash();
  const instruction = createDropInstruction({
    programId: deps.programId,
    funder: wallet,
    approver: deps.approver.publicKey,
    mint,
    dropId,
    shareUnits: draft.units,
    slotCount: 1,
    expiresAt: BigInt(expiresAt.getTime() / 1000),
    rosterCommitment,
  });
  const built = buildUnsignedTransaction([instruction], wallet, blockhash);

  const publicId = randomBytes(16).toString("base64url");
  const operationId = randomBytes(16).toString("base64url");
  try {
    await deps.db.transaction(async (tx) => {
      const id = await insertDrop(
        tx,
        {
          parentDropId: null,
          depth: 0,
          publicId,
          dropIdHex: Buffer.from(dropId).toString("hex"),
          programId: deps.programId.toBase58(),
          dropAddress: drop.toBase58(),
          vaultAddress: associatedTokenAddress(mint, drop).toBase58(),
          assetId,
          senderIdentityId: viewer.identityId,
          funderWallet: wallet.toBase58(),
          approver: deps.approver.publicKey.toBase58(),
          shareUnits: draft.units,
          slotCount: 1,
          rosterCommitmentHex: Buffer.from(rosterCommitment).toString("hex"),
          expiresAt,
          caption: draft.caption,
          templateId: draft.templateId,
          altText: draft.altText,
          slot: { provider: "github", providerUserId: recipient.id, recipientLogin: recipient.login, saltHex: Buffer.from(salt).toString("hex") },
        },
        now,
      );
      await insertOperation(
        tx,
        {
          id: operationId,
          idempotencyKey: key,
          kind: "fund",
          identityId: viewer.identityId,
          dropId: id,
          childDropId: null,
          slotIndex: null,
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
    if (raced) return replay(deps, raced, digest);
    throw error;
  }

  return { operationId, publicId, transaction: built.transaction, units: draft.units.toString(), expiresAt: expiresAt.toISOString() };
}

async function checkBalance(deps: DropDeps, wallet: PublicKey, token: DropToken, units: bigint): Promise<void> {
  const balance = (await deps.chain.tokenBalance(wallet, new PublicKey(token.mint))) ?? 0n;
  if (balance < units) {
    const held = formatTokenAmount(balance, token.decimals);
    const needed = formatTokenAmount(units, token.decimals);
    throw new DropError("insufficient_balance", `This wallet holds ${held} ${token.symbol}. The gift needs ${needed}.`, {
      amount: `This wallet holds ${held} ${token.symbol}.`,
    });
  }
}

/** A repeated request returns the operation it created the first time; a different one is refused. */
async function replay(deps: DropDeps, op: OperationRecord, digest: string): Promise<CreatedDrop> {
  if (op.kind !== "fund" || op.requestDigest !== digest) {
    throw new DropError("conflict", "This request was already used for a different gift. Reload and try again.");
  }
  // Only a request still waiting for its signature is handed out again; a finished one needs a new request.
  if (op.state !== "prepared") throw new DropError("conflict", "That funding request already finished. Start a new one.");
  const drop = await findDropById(deps.db, op.dropId);
  if (!drop) throw new DropError("not_found", "That gift no longer exists.");
  return {
    operationId: op.id,
    publicId: drop.publicId,
    transaction: unsignedTransactionFromMessage(op.messageBase64),
    units: drop.shareUnits.toString(),
    expiresAt: drop.expiresAt.toISOString(),
  };
}
