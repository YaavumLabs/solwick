import type { Viewer } from "../auth/session";
import { findDropById, findDropByPublicId, findHandoffForSlot, hasOpenOperationFor, type DropRecord } from "../db/drop-store";
import type { Queryable } from "../db/types";
import { canPassAtDepth } from "../solana/codec";
import { formatTokenAmount } from "./amount";
import { CLAIM_CUTOFF_MS } from "./deps";
import { isPublicId } from "./inputs";

/**
 * The gift page's data. It reads the database only: loading the page never calls the chain, never
 * prepares a claim and never uses one up. Who the gift is for is not shown, except to its sender.
 */

export type GiftStatus = "funding" | "claimable" | "claimed" | "expired";
export type GiftViewerRole = "anonymous" | "sender" | "recipient" | "other";

export interface GiftView {
  readonly publicId: string;
  readonly network: "devnet";
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  readonly senderLogin: string;
  readonly amount: {
    readonly units: string;
    readonly display: string;
    readonly symbol: string;
    readonly name: string;
    readonly decimals: number;
    readonly isTestToken: boolean;
  };
  readonly status: GiftStatus;
  readonly viewer: GiftViewerRole;
  readonly expiresAt: string;
  readonly dropAddress: string;
  readonly fundingSignature: string | null;
  readonly claimSignature: string | null;
  /** Only for the sender. */
  readonly recipientLogin?: string;
  /** How many times the tokens were passed on before reaching this gift. 0 for a gift funded from a wallet. */
  readonly depth: number;
  /** The recipient may keep some and pass the rest on: the gift is claimable and below the depth cap. */
  readonly canPass: boolean;
  /** The recipient sent a claim or pass that the network has not settled yet. */
  readonly pendingTransfer: boolean;
  /** What happened when the recipient passed part on. Only for the sender and the recipient. */
  readonly handoff?: GiftHandoff;
  /** This gift is part of a trail (it came from one, or was passed on) and the viewer took part in it. */
  readonly hasTrail: boolean;
}

export interface GiftHandoff {
  readonly keptUnits: string;
  readonly passedUnits: string;
  readonly keptDisplay: string;
  readonly passedDisplay: string;
  /** Only for the recipient, who chose them. */
  readonly nextLogin?: string;
  readonly childPublicId?: string;
}

export async function getGiftView(db: Queryable, publicId: string, viewer: Viewer | null, now: Date): Promise<GiftView | null> {
  if (!isPublicId(publicId)) return null;
  const drop = await findDropByPublicId(db, publicId);
  if (!drop) return null;

  let status: GiftStatus;
  if (drop.state !== "funded") status = "funding";
  else if (drop.slot.status === "claimed") status = "claimed";
  else if (now.getTime() >= drop.expiresAt.getTime() - CLAIM_CUTOFF_MS) status = "expired";
  else status = "claimable";

  let role: GiftViewerRole = "anonymous";
  if (viewer && viewer.identityId === drop.senderIdentityId) role = "sender";
  else if (viewer && viewer.provider === drop.slot.provider && viewer.providerUserId === drop.slot.providerUserId) role = "recipient";
  else if (viewer) role = "other";

  const participant = role === "sender" || role === "recipient";
  const handoff = participant && drop.slot.status === "claimed" ? await handoffView(db, drop, role === "recipient") : undefined;
  const pendingTransfer = viewer !== null && role === "recipient" && status === "claimable" && (await hasOpenOperationFor(db, drop.id, viewer.identityId));

  return {
    publicId: drop.publicId,
    network: "devnet",
    caption: drop.caption,
    templateId: drop.templateId,
    altText: drop.altText,
    senderLogin: drop.senderLogin,
    amount: {
      units: drop.shareUnits.toString(),
      display: formatTokenAmount(drop.shareUnits, drop.asset.decimals),
      symbol: drop.asset.symbol,
      name: drop.asset.name,
      decimals: drop.asset.decimals,
      isTestToken: drop.asset.isTestToken,
    },
    status,
    viewer: role,
    expiresAt: drop.expiresAt.toISOString(),
    dropAddress: drop.dropAddress,
    fundingSignature: drop.fundingSignature,
    claimSignature: drop.slot.claimSignature,
    ...(role === "sender" ? { recipientLogin: drop.slot.recipientLogin } : {}),
    depth: drop.depth,
    canPass: role === "recipient" && status === "claimable" && !pendingTransfer && canPassAtDepth(drop.depth),
    pendingTransfer,
    ...(handoff ? { handoff } : {}),
    hasTrail: participant && (drop.parentDropId !== null || handoff !== undefined),
  };
}

async function handoffView(db: Queryable, drop: DropRecord, forRecipient: boolean): Promise<GiftHandoff | undefined> {
  const handoff = await findHandoffForSlot(db, drop.slot.id);
  if (!handoff) return undefined;
  const child = forRecipient && handoff.childDropId ? await findDropById(db, handoff.childDropId) : null;
  return {
    keptUnits: handoff.keptUnits.toString(),
    passedUnits: handoff.passedUnits.toString(),
    keptDisplay: formatTokenAmount(handoff.keptUnits, drop.asset.decimals),
    passedDisplay: formatTokenAmount(handoff.passedUnits, drop.asset.decimals),
    ...(child ? { nextLogin: child.slot.recipientLogin, childPublicId: child.publicId } : {}),
  };
}
