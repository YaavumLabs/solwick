import {
  MAX_TOKEN_UNITS,
  coveredGuestCeiling,
  formatTokenAmount,
  requiredUnitsForUsd,
  splitEqually,
  unitsForUsdBudget,
  usdValueOfUnits,
} from "./amounts";
import { formatDecimal, toPlainString, type Decimal } from "./decimal";
import type { FreshnessDecision } from "./freshness";
import type { PriceObservation } from "./service";

/**
 * The group sizing preview (brief section 4, "Group sizing" and section 5, "Minimum value").
 *
 * Exact-token budgets always split, whatever the price. USD figures, the minimum check and the three
 * recommended actions appear only with a fresh price. The app never trims the guest list itself: it says
 * how many gifts the budget covers and lets the sender choose.
 */

export type Budget =
  | { readonly kind: "tokens"; readonly units: bigint }
  | { readonly kind: "usd"; readonly amountUsd: Decimal };

export interface SizingInput {
  readonly budget: Budget;
  readonly guestCount: number;
  readonly minimumUsd: Decimal | null;
  readonly decimals: number;
}

export interface PriceInput {
  readonly observation: PriceObservation;
  readonly freshness: FreshnessDecision;
}

export type SizingAction = "change_guest_list" | "increase_budget" | "change_minimum";
export type PriceStatus = "fresh" | "stale" | "unavailable";

/** USD figures, as exact decimal strings. Present only when the price is fresh. */
export interface UsdEstimate {
  readonly priceUsd: string;
  readonly budgetUsd: string;
  readonly perGuestUsd: string;
  readonly minimumUsd: string | null;
  readonly requiredUnitsPerGuest: string | null;
  readonly meetsMinimum: boolean | null;
  readonly coveredGuestCeiling: number | null;
}

/** Amounts are strings so they survive JSON exactly. Units are base units; tokens are display quantities. */
export interface SizingPreview {
  readonly guestCount: number;
  readonly totalUnits: string;
  readonly totalTokens: string;
  readonly shareUnits: string;
  readonly shareTokens: string;
  readonly fundedUnits: string;
  readonly remainderUnits: string;
  readonly priceStatus: PriceStatus;
  readonly usd: UsdEstimate | null;
  readonly actions: readonly SizingAction[];
  readonly message: string | null;
}

export type SizingError = "price_unavailable" | "price_stale" | "share_too_small" | "budget_too_large";

export type SizingResult =
  | { readonly ok: true; readonly preview: SizingPreview }
  | { readonly ok: false; readonly error: SizingError };

const SHORTFALL_ACTIONS: readonly SizingAction[] = Object.freeze([
  "change_guest_list",
  "increase_budget",
  "change_minimum",
]);

export function previewSizing(input: SizingInput, price: PriceInput | null): SizingResult {
  const { budget, guestCount, minimumUsd, decimals } = input;
  const priceStatus: PriceStatus = price === null ? "unavailable" : price.freshness.fresh ? "fresh" : "stale";
  const freshPrice = priceStatus === "fresh" && price !== null ? price.observation.priceUsd : null;

  let totalUnits: bigint;
  if (budget.kind === "usd") {
    if (freshPrice === null) return { ok: false, error: price === null ? "price_unavailable" : "price_stale" };
    totalUnits = unitsForUsdBudget(budget.amountUsd, freshPrice, decimals);
  } else {
    totalUnits = budget.units;
  }
  if (totalUnits > MAX_TOKEN_UNITS) return { ok: false, error: "budget_too_large" };
  if (totalUnits < BigInt(guestCount)) return { ok: false, error: "share_too_small" };

  const split = splitEqually(totalUnits, guestCount);
  const usd = freshPrice === null ? null : estimateUsd(totalUnits, split.shareUnits, minimumUsd, decimals, freshPrice);
  const shortfall = usd !== null && usd.meetsMinimum === false && minimumUsd !== null;

  return {
    ok: true,
    preview: {
      guestCount,
      totalUnits: totalUnits.toString(),
      totalTokens: formatTokenAmount(totalUnits, decimals),
      shareUnits: split.shareUnits.toString(),
      shareTokens: formatTokenAmount(split.shareUnits, decimals),
      fundedUnits: split.fundedUnits.toString(),
      remainderUnits: split.remainderUnits.toString(),
      priceStatus,
      usd,
      actions: shortfall ? SHORTFALL_ACTIONS : [],
      message: shortfall ? shortfallMessage(usd.coveredGuestCeiling ?? 0, minimumUsd, guestCount) : null,
    },
  };
}

function estimateUsd(
  totalUnits: bigint,
  shareUnits: bigint,
  minimumUsd: Decimal | null,
  decimals: number,
  priceUsd: Decimal,
): UsdEstimate {
  const required = minimumUsd === null ? null : requiredUnitsForUsd(minimumUsd, priceUsd, decimals);
  return {
    priceUsd: toPlainString(priceUsd),
    budgetUsd: toPlainString(usdValueOfUnits(totalUnits, decimals, priceUsd)),
    perGuestUsd: toPlainString(usdValueOfUnits(shareUnits, decimals, priceUsd)),
    minimumUsd: minimumUsd === null ? null : toPlainString(minimumUsd),
    requiredUnitsPerGuest: required === null ? null : required.toString(),
    meetsMinimum: required === null ? null : shareUnits >= required,
    coveredGuestCeiling: required === null ? null : coveredGuestCeiling(totalUnits, required),
  };
}

function shortfallMessage(ceiling: number, minimumUsd: Decimal, guestCount: number): string {
  const gift = `$${formatUsd(minimumUsd)}`;
  const selected = `You selected ${guestCount} ${guestCount === 1 ? "person" : "people"}.`;
  if (ceiling === 0) return `At this price, your budget does not cover one gift of ${gift}. ${selected}`;
  return `At this price, your budget covers up to ${ceiling} ${ceiling === 1 ? "gift" : "gifts"} of about ${gift}. ${selected}`;
}

/** Whole dollars without decimals, otherwise cents: $1, $1.50. Finer amounts are shown exactly. */
function formatUsd(value: Decimal): string {
  const plain = toPlainString(value);
  const fraction = plain.split(".")[1];
  if (fraction === undefined) return plain;
  return fraction.length <= 2 ? formatDecimal(value, 2) : plain;
}
