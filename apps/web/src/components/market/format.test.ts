import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAge, formatTokens, formatUnits, formatUsd, formatUtc, groupDigits } from "./format";

test("turns base units into an exact token amount with its symbol", () => {
  assert.equal(formatUnits("2", 5, "DEMO-BONK"), "0.00002 DEMO-BONK");
  assert.equal(formatUnits("5347593582900", 5, "DEMO-BONK"), "53,475,935.829 DEMO-BONK");
  assert.equal(formatUnits("0", 5, "DEMO-BONK"), "0 DEMO-BONK");
  assert.equal(formatUnits("-1", 5, "DEMO-BONK"), "— DEMO-BONK");
  assert.equal(formatUnits("1e3", 5, "DEMO-BONK"), "— DEMO-BONK");
});

test("groups the whole part of an exact amount, leaving the fraction alone", () => {
  assert.equal(groupDigits("10000000"), "10,000,000");
  assert.equal(groupDigits("555555.55555"), "555,555.55555");
  assert.equal(groupDigits("999"), "999");
  assert.equal(groupDigits("0.00000187"), "0.00000187");
  assert.equal(groupDigits("1000000000000"), "1,000,000,000,000");
});

test("formats a token amount with its symbol", () => {
  assert.equal(formatTokens("100000", "DEMO-BONK"), "100,000 DEMO-BONK");
  assert.equal(formatTokens("53475935.829", "DEMO-BONK"), "53,475,935.829 DEMO-BONK");
});

test("shows dollars with at least cents, exactly when the value is short", () => {
  assert.equal(formatUsd("18.7"), "$18.70");
  assert.equal(formatUsd("100.01"), "$100.01");
  assert.equal(formatUsd("1"), "$1.00");
  assert.equal(formatUsd("1000000"), "$1,000,000.00");
  assert.equal(formatUsd("0.187"), "$0.187");
});

test("shortens a long value by cutting digits, never rounding up, and marks it approximate", () => {
  assert.equal(formatUsd("1.0388888888885"), "≈ $1.0388");
  // Rounding would show $1.00 and hide that it misses a $1 minimum.
  assert.equal(formatUsd("0.99999999998"), "≈ $0.9999");
  // Small values keep four significant digits.
  assert.equal(formatUsd("0.0000093500000001"), "≈ $0.000009350");
  assert.equal(formatUsd("2.50000"), "$2.50", "trailing zeros are not a loss of precision");
});

test("shows a price exactly, however small", () => {
  assert.equal(formatUsd("0.00000187", { exact: true }), "$0.00000187");
  assert.equal(formatUsd("0.000000123456789", { exact: true }), "$0.000000123456789");
});

test("refuses to format text that is not a plain decimal", () => {
  for (const bad of ["", "-1", "1e-6", "abc", "1.2.3", "NaN"]) {
    assert.equal(formatUsd(bad), "—", bad);
    assert.equal(groupDigits(bad), "—", bad);
  }
});

test("describes an age in seconds, minutes or hours", () => {
  assert.equal(formatAge(400), "just now");
  assert.equal(formatAge(12_400), "12 s ago");
  assert.equal(formatAge(59_999), "59 s ago");
  assert.equal(formatAge(60_000), "1 min ago");
  assert.equal(formatAge(3 * 60_000 + 59_000), "3 min ago");
  assert.equal(formatAge(2 * 3_600_000 + 10), "2 h ago");
  assert.equal(formatAge(-2_000), "just now", "small clock differences read as now");
  assert.equal(formatAge(-60_000), "ahead of the server clock");
});

test("prints a timestamp in UTC, the same on every machine", () => {
  assert.equal(formatUtc("2026-12-14T12:00:05.123Z"), "2026-12-14 12:00:05 UTC");
  assert.equal(formatUtc("not a date"), "unknown");
});
