import type { Viewer } from "../auth/session";
import { findDropById, findDropByPublicId, findHandoffForSlot, type DropRecord, type HandoffRecord } from "../db/drop-store";
import type { Queryable } from "../db/types";
import { MAX_DEPTH } from "../solana/codec";
import { formatTokenAmount } from "./amount";
import { CLAIM_CUTOFF_MS } from "./deps";
import { isPublicId } from "./inputs";

/**
 * Follow the meme: the gift a trail started from and every pass after it, with the captions in order
 * and amounts that reconcile against the original deposit. It reads the database only, which records
 * a pass only once the chain has confirmed it.
 *
 * Private by default (the spec's public opt-in is not built yet): only the people in the trail can see
 * it. Each of them sees every caption and amount, their own name as "You", the names of the people
 * directly before and after them, and nobody else's. Links are given only for the viewer's own steps.
 */

export type TrailStepStatus = "kept" | "passed" | "waiting" | "expired";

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
  /** funded = kept + waiting + expired, and every pass moved exactly what the next gift holds. */
  readonly balanced: boolean;
}

export interface TrailView {
  readonly symbol: string;
  readonly decimals: number;
  readonly isTestToken: boolean;
  readonly steps: readonly TrailStep[];
  readonly totals: TrailTotals;
}

interface Hop {
  readonly drop: DropRecord;
  readonly handoff: HandoffRecord | null;
}

/** The trail through this gift, "private" when the viewer is not in it, or null when there is no such funded gift. */
export async function getTrailView(db: Queryable, publicId: string, viewer: Viewer | null, now: Date): Promise<TrailView | "private" | null> {
  if (!isPublicId(publicId)) return null;
  const start = await findDropByPublicId(db, publicId);
  if (!start || start.state !== "funded") return null;

  const hops = await walk(db, await rootOf(db, start));
  const first = hops[0].drop;
  // People in order: the first sender, then each gift's recipient. Each recipient is the next gift's sender.
  const people = [first.senderProviderUserId, ...hops.map((hop) => hop.drop.slot.providerUserId)];
  const logins = [first.senderLogin, ...hops.map((hop) => hop.drop.slot.recipientLogin)];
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
      expiresAt: drop.expiresAt.toISOString(),
      ...(ownStep ? { publicId: drop.publicId } : {}),
    };
  });

  return { symbol: first.asset.symbol, decimals, isTestToken: first.asset.isTestToken, steps, totals: totalsOf(first.shareUnits, steps, amount) };
}

/** Up through the parents to the gift funded from a wallet. Bounded by the depth cap. */
async function rootOf(db: Queryable, start: DropRecord): Promise<DropRecord> {
  let drop = start;
  for (let hop = 0; hop < MAX_DEPTH && drop.parentDropId; hop += 1) {
    const parent = await findDropById(db, drop.parentDropId);
    if (!parent) break;
    drop = parent;
  }
  return drop;
}

/** Down from the root through each confirmed pass. A handoff is recorded only once its new gift is confirmed. */
async function walk(db: Queryable, root: DropRecord): Promise<Hop[]> {
  const hops: Hop[] = [];
  let drop: DropRecord | null = root;
  while (drop && hops.length <= MAX_DEPTH) {
    const handoff: HandoffRecord | null = drop.slot.status === "claimed" ? await findHandoffForSlot(db, drop.slot.id) : null;
    hops.push({ drop, handoff });
    const child: DropRecord | null = handoff?.childDropId ? await findDropById(db, handoff.childDropId) : null;
    drop = child && child.state === "funded" ? child : null;
  }
  return hops;
}

function stepStatus({ drop, handoff }: Hop, now: Date): TrailStepStatus {
  if (drop.slot.status === "claimed") return handoff ? "passed" : "kept";
  return now.getTime() >= drop.expiresAt.getTime() - CLAIM_CUTOFF_MS ? "expired" : "waiting";
}

function totalsOf(funded: bigint, steps: readonly TrailStep[], amount: (units: bigint) => TrailAmount): TrailTotals {
  const sum = (pick: (step: TrailStep) => TrailAmount) => steps.reduce((total, step) => total + BigInt(pick(step).units), 0n);
  const kept = sum((step) => step.kept);
  const passed = sum((step) => step.passed);
  const last = steps[steps.length - 1];
  const waiting = last.status === "waiting" ? BigInt(last.share.units) : 0n;
  const expired = last.status === "expired" ? BigInt(last.share.units) : 0n;

  // Each step either settled its whole share (kept plus passed) or is the last one, still open.
  // Each pass moved exactly what the next gift holds.
  const everyStepAddsUp = steps.every((step, index) => {
    const share = BigInt(step.share.units);
    const settled = BigInt(step.kept.units) + BigInt(step.passed.units);
    const next = steps[index + 1];
    if (step.status === "waiting" || step.status === "expired") return next === undefined && settled === 0n;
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
    balanced: everyStepAddsUp && funded === kept + waiting + expired,
  };
}
