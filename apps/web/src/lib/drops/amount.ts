/**
 * Exact token amounts in integer base units. No floating point anywhere.
 *
 * Same contract as `parseTokenAmount` and `formatTokenAmount` in `lib/market/amounts.ts` from the M4
 * branch (PR #3). Once that merges, import from there and delete this file.
 */

/** Largest amount a token account can hold: the program stores amounts as u64. */
export const MAX_TOKEN_UNITS = 2n ** 64n - 1n;

const TOKEN_TEXT = /^(\d+)(?:\.(\d+))?$/;
const MAX_TOKEN_TEXT_LENGTH = 40;
const MAX_DECIMALS = 18;

/** Parses a plain quantity such as "1.5" into base units. Null if it is malformed, too precise or too large. */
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
  const scale = 10n ** BigInt(decimals);
  const whole = units / scale;
  const fraction = decimals === 0 ? "" : (units % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function assertDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new RangeError(`Token decimals must be a whole number from 0 to ${MAX_DECIMALS}.`);
  }
}
