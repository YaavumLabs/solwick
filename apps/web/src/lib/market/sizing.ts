import {
  MAX_TOKEN_UNITS,
  MAX_USD,
  coveredGuestCeiling,
  formatTokenAmount,
  requiredUnitsForUsd,
  splitEqually,
  unitsForUsdBudget,
  usdValueOfUnits,
} from "./amounts";
import { compareDecimal, formatDecimal, roundToScale, toPlainString, type Decimal } from "./decimal";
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

/**
 * A value for each of the three actions, so a button can offer it. Each one, taken on its own, clears the
 * shortfall. Null where no workable value exists.
 */
export interface SizingSuggestions {
  /** The most guests the budget covers at the minimum. Null when it covers none. */
  readonly guestCount: number | null;
  /**
   * The smallest budget that gives every selected guest the minimum. `usd` is rounded up to whole cents, so
   * it still buys at least `units`; it is null above the $1,000,000 cap. The whole suggestion is null when
   * it is more than one token account can hold.
   */
  readonly budget: { readonly units: string; readonly tokens: string; readonly usd: string | null } | null;
  /** The largest whole-cent minimum each current share meets. Null when a share is worth under one cent. */
  readonly minimumUsd: string | null;
}

/** Amounts are strings so they survive JSON exactly. Units are base units; tokens are display quantities. */
export interface SizingPreview {
  readonly guestCount: number;
  readonly decimals: number;
  /** Whether the budget was given in tokens or in USD. */
  readonly budgetKind: Budget["kind"];
  /** The USD budget as asked, before it became whole units. Null for a token budget. */
  readonly requestedUsd: string | null;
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
  /** Present only with a shortfall, alongside `actions`. */
  readonly suggestions: SizingSuggestions | null;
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
  const required =
    freshPrice === null || minimumUsd === null ? null : requiredUnitsForUsd(minimumUsd, freshPrice, decimals);
  const usd =
    freshPrice === null ? null : estimateUsd(totalUnits, split.shareUnits, minimumUsd, required, decimals, freshPrice);
  const shortfall = usd !== null && usd.meetsMinimum === false && minimumUsd !== null;
  const suggestions =
    shortfall && freshPrice !== null && required !== null
      ? suggest({ required, guestCount, totalUnits, shareUnits: split.shareUnits, decimals, priceUsd: freshPrice })
      : null;

  return {
    ok: true,
    preview: {
      guestCount,
      decimals,
      budgetKind: budget.kind,
      requestedUsd: budget.kind === "usd" ? toPlainString(budget.amountUsd) : null,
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
      suggestions,
    },
  };
}

interface ShortfallFigures {
  /** Base units each guest needs to reach the minimum. */
  readonly required: bigint;
  readonly guestCount: number;
  readonly totalUnits: bigint;
  readonly shareUnits: bigint;
  readonly decimals: number;
  readonly priceUsd: Decimal;
}

function suggest({ required, guestCount, totalUnits, shareUnits, decimals, priceUsd }: ShortfallFigures): SizingSuggestions {
  const ceiling = coveredGuestCeiling(totalUnits, required);
  const budgetUnits = required * BigInt(guestCount);
  let budget: SizingSuggestions["budget"] = null;
  if (budgetUnits <= MAX_TOKEN_UNITS) {
    const usd = roundToScale(usdValueOfUnits(budgetUnits, decimals, priceUsd), 2, "up");
    budget = {
      units: budgetUnits.toString(),
      tokens: formatTokenAmount(budgetUnits, decimals),
      usd: compareDecimal(usd, MAX_USD) <= 0 ? toPlainString(usd) : null,
    };
  }

  const minimum = roundToScale(usdValueOfUnits(shareUnits, decimals, priceUsd), 2, "down");
  return {
    guestCount: ceiling > 0 ? ceiling : null,
    budget,
    minimumUsd: minimum.units > 0n ? toPlainString(minimum) : null,
  };
}

function estimateUsd(
  totalUnits: bigint,
  shareUnits: bigint,
  minimumUsd: Decimal | null,
  required: bigint | null,
  decimals: number,
  priceUsd: Decimal,
): UsdEstimate {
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
