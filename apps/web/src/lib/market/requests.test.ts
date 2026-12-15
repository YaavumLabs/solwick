import assert from "node:assert/strict";
import { test } from "node:test";
import { toPlainString } from "./decimal";
import { parsePriceQuery, parseSizingRequest } from "./requests";
import { TEN_MILLION_BONK, TEST_ASSETS } from "./test-support";

test("accepts a token budget for a sendable asset", () => {
  const result = parseSizingRequest({ asset: "DEMO-BONK", budget: { tokens: "10000000" }, guests: 100 }, TEST_ASSETS);
  assert.ok(result.ok);
  assert.equal(result.value.asset.symbol, "DEMO-BONK");
  assert.deepEqual(result.value.budget, { kind: "tokens", units: TEN_MILLION_BONK });
  assert.equal(result.value.guestCount, 100);
  assert.equal(result.value.minimumUsd, null);
});

test("accepts a USD budget and a USD minimum", () => {
  const result = parseSizingRequest(
    { asset: "demo-bonk", budget: { usd: "18.70" }, guests: 4, minimumUsd: "1" },
    TEST_ASSETS,
  );
  assert.ok(result.ok);
  assert.equal(result.value.budget.kind, "usd");
  assert.equal(result.value.budget.kind === "usd" && toPlainString(result.value.budget.amountUsd), "18.7");
  assert.equal(result.value.minimumUsd && toPlainString(result.value.minimumUsd), "1");
});

test("rejects malformed sizing requests with a reason", () => {
  const bad: unknown[] = [
    null,
    "DEMO-BONK",
    [],
    { budget: { tokens: "1" }, guests: 1 },
    { asset: "BONK", budget: { tokens: "1" }, guests: 1 },
    { asset: "SOL", budget: { tokens: "1" }, guests: 1 },
    { asset: "DEMO-BONK", budget: { tokens: "1", usd: "1" }, guests: 1 },
    { asset: "DEMO-BONK", budget: {}, guests: 1 },
    { asset: "DEMO-BONK", budget: { tokens: 5 }, guests: 1 },
    { asset: "DEMO-BONK", budget: { tokens: "0" }, guests: 1 },
    { asset: "DEMO-BONK", budget: { tokens: "0.000001" }, guests: 1 },
    { asset: "DEMO-BONK", budget: { usd: "1e3" }, guests: 1 },
    { asset: "DEMO-BONK", budget: { usd: "0" }, guests: 1 },
    { asset: "DEMO-BONK", budget: { usd: "1000000.01" }, guests: 1 },
    { asset: "DEMO-BONK", budget: { usd: "-5" }, guests: 1 },
    { asset: "DEMO-BONK", budget: { tokens: "1" }, guests: 0 },
    { asset: "DEMO-BONK", budget: { tokens: "1" }, guests: 101 },
    { asset: "DEMO-BONK", budget: { tokens: "1" }, guests: 2.5 },
    { asset: "DEMO-BONK", budget: { tokens: "1" }, guests: "4" },
    { asset: "DEMO-BONK", budget: { tokens: "1" }, guests: 4, minimumUsd: "0" },
    { asset: "DEMO-BONK", budget: { tokens: "1" }, guests: 4, minimumUsd: 1 },
  ];
  for (const body of bad) {
    const result = parseSizingRequest(body, TEST_ASSETS);
    assert.equal(result.ok, false, JSON.stringify(body));
    assert.ok(!result.ok && result.message.length > 0);
  }
});

test("an explicit null minimum means no minimum", () => {
  const result = parseSizingRequest(
    { asset: "DEMO-BONK", budget: { tokens: "1" }, guests: 1, minimumUsd: null },
    TEST_ASSETS,
  );
  assert.ok(result.ok);
  assert.equal(result.value.minimumUsd, null);
});

test("reads the price query: any reviewed asset, and nothing a visitor could use to force a refetch", () => {
  const plain = parsePriceQuery(new URLSearchParams("asset=SOL"), TEST_ASSETS);
  assert.ok(plain.ok);
  assert.deepEqual(Object.keys(plain.value), ["asset"]);
  assert.equal(plain.value.asset.symbol, "SOL");

  for (const query of ["", "asset=", "asset=bitcoin", `asset=${"S".repeat(33)}`]) {
    assert.equal(parsePriceQuery(new URLSearchParams(query), TEST_ASSETS).ok, false, query);
  }
});
