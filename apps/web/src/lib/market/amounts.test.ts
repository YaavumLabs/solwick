import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_GUESTS,
  coveredGuestCeiling,
  formatTokenAmount,
  parseTokenAmount,
  requiredUnitsForUsd,
  splitEqually,
  splitForPass,
  unitsForUsdBudget,
  usdValueOfUnits,
} from "./amounts";
import { toPlainString } from "./decimal";
import { BONK_DECIMALS, BRIEF_BONK_PRICE, TEN_MILLION_BONK, d } from "./test-support";

const PRICE = d(BRIEF_BONK_PRICE);

test("parses token quantities into base units", () => {
  assert.equal(parseTokenAmount("10000000", BONK_DECIMALS), TEN_MILLION_BONK);
  assert.equal(parseTokenAmount("1.5", BONK_DECIMALS), 150_000n);
  assert.equal(parseTokenAmount("0.00001", BONK_DECIMALS), 1n);
});

test("rejects more precision than the token allows, and anything that is not a plain quantity", () => {
  assert.equal(parseTokenAmount("0.000001", BONK_DECIMALS), null);
  for (const bad of ["", "-1", "1e5", "abc", "1,000", ".5", "1".repeat(40)]) {
    assert.equal(parseTokenAmount(bad, BONK_DECIMALS), null, bad);
  }
});

test("formats base units back into a token quantity", () => {
  assert.equal(formatTokenAmount(TEN_MILLION_BONK, BONK_DECIMALS), "10000000");
  assert.equal(formatTokenAmount(150_000n, BONK_DECIMALS), "1.5");
  assert.equal(formatTokenAmount(1n, BONK_DECIMALS), "0.00001");
  assert.equal(formatTokenAmount(0n, BONK_DECIMALS), "0");
});

test("the brief's example budget is worth $18.70", () => {
  assert.equal(toPlainString(usdValueOfUnits(TEN_MILLION_BONK, BONK_DECIMALS, PRICE)), "18.7");
});

test("a USD budget buys floor(budget × 10^decimals / price) base units", () => {
  // $5 / $0.00000187 = 2,673,796.79144385... BONK, rounded down to whole base units.
  assert.equal(unitsForUsdBudget(d("5"), PRICE, BONK_DECIMALS), 267_379_679_144n);
});

test("reproduces the brief's group table for a $1 minimum", () => {
  const rows: Array<[guests: number, perGuest: string, usd: string, meets: boolean]> = [
    [100, "100000", "0.187", false],
    [20, "500000", "0.935", false],
    [10, "1000000", "1.87", true],
    [4, "2500000", "4.675", true],
  ];
  const required = requiredUnitsForUsd(d("1"), PRICE, BONK_DECIMALS);
  for (const [guests, perGuest, usd, meets] of rows) {
    const split = splitEqually(TEN_MILLION_BONK, guests);
    assert.equal(formatTokenAmount(split.shareUnits, BONK_DECIMALS), perGuest, `${guests} guests`);
    assert.equal(toPlainString(usdValueOfUnits(split.shareUnits, BONK_DECIMALS, PRICE)), usd, `${guests} guests`);
    assert.equal(split.shareUnits >= required, meets, `${guests} guests`);
  }
});

test("a $1 minimum covers 18 gifts from the example budget", () => {
  const required = requiredUnitsForUsd(d("1"), PRICE, BONK_DECIMALS);
  assert.equal(required, 53_475_935_829n, "the requirement rounds up");
  assert.equal(coveredGuestCeiling(TEN_MILLION_BONK, required), 18);
});

test("seven guests and 100 base units reserve 14 each, fund 98 and leave 2", () => {
  assert.deepEqual(splitEqually(100n, 7), { shareUnits: 14n, fundedUnits: 98n, remainderUnits: 2n });
});

test("the covered ceiling never exceeds the supported group size", () => {
  assert.equal(coveredGuestCeiling(TEN_MILLION_BONK, 1n), MAX_GUESTS);
  assert.equal(coveredGuestCeiling(TEN_MILLION_BONK, 0n), MAX_GUESTS);
  assert.equal(coveredGuestCeiling(10n, 11n), 0);
});

test("refuses a zero-size share or a guest count the program cannot hold", () => {
  assert.throws(() => splitEqually(3n, 4), RangeError);
  assert.throws(() => splitEqually(100n, 0), RangeError);
  assert.throws(() => splitEqually(100n, MAX_GUESTS + 1), RangeError);
  assert.throws(() => splitEqually(100n, 2.5), RangeError);
});

test("keeping 60% of 10M passes 4M on and preserves every unit", () => {
  assert.deepEqual(splitForPass(TEN_MILLION_BONK, 60), {
    keepUnits: 6_000_000n * 10n ** 5n,
    passUnits: 4_000_000n * 10n ** 5n,
  });
  assert.deepEqual(splitForPass(7n, 33), { keepUnits: 2n, passUnits: 5n });
  assert.throws(() => splitForPass(7n, 101), RangeError);
  assert.throws(() => splitForPass(7n, 12.5), RangeError);
});

test("a zero price cannot size anything", () => {
  assert.throws(() => unitsForUsdBudget(d("5"), d("0"), BONK_DECIMALS), RangeError);
  assert.throws(() => requiredUnitsForUsd(d("1"), d("0"), BONK_DECIMALS), RangeError);
});
