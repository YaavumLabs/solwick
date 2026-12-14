import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_TOKEN_UNITS, formatTokenAmount, parseTokenAmount } from "./amount";

describe("parseTokenAmount", () => {
  it("turns a plain decimal into exact base units", () => {
    assert.equal(parseTokenAmount("10000000", 5), 1_000_000_000_000n);
    assert.equal(parseTokenAmount("1.5", 5), 150_000n);
    assert.equal(parseTokenAmount("0.00001", 5), 1n);
    assert.equal(parseTokenAmount("7", 0), 7n);
  });

  it("refuses more precision than the token allows, signs, exponents and junk", () => {
    for (const text of ["0.000001", "-1", "+1", "1e5", "1,000", " 1", "1.", ".5", "", "abc", "1.2.3"]) {
      assert.equal(parseTokenAmount(text, 5), null, `for ${JSON.stringify(text)}`);
    }
  });

  it("refuses an amount a token account cannot hold", () => {
    assert.equal(parseTokenAmount(MAX_TOKEN_UNITS.toString(), 0), MAX_TOKEN_UNITS);
    assert.equal(parseTokenAmount((MAX_TOKEN_UNITS + 1n).toString(), 0), null);
    assert.equal(parseTokenAmount("9".repeat(41), 0), null);
  });

  it("refuses impossible decimals", () => {
    assert.throws(() => parseTokenAmount("1", -1), RangeError);
    assert.throws(() => parseTokenAmount("1", 19), RangeError);
  });
});

describe("formatTokenAmount", () => {
  it("prints base units as a plain decimal without trailing zeros", () => {
    assert.equal(formatTokenAmount(1_000_000_000_000n, 5), "10000000");
    assert.equal(formatTokenAmount(150_000n, 5), "1.5");
    assert.equal(formatTokenAmount(1n, 5), "0.00001");
    assert.equal(formatTokenAmount(0n, 5), "0");
    assert.equal(formatTokenAmount(42n, 0), "42");
  });
});
