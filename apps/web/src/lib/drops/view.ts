import type { Viewer } from "../auth/session";
import { findDropByPublicId } from "../db/drop-store";
import type { Queryable } from "../db/types";
import { formatTokenAmount } from "./amount";
import { CLAIM_CUTOFF_MS } from "./deps";
import { isPublicId } from "./inputs";
import { claimedCount, selectSlot } from "./slots";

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
  };
}
