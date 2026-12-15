import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { GithubError, lookupGithubUser, type GithubAccount } from "../auth/github";
import type { Viewer } from "../auth/session";
import { findLoginHolderVerifiedSince } from "../db/auth-store";
import { findDropById, findOperationByKey, insertDrop, insertOperation, upsertAsset, type OperationRecord } from "../db/drop-store";
import { isUniqueViolation } from "../db/types";
import { createDropInstruction, associatedTokenAddress, dropAddress } from "../solana/instructions";
import { buildUnsignedTransaction, unsignedTransactionFromMessage } from "../solana/transactions";
import { toPlainString } from "../market/decimal";
import type { PriceView } from "../market/handlers";
import type { SizingPreview } from "../market/sizing";
import { formatTokenAmount } from "./amount";
import { checkReviewedUnits, quoteBudget, sizingForQuote, type BudgetQuote, type SplitUsd } from "./budget";
import { rosterCommitment } from "./commitment";
import { validateDraft, type AmountMode, type ValidDraft } from "./compose";
import { giftLifetimeOf, type DropDeps, type DropToken } from "./deps";
import { DropError } from "./errors";
import { parseWallet, requestDigest, scopedIdempotencyKey } from "./inputs";

/**
 * Previewing and creating a gift for one person or a Token Rain guest list. Nothing is shown as funded here:
 * that waits for confirmation. The funding transaction moves exactly the units the review showed.
 */

export interface GuestPreview {
  readonly login: string;
  readonly avatarUrl: string | null;
}

export interface DropPreview {
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  /** The first guest, or the only one. */
  readonly recipient: GuestPreview;
  /** Every guest, in slot order. */
  readonly guests: readonly GuestPreview[];
  readonly token: { readonly symbol: string; readonly name: string; readonly mint: string; readonly decimals: number; readonly isTestToken: boolean };
  readonly amountMode: AmountMode;
  /** The USD budget as asked, for a USD budget. */
  readonly requestedUsd: string | null;
  /** The whole budget in exact base units, as a decimal string. Send `amountDisplay` back as `amount` to fund it. */
  readonly units: string;
  readonly amountDisplay: string;
  /** Each guest's share: floor(budget / guests). */
  readonly shareUnits: string;
  readonly shareDisplay: string;
  /** share × guests: what the wallet moves into the gift. */
  readonly fundedUnits: string;
  readonly fundedDisplay: string;
  /** What stays with the sender because it does not divide evenly. */
  readonly remainderUnits: string;
  readonly remainderDisplay: string;
  /** USD values at the price below, only while it is fresh. */
  readonly usd: SplitUsd | null;
  /** The CoinGecko price behind the figures, fresh or not, or null when none could be read. */
  readonly price: PriceView | null;
  /** The same figures, shaped for "Why this amount?". */
  readonly sizing: SizingPreview;
  readonly expiresAt: string;
}

