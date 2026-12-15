import { MAX_TOKEN_UNITS, formatTokenAmount, unitsForUsdBudget, usdValueOfUnits } from "../market/amounts";
import { parseDecimal, toPlainString, type Decimal } from "../market/decimal";
import type { PriceView } from "../market/handlers";
import type { SizingPreview } from "../market/sizing";
import type { AmountMode } from "./compose";
import type { DropToken } from "./deps";
import { DropError } from "./errors";

/**
 * A gift's budget in exact base units (brief section 5, "Amount rules"). A USD budget becomes units here, on
 * the server, and only from a fresh price; an exact token budget never depends on the price. Token Rain gives
 * each guest floor(total / guests) and leaves the remainder with the sender: it is never funded.
 */

/** Reads the latest price for a token, with its freshness already judged. Null when there is none. */
export interface DropMarket {
  /**
   * @param symbol  The sendable token, such as DEMO-BONK. It is priced by its reviewed reference asset.
   * @param options.simulate  The demo's simulated stale price. The live reader honours it only while the
   *   server has MARKET_DEMO_CONTROLS=1.
   */
  readonly price: (symbol: string, options: { readonly simulate: boolean }) => Promise<PriceView | null>;
}

export interface BudgetRequest {
  readonly amountMode: AmountMode;
  readonly units: bigint | null;
  readonly amountUsd: Decimal | null;
}

export interface GiftSplit {
  readonly totalUnits: bigint;
  readonly guests: number;
  readonly shareUnits: bigint;
  /** share × guests: what the wallet moves into the gift. */
  readonly fundedUnits: bigint;
  /** Stays with the sender. */
  readonly remainderUnits: bigint;
}

/** USD values of the split, as exact decimal strings. Only with a fresh price. */
export interface SplitUsd {
  readonly budget: string;
  readonly share: string;
  readonly funded: string;
}

export interface BudgetQuote {
  readonly split: GiftSplit;
  /** The price on screen, fresh or not, or null when none could be read. */
  readonly price: PriceView | null;
  readonly usd: SplitUsd | null;
}

const UNAVAILABLE = "No CoinGecko price is available right now, so USD amounts are off. An exact token amount still works.";
const STALE = "The CoinGecko price is too old to turn dollars into tokens, so USD amounts are off. An exact token amount still works.";

export function splitGift(totalUnits: bigint, guests: number): GiftSplit {
  const count = BigInt(guests);
  const shareUnits = totalUnits / count;
  if (shareUnits <= 0n) {
    const message = "The budget is too small to give every guest at least one base unit.";
    throw new DropError("invalid_input", message, { amount: message });
  }
  const fundedUnits = shareUnits * count;
  return { totalUnits, guests, shareUnits, fundedUnits, remainderUnits: totalUnits - fundedUnits };
}

/**
 * The exact split for a draft's budget, with the price shown beside it.
 *
 * A token budget splits whatever the price: an unreadable or stale price only removes the USD figures. A USD
 * budget needs a fresh price, and is refused with `price_stale` or `price_unavailable` otherwise.
 */
export async function quoteBudget(
  market: DropMarket | undefined,
  token: DropToken,
  request: BudgetRequest,
  guests: number,
  simulate: boolean,
): Promise<BudgetQuote> {
  if (request.amountMode === "tokens" && request.units === null) throw missingAmount();
  if (request.amountMode === "usd" && request.amountUsd === null) throw missingAmount();

  const price = await readPrice(market, token.symbol, simulate);
  const freshPrice = price !== null && price.freshness.fresh ? parseDecimal(price.priceUsd) : null;

  let totalUnits: bigint;
  if (request.amountMode === "usd" && request.amountUsd !== null) {
    if (price === null) throw new DropError("price_unavailable", UNAVAILABLE, { amount: UNAVAILABLE });
    if (freshPrice === null || freshPrice.units <= 0n) throw new DropError("price_stale", price.freshness.message ?? STALE, { amount: STALE });
    totalUnits = unitsForUsdBudget(request.amountUsd, freshPrice, token.decimals);
    if (totalUnits > MAX_TOKEN_UNITS) throw new DropError("invalid_input", "That budget is more than one token account can hold.", { amount: "That budget is too large." });
  } else {
    totalUnits = request.units ?? 0n;
  }

  const split = splitGift(totalUnits, guests);
  return { split, price, usd: freshPrice === null ? null : valueSplit(split, freshPrice, token.decimals) };
}

/**
 * For funding a USD budget: the fresh price must still give the exact amount the sender reviewed, or the
 * sender reviews the new amount first. The wallet only ever signs the units that were on screen.
 */
export function checkReviewedUnits(quote: BudgetQuote, reviewedUnits: bigint | null, token: DropToken): void {
  if (reviewedUnits === quote.split.totalUnits) return;
  if (reviewedUnits === null) {
    const message = "Send the exact token amount from your review, so the wallet signs only what you saw.";
    throw new DropError("invalid_input", message, { amount: message });
  }
  const now = formatTokenAmount(quote.split.totalUnits, token.decimals);
  const message = `The price moved since your review. Your budget now buys ${now} ${token.symbol}. Review the new amount before funding.`;
  throw new DropError("price_changed", message, { amount: message });
}

/**
 * The quote in the shape "Why this amount?" explains, so the review shows the formula with the exact figures
 * it funds. It only restates the quote: there is no minimum here, so no recommendations either.
 */
export function sizingForQuote(quote: BudgetQuote, request: BudgetRequest, decimals: number): SizingPreview {
  const { split, price, usd } = quote;
  const fresh = price !== null && price.freshness.fresh && usd !== null;
  return {
    guestCount: split.guests,
    decimals,
    budgetKind: request.amountMode,
    requestedUsd: request.amountMode === "usd" && request.amountUsd !== null ? toPlainString(request.amountUsd) : null,
    totalUnits: split.totalUnits.toString(),
    totalTokens: formatTokenAmount(split.totalUnits, decimals),
    shareUnits: split.shareUnits.toString(),
    shareTokens: formatTokenAmount(split.shareUnits, decimals),
    fundedUnits: split.fundedUnits.toString(),
    remainderUnits: split.remainderUnits.toString(),
    priceStatus: price === null ? "unavailable" : fresh ? "fresh" : "stale",
    usd:
      fresh && price !== null
        ? {
            priceUsd: price.priceUsd,
            budgetUsd: usd.budget,
            perGuestUsd: usd.share,
            minimumUsd: null,
            requiredUnitsPerGuest: null,
            meetsMinimum: null,
            coveredGuestCeiling: null,
          }
        : null,
    actions: [],
    message: null,
    suggestions: null,
  };
}

async function readPrice(market: DropMarket | undefined, symbol: string, simulate: boolean): Promise<PriceView | null> {
  if (!market) return null;
  try {
    return await market.price(symbol, { simulate });
  } catch {
    // An unexpected market failure must never block an exact-unit send; it only turns USD off.
    return null;
  }
}

function valueSplit(split: GiftSplit, priceUsd: Decimal, decimals: number): SplitUsd {
  const usd = (units: bigint) => toPlainString(usdValueOfUnits(units, decimals, priceUsd));
  return { budget: usd(split.totalUnits), share: usd(split.shareUnits), funded: usd(split.fundedUnits) };
}

function missingAmount(): DropError {
  return new DropError("invalid_input", "Enter an amount.", { amount: "Enter an amount." });
}
