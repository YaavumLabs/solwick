import assert from "node:assert/strict";
import { test } from "node:test";
import type { PriceView } from "../../lib/market/handlers";
import { describePrice, effectiveMode, type PriceState } from "./price-status";
import { PRICE_VIEW } from "./test-fixtures";

const REQUESTED_AT = 1_000_000;
const loaded = (price = PRICE_VIEW): PriceState => ({ kind: "loaded", price, requestedAtMs: REQUESTED_AT });

test("while loading, USD entry waits for a price", () => {
  const description = describePrice({ kind: "loading" }, REQUESTED_AT);
  assert.equal(description.status, "loading");
  assert.equal(description.usdAllowed, false);
  assert.equal(description.message, null);
});

test("a fresh price allows USD entry and ages by the server's clock, not the visitor's", () => {
  const atReceipt = describePrice(loaded(), REQUESTED_AT);
  assert.equal(atReceipt.status, "fresh");
  assert.equal(atReceipt.label, "Fresh");
  assert.equal(atReceipt.usdAllowed, true);
  assert.equal(atReceipt.sourceAgeMs, 60_000, "served 60 s after CoinGecko's time");
  assert.equal(atReceipt.retrievalAgeMs, 5_000);

  const later = describePrice(loaded(), REQUESTED_AT + 10_000);
  assert.equal(later.sourceAgeMs, 70_000);
  assert.equal(later.retrievalAgeMs, 15_000);
});

test("a price left on screen past the freshness limit stops USD entry until it is refreshed", () => {
  const description = describePrice(loaded(), REQUESTED_AT + 56_000);
  assert.equal(description.status, "expired");
  assert.equal(description.label, "Refresh needed");
  assert.equal(description.usdAllowed, false);
  assert.match(description.message ?? "", /refresh/i);
  assert.match(description.message ?? "", /exact token amounts still work/i);
});

test("a price with a time that cannot be read is never treated as fresh", () => {
  const broken: Partial<PriceView>[] = [{ servedAt: "soon" }, { retrievedAt: "" }, { sourceTime: "yesterday" }];
  for (const change of broken) {
    const description = describePrice(loaded({ ...PRICE_VIEW, ...change }), REQUESTED_AT);
    assert.equal(description.status, "expired", JSON.stringify(change));
    assert.equal(description.usdAllowed, false);
    assert.ok(description.sourceAgeMs === null || description.retrievalAgeMs === null, "the unreadable age is missing");
    assert.match(description.message ?? "", /exact token amounts still work/i);
  }
});

test("a price the server calls stale shows the server's message and stops USD entry", () => {
  const stale: PriceView = {
    ...PRICE_VIEW,
    freshness: { ...PRICE_VIEW.freshness, fresh: false, reasons: ["retrieval_too_old"], message: "Server says stale." },
  };
  const description = describePrice(loaded(stale), REQUESTED_AT);
  assert.equal(description.status, "stale");
  assert.equal(description.label, "Stale");
  assert.equal(description.usdAllowed, false);
  assert.equal(description.message, "Server says stale.");
  assert.equal(description.simulated, false);
});

test("a simulated stale price says it is simulated", () => {
  const simulated: PriceView = {
    ...PRICE_VIEW,
    simulated: true,
    freshness: { ...PRICE_VIEW.freshness, fresh: false, reasons: ["simulated"], message: "Simulated stale price." },
  };
  const description = describePrice(loaded(simulated), REQUESTED_AT);
  assert.equal(description.status, "stale");
  assert.equal(description.label, "Stale (simulated)");
  assert.equal(description.simulated, true);
});

test("no price shows the server's message; other failures show theirs", () => {
  const unavailable = describePrice({ kind: "failed", code: "price_unavailable", message: "No price." }, 0);
  assert.equal(unavailable.status, "unavailable");
  assert.equal(unavailable.label, "Unavailable");
  assert.equal(unavailable.message, "No price.");
  assert.equal(unavailable.usdAllowed, false);

  const network = describePrice({ kind: "failed", code: "network", message: "Offline." }, 0);
  assert.equal(network.status, "error");
  assert.equal(network.message, "Offline.");
  assert.equal(network.usdAllowed, false);
});

test("USD mode falls back to exact tokens whenever USD entry is not allowed", () => {
  assert.equal(effectiveMode("usd", true), "usd");
  assert.equal(effectiveMode("usd", false), "tokens");
  assert.equal(effectiveMode("tokens", true), "tokens");
  assert.equal(effectiveMode("tokens", false), "tokens");
});
