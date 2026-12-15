import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DropError } from "./errors";
import { computeSplit } from "./split";

const DECIMALS = 5;
const TEN_MILLION = 10_000_000n * 10n ** 5n;

const invalid = (fn: () => unknown, pattern?: RegExp) =>
  assert.throws(fn, (error: unknown) => {
    assert.ok(error instanceof DropError, "a DropError");
    assert.equal(error.code, "invalid_input");
    assert.ok(error.fields?.keep, "names the keep field");
    if (pattern) assert.match(error.fields.keep, pattern);
    return true;
  });

describe("computeSplit", () => {
  it("keeps 60% of 10M as exactly 6M and passes 4M", () => {
    const split = computeSplit(TEN_MILLION, DECIMALS, { keepPercent: 60 });
    assert.equal(split.keepUnits, 6_000_000n * 10n ** 5n);
    assert.equal(split.passUnits, 4_000_000n * 10n ** 5n);
    assert.equal(split.keepPercent, 60);
  });

  it("keeps an exact token amount: 3M of 4M passes 1M", () => {
    const split = computeSplit(4_000_000n * 10n ** 5n, DECIMALS, { keepAmount: " 3000000 " });
    assert.equal(split.keepUnits, 3_000_000n * 10n ** 5n);
    assert.equal(split.passUnits, 1_000_000n * 10n ** 5n);
    assert.equal(split.keepPercent, 75);
  });

  it("rounds the kept part down and gives every leftover unit to the next person", () => {
    const split = computeSplit(7n, DECIMALS, { keepPercent: 50 });
    assert.equal(split.keepUnits, 3n);
    assert.equal(split.passUnits, 4n);
    assert.equal(split.keepUnits + split.passUnits, 7n);
  });

  it("passes everything at 0%, or with an amount of 0", () => {
    assert.deepEqual(computeSplit(TEN_MILLION, DECIMALS, { keepPercent: 0 }), { keepUnits: 0n, passUnits: TEN_MILLION, keepPercent: 0 });
    assert.equal(computeSplit(TEN_MILLION, DECIMALS, { keepAmount: "0" }).passUnits, TEN_MILLION);
  });

  it("still leaves the next person one unit of a one-unit share at 99%", () => {
    assert.deepEqual(computeSplit(1n, DECIMALS, { keepPercent: 99 }), { keepUnits: 0n, passUnits: 1n, keepPercent: 0 });
  });

  it("sends keeping everything to Keep all", () => {
    invalid(() => computeSplit(TEN_MILLION, DECIMALS, { keepPercent: 100 }), /Keep all/);
    invalid(() => computeSplit(TEN_MILLION, DECIMALS, { keepAmount: "10000000" }), /Keep all/);
    invalid(() => computeSplit(TEN_MILLION, DECIMALS, { keepAmount: "10000001" }), /Keep all/);
  });

  it("refuses a percentage that is not a whole number from 0 to 99", () => {
    for (const keepPercent of [-1, 99.5, Number.NaN, Number.POSITIVE_INFINITY, "60", null]) {
      invalid(() => computeSplit(TEN_MILLION, DECIMALS, { keepPercent }));
    }
  });

  it("refuses an amount that is not a plain number or is more precise than the token", () => {
    for (const keepAmount of ["abc", "-1", "1e5", "1.000001", "", 5]) {
      invalid(() => computeSplit(TEN_MILLION, DECIMALS, { keepAmount }));
    }
  });

  it("needs exactly one of a percentage or an amount", () => {
    invalid(() => computeSplit(TEN_MILLION, DECIMALS, {}));
    invalid(() => computeSplit(TEN_MILLION, DECIMALS, null));
    invalid(() => computeSplit(TEN_MILLION, DECIMALS, { keepPercent: 60, keepAmount: "6" }));
  });

  it("treats a non-positive share as a programming error", () => {
    assert.throws(() => computeSplit(0n, DECIMALS, { keepPercent: 1 }), RangeError);
  });
});
