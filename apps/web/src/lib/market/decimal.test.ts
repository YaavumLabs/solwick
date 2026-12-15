import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareDecimal,
  decimalFromNumber,
  formatDecimal,
  multiplyDecimal,
  parseDecimal,
  roundToScale,
  toPlainString,
} from "./decimal";
import { d } from "./test-support";

test("parses plain decimals exactly", () => {
  assert.deepEqual(parseDecimal("0.00000187"), { units: 187n, scale: 8 });
  assert.deepEqual(parseDecimal("18.70"), { units: 1870n, scale: 2 });
  assert.deepEqual(parseDecimal("5"), { units: 5n, scale: 0 });
});

test("parses exponent notation the way CoinGecko sends small prices", () => {
  assert.deepEqual(parseDecimal("1.88e-06"), { units: 188n, scale: 8 });
  assert.deepEqual(parseDecimal("1e+3"), { units: 1000n, scale: 0 });
});

test("reads a JSON number through its text, never through float arithmetic", () => {
  assert.deepEqual(decimalFromNumber(1.88e-6), { units: 188n, scale: 8 });
  assert.deepEqual(decimalFromNumber(1.88e-7), { units: 188n, scale: 9 });
  assert.equal(decimalFromNumber(Number.NaN), null);
  assert.equal(decimalFromNumber(Number.POSITIVE_INFINITY), null);
  assert.equal(decimalFromNumber(-1), null);
});

test("rejects text that is not a non-negative decimal", () => {
  for (const bad of ["", "-1", "abc", "1.2.3", ".5", "5.", "1e", "Infinity", "0x10", "1 2", "1".repeat(80), "1e999"]) {
    assert.equal(parseDecimal(bad), null, bad);
  }
});

test("compares values with different scales", () => {
  assert.equal(compareDecimal(d("0.187"), d("1")), -1);
  assert.equal(compareDecimal(d("1.870"), d("1.87")), 0);
  assert.equal(compareDecimal(d("4.675"), d("1")), 1);
});

test("multiplies exactly", () => {
  assert.equal(toPlainString(multiplyDecimal(d("10000000"), d("0.00000187"))), "18.7");
});

test("rounds half up to a fixed number of places", () => {
  assert.equal(formatDecimal(d("0.187"), 2), "0.19");
  assert.equal(formatDecimal(d("4.675"), 2), "4.68");
  assert.equal(formatDecimal(d("18.7"), 2), "18.70");
  assert.equal(formatDecimal(d("0.004"), 2), "0.00");
  assert.equal(formatDecimal(d("12"), 0), "12");
});

test("prints a plain string with no exponent and no trailing zeros", () => {
  assert.equal(toPlainString(d("1.88e-06")), "0.00000188");
  assert.equal(toPlainString(d("18.700")), "18.7");
  assert.equal(toPlainString(d("1e+3")), "1000");
  assert.equal(toPlainString(d("0")), "0");
});

test("rounds up or down to a scale, exactly, never through float arithmetic", () => {
  assert.equal(toPlainString(roundToScale(d("100.00000000023"), 2, "up")), "100.01");
  assert.equal(toPlainString(roundToScale(d("0.187"), 2, "down")), "0.18");
  assert.equal(toPlainString(roundToScale(d("0.004"), 2, "down")), "0");
  assert.equal(toPlainString(roundToScale(d("0.004"), 2, "up")), "0.01");
  assert.equal(toPlainString(roundToScale(d("18.7"), 2, "up")), "18.7", "already within the scale: unchanged");
  assert.equal(toPlainString(roundToScale(d("18.7"), 2, "down")), "18.7");
  assert.deepEqual(roundToScale(d("5"), 2, "up"), { units: 500n, scale: 2 });
});
