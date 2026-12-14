import assert from "node:assert/strict";
import { test } from "node:test";
import { handlePriceRequest, handleSizingRequest, type HandlerDeps } from "../../lib/market/handlers";
import type { MarketDataService, PriceObservation } from "../../lib/market/service";
import { BONK_MINT, BRIEF_BONK_PRICE, TEST_ASSETS, d } from "../../lib/market/test-support";
import { PRICE_VIEW, SERVED_AT_MS, SIZING_VIEW } from "./test-fixtures";

const OBSERVATION: PriceObservation = {
  asset: "DEMO-BONK",
  coingeckoId: "bonk",
  referenceMint: BONK_MINT,
  source: "simple",
  priceUsd: d(BRIEF_BONK_PRICE),
  sourceTimeMs: SERVED_AT_MS - 60_000,
  retrievedAtMs: SERVED_AT_MS - 5_000,
  volume24hUsd: null,
  totalReserveUsd: null,
};

const service: MarketDataService = {
  async getObservation() {
    return OBSERVATION;
  },
  async getObservations() {
    throw new Error("not used");
  },
};
const deps: HandlerDeps = { service, assets: TEST_ASSETS, now: () => SERVED_AT_MS };

test("the price fixture is exactly what the price handler returns", async () => {
  const result = await handlePriceRequest(new URLSearchParams("asset=DEMO-BONK"), deps);
  assert.ok(result.body.success);
  assert.deepEqual(result.body.data, PRICE_VIEW);
});

test("the sizing fixture is exactly what the sizing handler returns for the brief's example", async () => {
  const body = JSON.stringify({ asset: "DEMO-BONK", budget: { tokens: "10000000" }, guests: 100, minimumUsd: "1" });
  const result = await handleSizingRequest(body, deps);
  assert.ok(result.body.success);
  assert.deepEqual(result.body.data, SIZING_VIEW);
});
