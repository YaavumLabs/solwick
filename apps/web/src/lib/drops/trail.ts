import type { Viewer } from "../auth/session";
import {
  findDropById,
  findDropByPublicId,
  findHandoffForSlot,
  findParentSlotIdOfChild,
  type DropRecord,
  type GuestSlotRecord,
  type HandoffRecord,
} from "../db/drop-store";
import type { Queryable } from "../db/types";
import { MAX_DEPTH } from "../solana/codec";
import { formatTokenAmount } from "./amount";
import { CLAIM_CUTOFF_MS } from "./deps";
import { isPublicId } from "./inputs";
import { selectSlot } from "./slots";

/**
 * Follow the meme: the gift a trail started from and every pass after it, with the captions in order
 * and amounts that reconcile against the original deposit. It reads the database only, which records
 * a pass only once the chain has confirmed it.
 *
 * Private by default (the spec's public opt-in is not built yet): only the people in the trail can see
 * it. Each of them sees every caption and amount, their own name as "You", the names of the people
 * directly before and after them, and nobody else's. Links are given only for the viewer's own steps.
 */

export type TrailStepStatus = "kept" | "passed" | "waiting" | "expired" | "refunded";

export interface TrailAmount {
  /** Exact base units, as a decimal string. */
  readonly units: string;
  readonly display: string;
}

export interface TrailPerson {
  readonly kind: "you" | "person" | "hidden";
  /** Only for "person". */
  readonly login?: string;
}

export interface TrailStep {
  readonly position: number;
  readonly caption: string;
  readonly templateId: string;
  readonly altText: string;
  readonly from: TrailPerson;
  readonly to: TrailPerson;
  readonly status: TrailStepStatus;
  readonly share: TrailAmount;
  readonly kept: TrailAmount;
  readonly passed: TrailAmount;
  /** Returned to whoever funded this gift after it expired unclaimed. Zero unless the status is "refunded". */
  readonly refunded: TrailAmount;
  readonly expiresAt: string;
  /** Only for a step the viewer sent or received. */
  readonly publicId?: string;
}

export interface TrailTotals {
  /** What the first sender deposited. Passing on adds nothing to it. */
  readonly funded: TrailAmount;
  /** Paid out to the people who kept a part. */
  readonly kept: TrailAmount;
  /** Moved from one gift into the next. Counted once per pass, so it is not money on top of the deposit. */
  readonly passed: TrailAmount;
  /** In the last gift, not claimed yet. */
  readonly waiting: TrailAmount;
  /** In the last gift, past its deadline: refundable to the person who funded or passed it on. */
  readonly expired: TrailAmount;
  /** In the last gift, refunded to the person who funded or passed it on after it expired unclaimed. */
  readonly refunded: TrailAmount;
  /** funded = kept + waiting + expired + refunded, and every pass moved exactly what the next gift holds. */
  readonly balanced: boolean;
}

export interface TrailView {
  readonly symbol: string;
  readonly decimals: number;
  readonly isTestToken: boolean;
  readonly steps: readonly TrailStep[];
  readonly totals: TrailTotals;
  /** For a trail that starts at a Token Rain: whose share it follows. Absent for a one-person gift. */
  readonly share?: TrailShare;
}

/** A Token Rain splits into one trail per guest. Each trail follows one share and balances on its own. */
export interface TrailShare {
  /** The guest's place on the guest list, from 1. */
  readonly position: number;
  readonly guestCount: number;
  /** The other shares this viewer may follow: every one for the sender, none for a guest. */
  readonly others: readonly number[];
}

export interface TrailOptions {
  /** For the sender of a Token Rain: which guest's share to follow, from 1. Ignored for anyone else. */
  readonly share?: number;
}

/** The `share` query parameter: a guest's place from 1 to 99, or undefined for anything else. */
export function parseShareParam(value: unknown): number | undefined {
  return typeof value === "string" && /^[1-9][0-9]?$/.test(value) ? Number(value) : undefined;
}

interface Hop {
  readonly drop: DropRecord;
  /** The slot this trail goes through: a one-person gift's only slot, or one Token Rain guest's. */
  readonly slot: GuestSlotRecord;
  readonly handoff: HandoffRecord | null;
}

/** The trail through this gift, "private" when the viewer is not in it, or null when there is no such funded gift. */
export async function getTrailView(
  db: Queryable,
  publicId: string,
  viewer: Viewer | null,
  now: Date,
  options: TrailOptions = {},
): Promise<TrailView | "private" | null> {
  if (!isPublicId(publicId)) return null;
  const start = await findDropByPublicId(db, publicId);
  if (!start || start.state !== "funded") return null;

  const { root, slot: rootSlot } = await rootOf(db, start, viewer, options);
  const hops = await walk(db, root, rootSlot);
  const first = hops[0].drop;
  // People in order: the first sender, then each gift's recipient. Each recipient is the next gift's sender.
  const people = [first.senderProviderUserId, ...hops.map((hop) => hop.slot.providerUserId)];
  const logins = [first.senderLogin, ...hops.map((hop) => hop.slot.recipientLogin)];
  const mine = viewer && viewer.provider === "github" ? people.flatMap((id, index) => (id === viewer.providerUserId ? [index] : [])) : [];
  if (mine.length === 0) return "private";

  const person = (index: number): TrailPerson => {
    if (mine.includes(index)) return { kind: "you" };
    if (mine.some((own) => Math.abs(own - index) === 1)) return { kind: "person", login: logins[index] };
    return { kind: "hidden" };
  };
  const decimals = first.asset.decimals;
  const amount = (units: bigint): TrailAmount => ({ units: units.toString(), display: formatTokenAmount(units, decimals) });

  const steps = hops.map((hop, index): TrailStep => {
    const { drop, handoff } = hop;
    const status = stepStatus(hop, now);
    const kept = status === "passed" && handoff ? handoff.keptUnits : status === "kept" ? drop.shareUnits : 0n;
    const passed = status === "passed" && handoff ? handoff.passedUnits : 0n;
    const refunded = status === "refunded" ? drop.shareUnits : 0n;
    const ownStep = mine.includes(index) || mine.includes(index + 1);
    return {
      position: index + 1,
      caption: drop.caption,
      templateId: drop.templateId,
      altText: drop.altText,
      from: person(index),
      to: person(index + 1),
      status,
      share: amount(drop.shareUnits),
      kept: amount(kept),
      passed: amount(passed),
      refunded: amount(refunded),
      expiresAt: drop.expiresAt.toISOString(),
      ...(ownStep ? { publicId: drop.publicId } : {}),
    };
  });

  const isRain = first.slots.length > 1;
  const share: TrailShare | undefined = isRain
    ? {
        position: hops[0].slot.index + 1,
        guestCount: first.slots.length,
        others: mine.includes(0) ? first.slots.filter((slot) => slot.index !== hops[0].slot.index).map((slot) => slot.index + 1) : [],
      }
    : undefined;

  return {
    symbol: first.asset.symbol,
    decimals,
    isTestToken: first.asset.isTestToken,
    steps,
    totals: totalsOf(first.shareUnits, steps, amount),
    ...(share ? { share } : {}),
  };
}