export interface CreatedDrop {
  readonly operationId: string;
  readonly publicId: string;
  /** The unsigned funding transaction for the wallet, base64. */
  readonly transaction: string;
  /** The units the transaction moves: share × guests. */
  readonly units: string;
  readonly expiresAt: string;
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

/** The demo's simulated stale price, asked for with the exact text "stale". The live price reader decides whether to honour it. */
const wantsSimulatedStale = (fields: Record<string, unknown>): boolean => fields.simulate === "stale";

/**
 * Resolves the recipient's login to their numeric account, which is what the gift is bound to. Refuses
 * an account that does not exist, an organization and the viewer's own account. Passing a gift on uses it too.
 */
export async function resolveRecipient(deps: DropDeps, viewer: Viewer, login: string): Promise<GithubAccount> {
  let account: GithubAccount | null;
  try {
    account = await lookupRecipientAccount(deps, login);
  } catch (error) {
    if (error instanceof GithubError) throw new DropError("github_unavailable", "GitHub could not be reached. Try again in a moment.");
    throw error;
  }
  if (!account) throw new DropError("recipient_not_found", "No GitHub account has that username.", { recipient: "No GitHub account has that username." });
  if (account.type !== "User") throw new DropError("recipient_not_user", "Gifts go to a person's account, not an organization.", { recipient: "That is an organization." });
  if (account.id === viewer.providerUserId) throw new DropError("self_send", "You cannot send a gift to yourself.", { recipient: "That is your own account." });
  return account;
}

/**
 * A login's account, from the short cache when it holds a fresh answer. A cached answer is dropped when a
 * sign-in since it was fetched shows the login now belongs to a different account (or, for "no such login",
 * to anyone): GitHub lets a login change hands, so the cache is never trusted over a newer proof.
 */
async function lookupRecipientAccount(deps: DropDeps, login: string): Promise<GithubAccount | null> {
  const { cache } = deps.github;
  if (!cache) return lookupGithubUser(deps.github.fetch, login, deps.github.token);
  const hit = cache.get(login);
  if (hit) {
    const holder = await findLoginHolderVerifiedSince(deps.db, "github", login, hit.fetchedAt);
    if (holder === null || holder === hit.account?.id) return hit.account;
    cache.forget(login);
  }
  const account = await lookupGithubUser(deps.github.fetch, login, deps.github.token);
  cache.set(login, account);
  return account;
}

/**
 * Resolves every guest to their numeric account, in order. The same account twice is refused even when it
 * arrives under two logins (an old name GitHub still redirects), since each account holds one slot.
 */
async function resolveGuests(deps: DropDeps, viewer: Viewer, logins: readonly string[]): Promise<GithubAccount[]> {
  if (logins.length === 1) return [await resolveRecipient(deps, viewer, logins[0])];
  // Looked up together, then checked in list order, so the problem named is always the first on the list.
  const results = await Promise.allSettled(logins.map((login) => resolveGuest(deps, viewer, login)));
  const guests: GithubAccount[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") throw result.reason;
    if (guests.some((guest) => guest.id === result.value.id)) {
      const message = `@${logins[index]} is the same GitHub account as another guest.`;
      throw new DropError("duplicate_recipient", message, { recipients: message });
    }
    guests.push(result.value);
  }
  return guests;
}

/** One guest of several: a refusal names the guest and lands on the guest list field. */
async function resolveGuest(deps: DropDeps, viewer: Viewer, login: string): Promise<GithubAccount> {
  try {
    return await resolveRecipient(deps, viewer, login);
  } catch (error) {
    const reason = error instanceof DropError ? error.fields?.recipient : undefined;
    if (!(error instanceof DropError) || reason === undefined) throw error;
    const message = `@${login}: ${reason}`;
    throw new DropError(error.code, message, { recipients: message });
  }
}

/** A new gift's deadline: seven days from now, in whole seconds as the program stores it. Each child starts its own. */
/** The deadline of a gift made now: the lifetime ahead, in whole seconds as the program stores it. */
export const lifetimeEnd = (now: Date, lifetimeMs: number): Date => new Date(Math.floor((now.getTime() + lifetimeMs) / 1000) * 1000);

/** Checks a draft, prices its budget and resolves its guests, for the review screen. */
export async function previewDrop(deps: DropDeps, viewer: Viewer, input: unknown): Promise<DropPreview> {
  const { draft, token } = checkDraft(deps, input);
  const quote = await quoteBudget(deps.market, token, draft, draft.recipientLogins.length, wantsSimulatedStale(asRecord(input)));
  const guests = (await resolveGuests(deps, viewer, draft.recipientLogins)).map(({ login, avatarUrl }) => ({ login, avatarUrl }));
  const display = (units: bigint) => formatTokenAmount(units, token.decimals);
  const { split } = quote;
  return {
    caption: draft.caption,
    templateId: draft.templateId,
    altText: draft.altText,
    recipient: guests[0],
    guests,
    token: { symbol: token.symbol, name: token.name, mint: token.mint, decimals: token.decimals, isTestToken: token.isTestToken },
    amountMode: draft.amountMode,
    requestedUsd: requestedUsdText(draft),
    units: split.totalUnits.toString(),
    amountDisplay: display(split.totalUnits),
    shareUnits: split.shareUnits.toString(),
    shareDisplay: display(split.shareUnits),
    fundedUnits: split.fundedUnits.toString(),
    fundedDisplay: display(split.fundedUnits),
    remainderUnits: split.remainderUnits.toString(),
    remainderDisplay: display(split.remainderUnits),
    usd: quote.usd,
    price: quote.price,
    sizing: sizingForQuote(quote, draft, token.decimals),
    expiresAt: lifetimeEnd(deps.now(), giftLifetimeOf(deps)).toISOString(),
  };
}

const requestedUsdText = (draft: ValidDraft): string | null => (draft.amountUsd === null ? null : toPlainString(draft.amountUsd));

/**
 * The exact split to fund. A token budget is the amount sent. A USD budget is turned into units again from a
 * fresh price, and must give exactly the amount the sender reviewed; if the price moved, the sender reviews
 * the new amount first, so the wallet never signs units that were not on screen.
 */
async function fundingQuote(deps: DropDeps, draft: ValidDraft, token: DropToken, simulate: boolean): Promise<BudgetQuote> {
  const guests = draft.recipientLogins.length;
  if (draft.amountMode === "tokens") return quoteBudget(undefined, token, draft, guests, false);
  const quote = await quoteBudget(deps.market, token, draft, guests, simulate);
  checkReviewedUnits(quote, draft.units, token);
  return quote;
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
    recipients: draft.recipientLogins.map((login) => login.toLowerCase()).join(","),
    mint: token.mint,
    amountMode: draft.amountMode,
    units: draft.units?.toString() ?? "",
    amountUsd: requestedUsdText(draft) ?? "",
    wallet: wallet.toBase58(),
  });

  const existing = await findOperationByKey(deps.db, key);
  if (existing) return replay(deps, existing, digest);

  const { split } = await fundingQuote(deps, draft, token, wantsSimulatedStale(fields));
  const guests = await resolveGuests(deps, viewer, draft.recipientLogins);
  if (wallet.equals(deps.approver.publicKey)) throw new DropError("invalid_input", "Use your own wallet.", { wallet: "Use your own wallet." });
  // Only share × guests leaves the wallet; the remainder stays with the sender.
  await checkBalance(deps, wallet, token, split.fundedUnits);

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
  const expiresAt = lifetimeEnd(now, giftLifetimeOf(deps));
  // Each guest gets a slot in list order and a secret salt of their own, so the public chain reveals nobody.
  const roster = guests.map((guest, slot) => ({
    dropId,
    slot,
    shareUnits: split.shareUnits,
    salt: new Uint8Array(randomBytes(32)),
    provider: "github" as const,
    providerUserId: guest.id,
  }));
  const commitment = rosterCommitment(roster);
  const slotRow = (index: number) => ({
    provider: "github" as const,
    providerUserId: guests[index].id,
    recipientLogin: guests[index].login,
    saltHex: Buffer.from(roster[index].salt).toString("hex"),
  });
  const drop = dropAddress(deps.programId, dropId);

  const { blockhash, lastValidBlockHeight } = await deps.chain.latestBlockhash();
  const instruction = createDropInstruction({
    programId: deps.programId,
    funder: wallet,
    approver: deps.approver.publicKey,
    mint,
    dropId,
    shareUnits: split.shareUnits,
    slotCount: guests.length,
    expiresAt: BigInt(expiresAt.getTime() / 1000),
    rosterCommitment: commitment,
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
          shareUnits: split.shareUnits,
          slotCount: guests.length,
          rosterCommitmentHex: Buffer.from(commitment).toString("hex"),
          expiresAt,
          caption: draft.caption,
          templateId: draft.templateId,
          altText: draft.altText,
          mode: guests.length > 1 ? "rain" : "single",
          slot: slotRow(0),
          additionalSlots: guests.slice(1).map((_, offset) => ({ index: offset + 1, ...slotRow(offset + 1) })),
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

  return { operationId, publicId, transaction: built.transaction, units: split.fundedUnits.toString(), expiresAt: expiresAt.toISOString() };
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
    units: drop.fundedUnits.toString(),
    expiresAt: drop.expiresAt.toISOString(),
  };
}
