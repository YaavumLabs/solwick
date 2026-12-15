import assert from "node:assert/strict";
import { test } from "node:test";
import { createDropMarket } from "./drop-market";
import type { HandlerDeps } from "./handlers";
import { PriceUnavailableError, type MarketDataService, type PriceObservation } from "./service";
import { BONK_MINT, BRIEF_BONK_PRICE, NOW, TEST_ASSETS, d } from "./test-support";

const OBSERVATION: PriceObservation = {
  asset: "DEMO-BONK",
  coingeckoId: "bonk",
  referenceMint: BONK_MINT,
  source: "simple",
  priceUsd: d(BRIEF_BONK_PRICE),
  sourceTimeMs: NOW - 60_000,
  retrievedAtMs: NOW - 5_000,
  volume24hUsd: null,
  totalReserveUsd: null,
};

function deps(result: PriceObservation | Error, extra: Partial<HandlerDeps> = {}): HandlerDeps {
  const service: MarketDataService = {
    async getObservation() {
      if (result instanceof Error) throw result;
      return result;
    },
    async getObservations() {
      throw new Error("not used");
    },
  };
  return { service, assets: TEST_ASSETS, now: () => NOW, onError: () => {}, ...extra };
}

test("reads the same price view the market API serves, with its freshness judged", async () => {
  const view = await createDropMarket(() => deps(OBSERVATION)).price("DEMO-BONK", { simulate: false });
  assert.equal(view?.priceUsd, "0.00000187");
  assert.equal(view?.freshness.fresh, true);
  assert.equal(view?.attribution.text, "Powered by CoinGecko API");
});

test("simulates a stale price only while the server's demo controls are on", async () => {
  const off = await createDropMarket(() => deps(OBSERVATION)).price("DEMO-BONK", { simulate: true });
  assert.equal(off?.freshness.fresh, true, "ignored without MARKET_DEMO_CONTROLS=1");
  const on = await createDropMarket(() => deps(OBSERVATION, { demoControls: true })).price("DEMO-BONK", { simulate: true });
  assert.equal(on?.freshness.fresh, false);
  assert.equal(on?.simulated, true);
});

test("gives null when there is no price, the token is not priced, or the service fails", async () => {
  const market = (result: PriceObservation | Error) => createDropMarket(() => deps(result));
  assert.equal(await market(new PriceUnavailableError("DEMO-BONK", "upstream")).price("DEMO-BONK", { simulate: false }), null);
  assert.equal(await market(OBSERVATION).price("NOT-PRICED", { simulate: false }), null);
  assert.equal(await market(new Error("boom")).price("DEMO-BONK", { simulate: false }), null);
});
