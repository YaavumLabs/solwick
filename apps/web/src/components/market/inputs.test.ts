import assert from "node:assert/strict";
import { test } from "node:test";
import { checkGuests, checkMinimum, checkTokenAmount, checkUsdAmount } from "./inputs";

const message = (result: { ok: boolean; message?: string }): string => (result.ok ? "" : (result.message ?? ""));

test("an exact token amount is plain digits with at most the token's decimals", () => {
  assert.deepEqual(checkTokenAmount("10000000", 5, "DEMO-BONK"), { ok: true, value: "10000000" });
  assert.deepEqual(checkTokenAmount(" 1.5 ", 5, "DEMO-BONK"), { ok: true, value: "1.5" }, "surrounding space is ignored");
  assert.deepEqual(checkTokenAmount("0.00001", 5, "DEMO-BONK"), { ok: true, value: "0.00001" });

  assert.match(message(checkTokenAmount("", 5, "DEMO-BONK")), /enter an amount/i);
  assert.match(message(checkTokenAmount("1.123456", 5, "DEMO-BONK")), /5 decimal places/);
  assert.match(message(checkTokenAmount("0", 5, "DEMO-BONK")), /greater than zero/i);
  assert.match(message(checkTokenAmount("0.00000", 5, "DEMO-BONK")), /greater than zero/i);
  // A comma could be a thousands separator or a decimal point, so it is refused rather than guessed.
  assert.match(message(checkTokenAmount("1,000", 5, "DEMO-BONK")), /without commas/i);
  assert.match(message(checkTokenAmount("-5", 5, "DEMO-BONK")), /digits/i);
  assert.match(message(checkTokenAmount("1e6", 5, "DEMO-BONK")), /digits/i);
  assert.match(message(checkTokenAmount("1".repeat(41), 5, "DEMO-BONK")), /too long/i);
});

test("a dollar amount has at most two decimals and stays within the cap", () => {
  assert.deepEqual(checkUsdAmount("20"), { ok: true, value: "20" });
  assert.deepEqual(checkUsdAmount("100.01"), { ok: true, value: "100.01" });
  assert.deepEqual(checkUsdAmount("1000000"), { ok: true, value: "1000000" });

  assert.match(message(checkUsdAmount("")), /enter an amount/i);
  assert.match(message(checkUsdAmount("20.555")), /cents/i);
  assert.match(message(checkUsdAmount("0")), /greater than zero/i);
  assert.match(message(checkUsdAmount("0.00")), /greater than zero/i);
  assert.match(message(checkUsdAmount("1000000.01")), /\$1,000,000/);
  assert.match(message(checkUsdAmount("99999999")), /\$1,000,000/);
  assert.match(message(checkUsdAmount("$5")), /digits/i);
});

test("the guest count is a whole number from 1 to 100", () => {
  assert.deepEqual(checkGuests("100"), { ok: true, value: 100 });
  assert.deepEqual(checkGuests(" 18 "), { ok: true, value: 18 });
  for (const bad of ["", "0", "101", "1.5", "-3", "abc", "1e2"]) {
    assert.match(message(checkGuests(bad)), /1 to 100/, bad);
  }
});

test("the minimum is optional; when given it is a dollar amount", () => {
  assert.deepEqual(checkMinimum(""), { ok: true, value: null });
  assert.deepEqual(checkMinimum("   "), { ok: true, value: null });
  assert.deepEqual(checkMinimum("1"), { ok: true, value: "1" });
  assert.match(message(checkMinimum("0")), /greater than zero/i);
});
