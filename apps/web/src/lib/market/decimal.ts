/**
 * Exact non-negative decimals for USD prices and amounts.
 *
 * A value is `units / 10^scale`. Prices such as CoinGecko's `1.88e-06` are parsed digit by digit from
 * their text, so floating-point rounding never enters money math.
 */
export interface Decimal {
  readonly units: bigint;
  readonly scale: number;
}

/** Longest text accepted, so a visitor cannot make the server build an enormous number. */
const MAX_TEXT_LENGTH = 64;
/** Largest scale a parsed value may have, far beyond any price or amount this app handles. */
const MAX_SCALE = 40;
const DECIMAL_TEXT = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** Parses a non-negative decimal, with optional exponent. Returns null for anything else. */
export function parseDecimal(text: string): Decimal | null {
  if (text.length === 0 || text.length > MAX_TEXT_LENGTH) return null;
  const match = DECIMAL_TEXT.exec(text);
  if (!match) return null;

  const [, whole, fraction = "", exponentText = "0"] = match;
  const scale = fraction.length - Number(exponentText);
  if (Math.abs(scale) > MAX_SCALE) return null;

  const digits = BigInt(whole + fraction);
  return scale >= 0 ? { units: digits, scale } : { units: digits * 10n ** BigInt(-scale), scale: 0 };
}

/** Reads a JSON number through its shortest exact text. Returns null for negative or non-finite values. */
export function decimalFromNumber(value: number): Decimal | null {
  if (!Number.isFinite(value) || value < 0) return null;
  return parseDecimal(String(value));
}

export function compareDecimal(a: Decimal, b: Decimal): -1 | 0 | 1 {
  const scale = Math.max(a.scale, b.scale);
  const left = toScale(a, scale);
  const right = toScale(b, scale);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export function multiplyDecimal(a: Decimal, b: Decimal): Decimal {
  return { units: a.units * b.units, scale: a.scale + b.scale };
}

/** Formats with exactly `fractionDigits` places, rounding half up. For display only: compare exact values. */
export function formatDecimal(value: Decimal, fractionDigits: number): string {
  const text = toScale(value, fractionDigits).toString().padStart(fractionDigits + 1, "0");
  return fractionDigits === 0 ? text : `${text.slice(0, -fractionDigits)}.${text.slice(-fractionDigits)}`;
}

/**
 * The value rounded to at most `scale` places, up or down. Exact. Used for suggestions that must
 * still hold after rounding: a budget rounded up still covers its target, a minimum rounded down is still met.
 */
export function roundToScale(value: Decimal, scale: number, mode: "up" | "down"): Decimal {
  if (!Number.isInteger(scale) || scale < 0) throw new RangeError("A scale must be a whole number of places.");
  if (value.scale <= scale) return { units: value.units * 10n ** BigInt(scale - value.scale), scale };
  const divisor = 10n ** BigInt(value.scale - scale);
  const units = mode === "up" ? (value.units + divisor - 1n) / divisor : value.units / divisor;
  return { units, scale };
}

/** The exact value as plain text: no exponent and no trailing zeros. */
export function toPlainString(value: Decimal): string {
  const text = formatDecimal(value, value.scale);
  return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}

/** The value counted in units of 10^-scale, rounded half up when scale is coarser than the value. */
function toScale(value: Decimal, scale: number): bigint {
  if (scale >= value.scale) return value.units * 10n ** BigInt(scale - value.scale);
  const divisor = 10n ** BigInt(value.scale - scale);
  return (value.units + divisor / 2n) / divisor;
}
