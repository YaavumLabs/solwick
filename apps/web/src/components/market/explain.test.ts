import assert from "node:assert/strict";
import { test } from "node:test";
import type { SizingPreview } from "../../lib/market/sizing";
import { limitText, sizingFormula, sourceText, staleReasonText } from "./explain";
import { PRICE_VIEW, SIZING_VIEW } from "./test-fixtures";

test("the formula for the brief's example uses its real numbers, step by step", () => {
  assert.deepEqual(sizingFormula(SIZING_VIEW.preview, "DEMO-BONK"), [
    { label: "Budget", expression: "10,000,000 DEMO-BONK × 10^5", result: "1,000,000,000,000 base units" },
    {
      label: "Each guest's share",
      expression: "floor(1,000,000,000,000 ÷ 100)",
      result: "10,000,000,000 base units = 100,000 DEMO-BONK",
    },
    { label: "Left with you", expression: "1,000,000,000,000 − 10,000,000,000 × 100", result: "0 base units" },
    { label: "Each share's value", expression: "100,000 × $0.00000187", result: "$0.187" },
    {
      label: "Units for the $1.00 minimum",
      expression: "ceil($1.00 × 10^5 ÷ $0.00000187)",
      result: "53,475,935,829 base units",
    },
    { label: "Gifts the budget covers", expression: "min(floor(1,000,000,000,000 ÷ 53,475,935,829), 100)", result: "18" },
  ]);
});

test("a USD budget shows how dollars became whole units, rounded down", () => {
  const preview: SizingPreview = {
    ...SIZING_VIEW.preview,
    budgetKind: "usd",
    requestedUsd: "5",
    totalUnits: "267379679144",
    totalTokens: "2673796.79144",
  };
  const [budget] = sizingFormula(preview, "DEMO-BONK");
  assert.deepEqual(budget, {
    label: "Budget",
    expression: "floor($5.00 × 10^5 ÷ $0.00000187)",
    result: "267,379,679,144 base units = 2,673,796.79144 DEMO-BONK",
  });
});

test("without a fresh price, only the exact token split is explained", () => {
  const preview: SizingPreview = { ...SIZING_VIEW.preview, priceStatus: "stale", usd: null, actions: [], message: null, suggestions: null };
  const lines = sizingFormula(preview, "DEMO-BONK");
  assert.deepEqual(
    lines.map((line) => line.label),
    ["Budget", "Each guest's share", "Left with you"],
  );
});

test("describes where the price came from", () => {
  assert.equal(sourceText(PRICE_VIEW), "CoinGecko simple price, by coin ID bonk");
  assert.equal(
    sourceText({ ...PRICE_VIEW, source: "onchain" }),
    "CoinGecko onchain DEX price, by mainnet mint DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  );
});

test("explains each stale reason in plain words, with the real limits", () => {
  assert.equal(staleReasonText("retrieval_too_old", PRICE_VIEW), "We fetched it more than 60 s ago.");
  assert.equal(staleReasonText("source_too_old", PRICE_VIEW), "CoinGecko's own time for it is more than 5 min old.");
  assert.equal(staleReasonText("source_time_missing", PRICE_VIEW), "CoinGecko sent no time for it.");
  assert.equal(staleReasonText("retrieval_in_future", PRICE_VIEW), "A time on it is ahead of the server clock.");
  assert.equal(staleReasonText("simulated", PRICE_VIEW), "Simulated for this demo. The real price is unchanged.");
  assert.equal(staleReasonText("something_new", PRICE_VIEW), "It did not pass the freshness check.");
});

test("prints a freshness limit in seconds or whole minutes", () => {
  assert.equal(limitText(60), "60 s");
  assert.equal(limitText(300), "5 min");
  assert.equal(limitText(90), "90 s");
});
