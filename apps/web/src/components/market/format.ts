/**
 * Display formatting for the market UI. Every amount arrives from the server as an exact decimal string;
 * these helpers only lay it out. They never compute a money value, and they never round a value up, so a
 * gift is never shown as worth more than it is.
 */

import { formatTokenAmount } from "../../lib/market/amounts";

const PLAIN_DECIMAL = /^(\d+)(?:\.(\d+))?$/;
const MISSING = "—";
/** Significant digits kept when a long USD value is shortened for display. */
const KEPT_DIGITS = 4;
/** Clock differences smaller than this read as "just now" rather than as a future time. */
const CLOCK_TOLERANCE_MS = 5_000;

/** Adds thousands separators to the whole part: 10000000 → 10,000,000. */
export function groupDigits(text: string): string {
  const match = PLAIN_DECIMAL.exec(text);
  if (!match) return MISSING;
  const [, whole, fraction] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function formatTokens(text: string, symbol: string): string {
  return `${groupDigits(text)} ${symbol}`;
}

const WHOLE_UNITS = /^\d+$/;

/** Base units from the server as an exact token amount: 2 units at 5 decimals → 0.00002 DEMO-BONK. */
export function formatUnits(units: string, decimals: number, symbol: string): string {
  if (!WHOLE_UNITS.test(units)) return `${MISSING} ${symbol}`;
  return formatTokens(formatTokenAmount(BigInt(units), decimals), symbol);
}

/**
 * Dollars with at least two decimals. With `exact`, every digit is kept (for prices). Otherwise a long value
 * keeps four significant decimals, cut rather than rounded, and is marked with "≈".
 */
export function formatUsd(text: string, options: { exact?: boolean } = {}): string {
  const match = PLAIN_DECIMAL.exec(text);
  if (!match) return MISSING;
  const [, whole, rawFraction = ""] = match;
  const fraction = rawFraction.replace(/0+$/, "");

  let kept = fraction;
  let approximate = false;
  if (!options.exact) {
    const leadingZeros = whole.replace(/^0+/, "") === "" ? (/^0*/.exec(fraction)?.[0].length ?? 0) : 0;
    const keep = leadingZeros + KEPT_DIGITS;
    if (fraction.length > keep) {
      kept = fraction.slice(0, keep);
      approximate = true;
    }
  }
  const shown = `$${groupDigits(whole)}.${kept.padEnd(2, "0")}`;
  return approximate ? `≈ ${shown}` : shown;
}

/** How long ago something happened: "just now", "12 s ago", "3 min ago", "2 h ago". */
export function formatAge(ageMs: number): string {
  if (ageMs < -CLOCK_TOLERANCE_MS) return "ahead of the server clock";
  if (ageMs < 1_000) return "just now";
  const seconds = Math.floor(ageMs / 1_000);
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}

/** An ISO time as "2026-12-14 12:00:05 UTC", independent of the visitor's locale and time zone. */
export function formatUtc(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "unknown";
  return `${new Date(time).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}
