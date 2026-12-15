import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkCalculator,
  equivalentText,
  priceKey,
  takeBudget,
  takeGuestCount,
  takeMinimum,
  type CalculatorContext,
  type CalculatorFields,
} from "./calculator";
import { PRICE_VIEW, SIZING_VIEW } from "./test-fixtures";

const FIELDS: CalculatorFields = { mode: "tokens", tokens: "10000000", usd: "20", guests: "100", minimum: "1" };
const CONTEXT: CalculatorContext = {
  asset: "DEMO-BONK",
  symbol: "DEMO-BONK",
  decimals: 5,
  usdAllowed: true,
  simulate: false,
};

test("builds the brief's example request from the form", () => {
  const check = checkCalculator(FIELDS, CONTEXT);
  assert.deepEqual(check, {
    mode: "tokens",
    input: { asset: "DEMO-BONK", mode: "tokens", amount: "10000000", guests: 100, minimumUsd: "1", simulate: false },
    amountError: null,
    guestsError: null,
    minimumError: null,
  });
});

test("falls back to exact tokens while USD entry is off, and asks for the simulation when on", () => {
  const check = checkCalculator({ ...FIELDS, mode: "usd" }, { ...CONTEXT, usdAllowed: false, simulate: true });
  assert.equal(check.mode, "tokens");
  assert.equal(check.input?.mode, "tokens");
  assert.equal(check.input?.amount, "10000000");
  assert.equal(check.input?.simulate, true);

  const usd = checkCalculator({ ...FIELDS, mode: "usd" }, CONTEXT);
  assert.equal(usd.input?.mode, "usd");
  assert.equal(usd.input?.amount, "20");
});

test("sends nothing while any field is unusable, and says which", () => {
  const check = checkCalculator({ ...FIELDS, tokens: "1,000", guests: "0", minimum: "abc" }, CONTEXT);
  assert.equal(check.input, null);
  assert.match(check.amountError ?? "", /without commas/);
  assert.match(check.guestsError ?? "", /1 to 100/);
  assert.match(check.minimumError ?? "", /digits/);

  const noMinimum = checkCalculator({ ...FIELDS, minimum: "  " }, CONTEXT);
  assert.equal(noMinimum.input?.minimumUsd, null);
  assert.equal(noMinimum.minimumError, null);
});

test("shows the other unit only for a preview of the same kind of budget", () => {
  assert.equal(equivalentText(SIZING_VIEW, "tokens", "DEMO-BONK"), "≈ $18.70 at this price");
  assert.equal(equivalentText(SIZING_VIEW, "usd", "DEMO-BONK"), null);
  assert.equal(equivalentText(null, "tokens", "DEMO-BONK"), null);

  const usdView = {
    ...SIZING_VIEW,
    preview: { ...SIZING_VIEW.preview, budgetKind: "usd" as const, requestedUsd: "18.7" },
  };
  assert.equal(equivalentText(usdView, "usd", "DEMO-BONK"), "Buys 10,000,000 DEMO-BONK at this price");

  const stale = { ...SIZING_VIEW, preview: { ...SIZING_VIEW.preview, usd: null } };
  assert.equal(equivalentText(stale, "tokens", "DEMO-BONK"), null);
});

test("changes the price key whenever the price behind the preview changes", () => {
  const loaded = { kind: "loaded" as const, price: PRICE_VIEW, requestedAtMs: 0 };
  const key = priceKey(loaded);
  assert.equal(priceKey({ ...loaded, requestedAtMs: 5 }), key);
  assert.notEqual(priceKey({ ...loaded, price: { ...PRICE_VIEW, retrievedAt: "2026-12-14T12:00:15.000Z" } }), key);
  assert.notEqual(priceKey({ ...loaded, price: { ...PRICE_VIEW, simulated: true } }), key);
  assert.notEqual(priceKey({ kind: "loading" }), key);
  assert.notEqual(priceKey({ kind: "failed", code: "price_unavailable", message: "" }), priceKey({ kind: "loading" }));
});

test("taking a suggestion fills the field and says what changed", () => {
  assert.deepEqual(takeGuestCount(FIELDS, 18), {
    fields: { ...FIELDS, guests: "18" },
    notice: "Guest count set to 18.",
  });
  assert.deepEqual(takeMinimum(FIELDS, "0.18"), {
    fields: { ...FIELDS, minimum: "0.18" },
    notice: "Minimum per guest set to $0.18.",
  });
});

test("a budget suggestion keeps the unit in use, switching to tokens only when USD has no figure", () => {
  const budget = { tokens: "53475935.829", usd: "100.01" };
  assert.deepEqual(takeBudget(FIELDS, "tokens", budget, "DEMO-BONK"), {
    fields: { ...FIELDS, tokens: "53475935.829" },
    notice: "Budget set to 53,475,935.829 DEMO-BONK.",
  });
  const usdFields = { ...FIELDS, mode: "usd" as const };
  assert.deepEqual(takeBudget(usdFields, "usd", budget, "DEMO-BONK"), {
    fields: { ...usdFields, usd: "100.01" },
    notice: "Budget set to $100.01.",
  });
  assert.deepEqual(takeBudget(usdFields, "usd", { ...budget, usd: null }, "DEMO-BONK"), {
    fields: { ...usdFields, mode: "tokens", tokens: "53475935.829" },
    notice: "Budget set to 53,475,935.829 DEMO-BONK. That is over the USD limit, so it is entered in tokens.",
  });
  assert.deepEqual(
    takeBudget(usdFields, "tokens", budget, "DEMO-BONK").fields,
    { ...usdFields, tokens: "53475935.829" },
    "while USD is only paused, the visitor's choice of USD is kept for when it returns",
  );
});

test("the brief's flow: taking the suggested guest count gives a request for 18 guests", () => {
  const taken = takeGuestCount(FIELDS, 18).fields;
  assert.equal(checkCalculator(taken, CONTEXT).input?.guests, 18);
});
