import { MAX_GUESTS, MAX_USD, parseTokenAmount } from "../../lib/market/amounts";

/**
 * Checks on what the visitor types, with messages written for people rather than for the API. They mirror
 * the server's rules so a request is only sent when it can succeed; the server still checks everything.
 */

export type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

const DIGITS = /^\d+(?:\.\d+)?$/;
const USD_TEXT = /^\d+(?:\.\d{1,2})?$/;
const GUEST_TEXT = /^\d{1,3}$/;
/** Same limit the server applies to token text. */
const MAX_TOKEN_TEXT_LENGTH = 40;
const MAX_USD_CENTS = MAX_USD.units * 10n ** BigInt(2 - MAX_USD.scale);

export function checkTokenAmount(text: string, decimals: number, symbol: string): Checked<string> {
  const value = text.trim();
  if (value === "") return fail("Enter an amount.");
  if (value.length > MAX_TOKEN_TEXT_LENGTH) return fail("That amount is too long.");
  if (value.includes(",")) return fail("Use digits and a decimal point, without commas.");
  if (!DIGITS.test(value)) return fail("Use digits and at most one decimal point.");
  const fraction = value.split(".")[1] ?? "";
  if (fraction.length > decimals) return fail(`${symbol} has at most ${decimals} decimal places.`);

  const units = parseTokenAmount(value, decimals);
  if (units === null) return fail("That amount is larger than one token account can hold.");
  if (units === 0n) return fail("Enter an amount greater than zero.");
  return { ok: true, value };
}

export function checkUsdAmount(text: string): Checked<string> {
  const value = text.trim();
  if (value === "") return fail("Enter an amount.");
  if (!DIGITS.test(value)) return fail("Use digits and at most one decimal point, without a $ sign.");
  if (!USD_TEXT.test(value)) return fail("Use dollars and cents, with at most two decimal places.");

  const [whole, fraction = ""] = value.split(".");
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (cents === 0n) return fail("Enter an amount greater than zero.");
  if (cents > MAX_USD_CENTS) return fail("Enter at most $1,000,000.");
  return { ok: true, value };
}

export function checkGuests(text: string): Checked<number> {
  const value = text.trim();
  const count = GUEST_TEXT.test(value) ? Number(value) : 0;
  if (count < 1 || count > MAX_GUESTS) return fail(`Enter a whole number of guests from 1 to ${MAX_GUESTS}.`);
  return { ok: true, value: count };
}

/** An empty minimum means no minimum. */
export function checkMinimum(text: string): Checked<string | null> {
  return text.trim() === "" ? { ok: true, value: null } : checkUsdAmount(text);
}

function fail(message: string): { readonly ok: false; readonly message: string } {
  return { ok: false, message };
}