/**
 * Up through the parents to the gift funded from a wallet, bounded by the depth cap, and the root slot
 * the trail goes through. Every child gift has one slot. Below a Token Rain the root slot is the one whose
 * handoff funded the trail; at a Token Rain itself it is the viewer's own share, or for the sender the
 * share they asked for (the first by default).
 */
async function rootOf(db: Queryable, start: DropRecord, viewer: Viewer | null, options: TrailOptions): Promise<{ root: DropRecord; slot: GuestSlotRecord }> {
  let drop = start;
  let below: DropRecord | null = null;
  for (let hop = 0; hop < MAX_DEPTH && drop.parentDropId; hop += 1) {
    const parent = await findDropById(db, drop.parentDropId);
    if (!parent) break;
    below = drop;
    drop = parent;
  }
  if (drop.slots.length === 1) return { root: drop, slot: drop.slot };

  if (below) {
    const parentSlotId = await findParentSlotIdOfChild(db, below.id);
    const slot = drop.slots.find((candidate) => candidate.id === parentSlotId);
    if (slot) return { root: drop, slot };
  }
  const own = viewer ? selectSlot(drop, viewer) : null;
  if (own) return { root: drop, slot: own };
  const askedIndex = typeof options.share === "number" && Number.isInteger(options.share) ? options.share - 1 : -1;
  const asked = drop.slots.find((slot) => slot.index === askedIndex);
  return { root: drop, slot: asked ?? drop.slot };
}

/** Down from the root through each confirmed pass. A handoff is recorded only once its new gift is confirmed. */
async function walk(db: Queryable, root: DropRecord, rootSlot: GuestSlotRecord): Promise<Hop[]> {
  const hops: Hop[] = [];
  let drop: DropRecord | null = root;
  let slot = rootSlot;
  while (drop && hops.length <= MAX_DEPTH) {
    const handoff: HandoffRecord | null = slot.status === "claimed" ? await findHandoffForSlot(db, slot.id) : null;
    hops.push({ drop, slot, handoff });
    const child: DropRecord | null = handoff?.childDropId ? await findDropById(db, handoff.childDropId) : null;
    drop = child && child.state === "funded" ? child : null;
    if (drop) slot = drop.slot;
  }
  return hops;
}

function stepStatus({ drop, slot, handoff }: Hop, now: Date): TrailStepStatus {
  if (slot.status === "claimed") return handoff ? "passed" : "kept";
  // A refund returns every unclaimed share of the gift, so this slot's share went back to the funder.
  if (drop.refundSignature) return "refunded";
  return now.getTime() >= drop.expiresAt.getTime() - CLAIM_CUTOFF_MS ? "expired" : "waiting";
}

function totalsOf(funded: bigint, steps: readonly TrailStep[], amount: (units: bigint) => TrailAmount): TrailTotals {
  const sum = (pick: (step: TrailStep) => TrailAmount) => steps.reduce((total, step) => total + BigInt(pick(step).units), 0n);
  const kept = sum((step) => step.kept);
  const passed = sum((step) => step.passed);
  const last = steps[steps.length - 1];
  const waiting = last.status === "waiting" ? BigInt(last.share.units) : 0n;
  const expired = last.status === "expired" ? BigInt(last.share.units) : 0n;
  const refunded = sum((step) => step.refunded);

  // Each step either settled its whole share (kept plus passed) or is the last one: still open, or refunded.
  // Each pass moved exactly what the next gift holds.
  const everyStepAddsUp = steps.every((step, index) => {
    const share = BigInt(step.share.units);
    const settled = BigInt(step.kept.units) + BigInt(step.passed.units);
    const next = steps[index + 1];
    if (step.status === "waiting" || step.status === "expired") return next === undefined && settled === 0n;
    if (step.status === "refunded") return next === undefined && settled === 0n && BigInt(step.refunded.units) === share;
    if (settled !== share) return false;
    if (step.status === "kept") return next === undefined;
    return next !== undefined && BigInt(next.share.units) === BigInt(step.passed.units);
  });

  return {
    funded: amount(funded),
    kept: amount(kept),
    passed: amount(passed),
    waiting: amount(waiting),
    expired: amount(expired),
    refunded: amount(refunded),
    balanced: everyStepAddsUp && funded === kept + waiting + expired + refunded,
  };
}
