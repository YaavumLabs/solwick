import type { Viewer } from "../auth/session";
import {
  findDropById,
  findDropByPublicId,
  findHandoffForSlot,
  hasOpenOperationFor,
  hasOpenRefund,
  type DropRecord,
  type GuestSlotRecord,
} from "../db/drop-store";
import type { Queryable } from "../db/types";
import { canPassAtDepth } from "../solana/codec";
import { formatTokenAmount } from "./amount";
import { CLAIM_CUTOFF_MS } from "./deps";
import { isPublicId } from "./inputs";
import { claimedCount, isPastDeadline, selectSlot, unclaimedUnits } from "./slots";

/**
 * The gift page's data. It reads the database only: loading the page never calls the chain, never
 * prepares a claim and never uses one up. Who the gift is for is not shown, except to its sender: a Token
 * Rain guest learns only whether they are on the list and whether they claimed, and everyone sees how many
 * of the shares have been claimed.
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
  /** "claimed" once every slot is claimed. */
  readonly status: GiftStatus;
  readonly viewer: GiftViewerRole;
  /** Slots on the gift: 1 for a one-person gift, up to 4 for Token Rain. */
  readonly guestCount: number;
  readonly claimedCount: number;
  /** True when the viewer is a guest who already claimed their own share. */
  readonly viewerClaimed: boolean;
  readonly expiresAt: string;
  readonly dropAddress: string;
  readonly fundingSignature: string | null;
  /**
   * The claim to link to. A one-person gift's claim is shown to everyone, as in M2. A Token Rain claim is shown
   * only to the guest who made it, so outsiders cannot follow the guests' wallets from the page.
   */
  readonly claimSignature: string | null;
  /** Only for the sender: the first guest, or the only one. */
  readonly recipientLogin?: string;
  /** Only for the sender: every guest in roster order and whether they claimed. */
  readonly guests?: readonly { readonly login: string; readonly claimed: boolean }[];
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
  /**
   * Only for the account that funded the gift (its sender, or the passer of a child gift), while shares are
   * still unclaimed and nothing was refunded: what a refund would return once the gift expires.
   */
  readonly refundable?: GiftAmount;
  /** The funder may press "Refund unclaimed" now: the gift has expired and no refund is on its way. */
  readonly canRefund: boolean;
  /** The funder asked for a refund that the network has not settled yet. */
  readonly refundPending: boolean;
  /** The unclaimed shares went back to the funder. Shown to everyone, like the funding transaction. */
  readonly refund?: GiftRefund;
}

export interface GiftAmount {
  readonly units: string;
  readonly display: string;
}

export interface GiftRefund extends GiftAmount {
  readonly signature: string;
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

  const claimed = claimedCount(drop);
  let status: GiftStatus;
  if (drop.state !== "funded") status = "funding";
  else if (claimed === drop.slots.length) status = "claimed";
  else if (now.getTime() >= drop.expiresAt.getTime() - CLAIM_CUTOFF_MS) status = "expired";
  else status = "claimable";

  const ownSlot = viewer ? selectSlot(drop, viewer) : null;
  let role: GiftViewerRole = "anonymous";
  if (viewer && viewer.identityId === drop.senderIdentityId) role = "sender";
  else if (ownSlot) role = "recipient";
  else if (viewer) role = "other";
  const isRain = drop.slots.length > 1;
  const claimSignature = isRain ? (role === "recipient" ? (ownSlot?.claimSignature ?? null) : null) : drop.slot.claimSignature;

  const participant = role === "sender" || role === "recipient";
  // A guest sees what happened to their own share. The sender of a one-person gift sees its only slot; the
  // sender of a Token Rain follows each guest's share on the trail page instead.
  const handoffSlot = role === "recipient" ? ownSlot : role === "sender" && !isRain ? drop.slot : null;
  const handoff = handoffSlot?.status === "claimed" ? await handoffView(db, drop, handoffSlot, role === "recipient") : undefined;
  const ownSlotOpen = ownSlot?.status === "reserved";
  const pendingTransfer =
    viewer !== null && role === "recipient" && ownSlotOpen && status === "claimable" && (await hasOpenOperationFor(db, drop.id, viewer.identityId));
  const passedOn = handoff !== undefined || (role === "sender" && isRain && (await anySlotPassedOn(db, drop)));
  const refunds = await refundView(db, drop, role, now);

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
    guestCount: drop.slots.length,
    claimedCount: claimed,
    viewerClaimed: role === "recipient" && ownSlot?.status === "claimed",
    expiresAt: drop.expiresAt.toISOString(),
    dropAddress: drop.dropAddress,
    fundingSignature: drop.fundingSignature,
    claimSignature,
    ...(role === "sender"
      ? {
          recipientLogin: drop.slot.recipientLogin,
          guests: drop.slots.map((slot) => ({ login: slot.recipientLogin, claimed: slot.status === "claimed" })),
        }
      : {}),
    depth: drop.depth,
    // A Token Rain guest passes on only their own share, so this looks at their slot, not the whole gift.
    canPass: role === "recipient" && ownSlotOpen && status === "claimable" && !pendingTransfer && canPassAtDepth(drop.depth),
    pendingTransfer,
    ...(handoff ? { handoff } : {}),
    hasTrail: participant && (drop.parentDropId !== null || passedOn),
    ...refunds,
  };
}

type RefundFields = Pick<GiftView, "refundable" | "canRefund" | "refundPending" | "refund">;

/** The refund part of the page. Only the funder may refund; a finished refund is public, like the funding. */
async function refundView(db: Queryable, drop: DropRecord, role: GiftViewerRole, now: Date): Promise<RefundFields> {
  const amount = (units: bigint): GiftAmount => ({ units: units.toString(), display: formatTokenAmount(units, drop.asset.decimals) });
  if (drop.refundSignature && drop.refundedUnits !== null) {
    return { canRefund: false, refundPending: false, refund: { ...amount(drop.refundedUnits), signature: drop.refundSignature } };
  }
  const owed = drop.state === "funded" ? unclaimedUnits(drop) : 0n;
  if (role !== "sender" || owed === 0n) return { canRefund: false, refundPending: false };
  const refundPending = await hasOpenRefund(db, drop.id);
  return { refundable: amount(owed), canRefund: !refundPending && isPastDeadline(drop, now), refundPending };
}

/** Whether any guest of this gift passed part of their share on. */
async function anySlotPassedOn(db: Queryable, drop: DropRecord): Promise<boolean> {
  for (const slot of drop.slots) {
    if (slot.status === "claimed" && (await findHandoffForSlot(db, slot.id))) return true;
  }
  return false;
}

async function handoffView(db: Queryable, drop: DropRecord, slot: GuestSlotRecord, forRecipient: boolean): Promise<GiftHandoff | undefined> {
  const handoff = await findHandoffForSlot(db, slot.id);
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
