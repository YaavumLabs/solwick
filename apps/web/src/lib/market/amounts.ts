import { multiplyDecimal, toPlainString, type Decimal } from "./decimal";

/**
 * Token amount rules from the brief (section 5, "Amount rules").
 *
 * Transfers use integer base units only. USD values are exact decimals. Rounding always favours the
 * sender's budget: a USD budget buys whole units rounded down, and a USD minimum per guest needs whole
 * units rounded up.
 */

/** Most guests one gift can hold. Matches `MAX_SLOTS` in the Solana program. */
export const MAX_GUESTS = 100;
/** Largest amount a token account can hold: the program stores amounts as u64. */
export const MAX_TOKEN_UNITS = 2n ** 64n - 1n;
/** Largest USD figure accepted for a budget or a minimum. */
export const MAX_USD: Decimal = Object.freeze({ units: 1_000_000n, scale: 0 });

const TOKEN_TEXT = /^(\d+)(?:\.(\d+))?$/;
const MAX_TOKEN_TEXT_LENGTH = 40;
const MAX_DECIMALS = 18;

export interface EqualSplit {
  readonly shareUnits: bigint;
  readonly fundedUnits: bigint;
  /** Units left with the host because they do not divide evenly. They are never funded. */
  readonly remainderUnits: bigint;
}

export interface PassSplit {
  readonly keepUnits: bigint;
  readonly passUnits: bigint;
}

/** Parses a plain token quantity such as "1.5" into base units. Null if it has too many decimals. */
export function parseTokenAmount(text: string, decimals: number): bigint | null {
  assertDecimals(decimals);
  if (text.length > MAX_TOKEN_TEXT_LENGTH) return null;
  const match = TOKEN_TEXT.exec(text);
  if (!match) return null;

  const [, whole, fraction = ""] = match;
  if (fraction.length > decimals) return null;
  const units = BigInt(whole + fraction.padEnd(decimals, "0"));
  return units <= MAX_TOKEN_UNITS ? units : null;
}

export function formatTokenAmount(units: bigint, decimals: number): string {
  assertDecimals(decimals);
  return toPlainString({ units, scale: decimals });
}

/** share reference USD = units × price / 10^decimals, exactly. */
export function usdValueOfUnits(units: bigint, decimals: number, priceUsd: Decimal): Decimal {
  assertDecimals(decimals);
  return multiplyDecimal({ units, scale: decimals }, priceUsd);
}

/** base units for a USD budget = floor(budget × 10^decimals / price). */
export function unitsForUsdBudget(budgetUsd: Decimal, priceUsd: Decimal, decimals: number): bigint {
  const { numerator, denominator } = usdToUnits(budgetUsd, priceUsd, decimals);
  return numerator / denominator;
}

/** Units each guest needs to reach a USD minimum, rounded up so the minimum really is met. */
export function requiredUnitsForUsd(minimumUsd: Decimal, priceUsd: Decimal, decimals: number): bigint {
  const { numerator, denominator } = usdToUnits(minimumUsd, priceUsd, decimals);
  return (numerator + denominator - 1n) / denominator;
}

/** Equal shares for every guest. Refuses a share of zero units. */
export function splitEqually(totalUnits: bigint, guestCount: number): EqualSplit {
  assertGuestCount(guestCount);
  const guests = BigInt(guestCount);
  const shareUnits = totalUnits / guests;
  if (shareUnits <= 0n) throw new RangeError("The budget is too small to give every guest at least one base unit.");
  const fundedUnits = shareUnits * guests;
  return { shareUnits, fundedUnits, remainderUnits: totalUnits - fundedUnits };
}

/** How many guests the budget can cover at the required units each, capped at the supported group size. */
export function coveredGuestCeiling(totalUnits: bigint, requiredUnitsPerGuest: bigint): number {
  if (requiredUnitsPerGuest <= 0n) return MAX_GUESTS;
  const covered = totalUnits / requiredUnitsPerGuest;
  return covered >= BigInt(MAX_GUESTS) ? MAX_GUESTS : Number(covered);
}

/** keep units = floor(claimable × keep% / 100); everything else is passed on, so no unit is lost. */
export function splitForPass(claimableUnits: bigint, keepPercent: number): PassSplit {
  if (!Number.isInteger(keepPercent) || keepPercent < 0 || keepPercent > 100) {
    throw new RangeError("The kept share must be a whole percentage from 0 to 100.");
  }
  const keepUnits = (claimableUnits * BigInt(keepPercent)) / 100n;
  return { keepUnits, passUnits: claimableUnits - keepUnits };
}

/** usd × 10^decimals / price as an exact fraction. */
function usdToUnits(usd: Decimal, priceUsd: Decimal, decimals: number): { numerator: bigint; denominator: bigint } {
  assertDecimals(decimals);
  if (priceUsd.units <= 0n) throw new RangeError("A price must be greater than zero.");
  return {
    numerator: usd.units * 10n ** BigInt(decimals + priceUsd.scale),
    denominator: priceUsd.units * 10n ** BigInt(usd.scale),
  };
}

function assertGuestCount(guestCount: number): void {
  if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > MAX_GUESTS) {
    throw new RangeError(`The guest count must be a whole number from 1 to ${MAX_GUESTS}.`);
  }
}

function assertDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new RangeError(`Token decimals must be a whole number from 0 to ${MAX_DECIMALS}.`);
  }
}
