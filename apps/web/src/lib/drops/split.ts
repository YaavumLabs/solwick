import { parseTokenAmount } from "./amount";
import { DropError } from "./errors";

/**
 * How a recipient's share divides when they pass part of it on. Computed on the server in integer base
 * units; the browser only shows the numbers this returns. Following the spec's amount rules:
 *
 *   keep units  = floor(share units × keep percent / 100)
 *   child units = share units − keep units
 *
 * so every unit lands in exactly one of the two outputs. Keeping everything is "Keep all", a plain claim,
 * so a split always leaves the next person at least one unit, as the program requires.
 */

export interface PassSplit {
  readonly keepUnits: bigint;
  readonly passUnits: bigint;
  /** The kept share as a whole percentage, rounded down. For display only. */
  readonly keepPercent: number;
}

const MAX_KEEP_PERCENT = 99;
const KEEP_ALL = "To keep everything, use Keep all.";

const refuse = (message: string): never => {
  throw new DropError("invalid_input", message, { keep: message });
};

/** Reads `keepPercent` (a whole number from 0 to 99) or `keepAmount` (exact tokens as text), exactly one of them. */
export function computeSplit(shareUnits: bigint, decimals: number, input: unknown): PassSplit {
  if (shareUnits <= 0n) throw new RangeError("A share must be positive.");
  const fields = input !== null && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const hasPercent = fields.keepPercent !== undefined;
  const hasAmount = fields.keepAmount !== undefined;
  if (hasPercent === hasAmount) return refuse("Choose how much to keep, as a percentage or an exact amount.");

  const keepUnits = hasPercent ? keepFromPercent(shareUnits, fields.keepPercent) : keepFromAmount(shareUnits, decimals, fields.keepAmount);
  return { keepUnits, passUnits: shareUnits - keepUnits, keepPercent: Number((keepUnits * 100n) / shareUnits) };
}

function keepFromPercent(shareUnits: bigint, value: unknown): bigint {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) {
    return refuse(`Keep a whole percentage from 0 to ${MAX_KEEP_PERCENT}.`);
  }
  if (value > MAX_KEEP_PERCENT) return refuse(KEEP_ALL);
  return (shareUnits * BigInt(value)) / 100n;
}

function keepFromAmount(shareUnits: bigint, decimals: number, value: unknown): bigint {
  const units = typeof value === "string" ? parseTokenAmount(value.trim(), decimals) : null;
  if (units === null) return refuse(`Enter a plain number with at most ${decimals} decimal places.`);
  if (units >= shareUnits) return refuse(KEEP_ALL);
  return units;
}
