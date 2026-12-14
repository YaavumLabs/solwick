import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BODY_BYTES, handlePriceRequest, handleSizingRequest, readBodyText, type HandlerDeps } from "./handlers";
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
  volume24hUsd: d("123.4"),
  totalReserveUsd: null,
};
const STALE_OBSERVATION: PriceObservation = { ...OBSERVATION, retrievedAtMs: NOW - 120_000 };
const UNAVAILABLE = new PriceUnavailableError("DEMO-BONK", "rate_limited");

interface Seen {
  symbol: string;
  maxAgeMs: number | undefined;
}

function deps(result: PriceObservation | PriceUnavailableError, seen: Seen[] = []): HandlerDeps {
  const service: MarketDataService = {
    async getObservation(symbol, options) {
      seen.push({ symbol, maxAgeMs: options?.maxAgeMs });
      if (result instanceof PriceUnavailableError) throw result;
      return result;
    },
    async getObservations() {
      throw new Error("not used by the handlers");
    },
  };
  return { service, assets: TEST_ASSETS, now: () => NOW };
}

const sizingBody = (fields: Record<string, unknown>): string =>
  JSON.stringify({ asset: "DEMO-BONK", budget: { tokens: "10000000" }, guests: 100, minimumUsd: "1", ...fields });

test("price: returns the observation, its freshness and the CoinGecko attribution", async () => {
  const result = await handlePriceRequest(new URLSearchParams("asset=DEMO-BONK"), deps(OBSERVATION));

  assert.equal(result.status, 200);
  assert.ok(result.body.success);
  const { data } = result.body;
  assert.equal(data.asset, "DEMO-BONK");
  assert.equal(data.priceUsd, "0.00000187");
  assert.equal(data.sourceTime, new Date(NOW - 60_000).toISOString());
  assert.equal(data.retrievedAt, new Date(NOW - 5_000).toISOString());
  assert.equal(data.volume24hUsd, "123.4");
  assert.equal(data.totalReserveUsd, null);
  assert.equal(data.freshness.fresh, true);
  assert.equal(data.freshness.maxRetrievalAgeSeconds, 60);
  assert.equal(data.reference.isTestToken, true);
  assert.equal(data.reference.mainnetMint, BONK_MINT);
  assert.equal(data.attribution.text, "Powered by CoinGecko API");
});

test("price: a stale observation is still returned, marked not fresh", async () => {
  const result = await handlePriceRequest(new URLSearchParams("asset=DEMO-BONK"), deps(STALE_OBSERVATION));
  assert.ok(result.body.success);
  assert.deepEqual(result.body.data.freshness.reasons, ["retrieval_too_old"]);
  assert.equal(result.body.data.freshness.fresh, false);
});

test("price: a visitor cannot force a refetch, so the cache protects CoinGecko's rate limit", async () => {
  const seen: Seen[] = [];
  await handlePriceRequest(new URLSearchParams("asset=DEMO-BONK&refresh=1"), deps(OBSERVATION, seen));
  await handlePriceRequest(new URLSearchParams("asset=DEMO-BONK"), deps(OBSERVATION, seen));
  assert.deepEqual(seen, [
    { symbol: "DEMO-BONK", maxAgeMs: undefined },
    { symbol: "DEMO-BONK", maxAgeMs: undefined },
  ]);
});

test("price: an invalid query is refused before the service is asked", async () => {
  const seen: Seen[] = [];
  const result = await handlePriceRequest(new URLSearchParams("asset=bitcoin"), deps(OBSERVATION, seen));
  assert.equal(result.status, 400);
  assert.equal(result.body.success ? null : result.body.error.code, "invalid_request");
  assert.equal(seen.length, 0);
});

test("price: no reading at all is a 503 that says exact amounts still work", async () => {
  const result = await handlePriceRequest(new URLSearchParams("asset=DEMO-BONK"), deps(UNAVAILABLE));
  assert.equal(result.status, 503);
  assert.ok(!result.body.success);
  assert.equal(result.body.error.code, "price_unavailable");
  assert.match(result.body.error.message, /exact token amounts still work/i);
});

test("sizing: previews the brief's group example with the price it used", async () => {
  const result = await handleSizingRequest(sizingBody({}), deps(OBSERVATION));

  assert.equal(result.status, 200);
  assert.ok(result.body.success);
  assert.equal(result.body.data.preview.usd?.coveredGuestCeiling, 18);
  assert.equal(result.body.data.preview.guestCount, 100);
  assert.equal(result.body.data.price?.priceUsd, "0.00000187");
  assert.equal(result.body.data.price?.attribution.text, "Powered by CoinGecko API");
});

test("sizing: refuses bodies that are not JSON, too large, or invalid", async () => {
  const cases: Array<[body: string, status: number, code: string]> = [
    ["{not json", 400, "invalid_json"],
    [`{"pad":"${"x".repeat(MAX_BODY_BYTES)}"}`, 413, "body_too_large"],
    [sizingBody({ guests: 0 }), 400, "invalid_request"],
  ];
  for (const [body, status, code] of cases) {
    const result = await handleSizingRequest(body, deps(OBSERVATION));
    assert.equal(result.status, status, code);
    assert.equal(result.body.success ? null : result.body.error.code, code);
  }
});

test("sizing: a USD budget needs a fresh price, and the error says whether it is stale or missing", async () => {
  const cases: Array<[PriceObservation | PriceUnavailableError, string]> = [
    [UNAVAILABLE, "price_unavailable"],
    [STALE_OBSERVATION, "price_stale"],
  ];
  for (const [result, code] of cases) {
    const response = await handleSizingRequest(sizingBody({ budget: { usd: "5" } }), deps(result));
    assert.equal(response.status, 503, code);
    assert.equal(response.body.success ? null : response.body.error.code, code);
    assert.match(response.body.success ? "" : response.body.error.message, /exact token amounts still work/i);
  }
});

test("sizing: an exact token budget still splits when no price is available", async () => {
  const result = await handleSizingRequest(sizingBody({}), deps(UNAVAILABLE));
  assert.equal(result.status, 200);
  assert.ok(result.body.success);
  assert.equal(result.body.data.preview.priceStatus, "unavailable");
  assert.equal(result.body.data.preview.usd, null);
  assert.equal(result.body.data.price, null);
});

test("sizing: a body the route did not read because it was too large is a 413", async () => {
  const result = await handleSizingRequest(null, deps(OBSERVATION));
  assert.equal(result.status, 413);
});

test("reads a request body up to the limit, multi-byte text included", async () => {
  const post = (body: BodyInit, headers: Record<string, string> = {}): Request =>
    new Request("http://localhost/api/market/sizing", { method: "POST", body, headers });

  assert.equal(await readBodyText(post("ünïcödé"), 64), "ünïcödé");
  assert.equal(await readBodyText(post("x".repeat(65)), 64), null);
  assert.equal(await readBodyText(post("{}", { "content-length": "100000" }), 64), null);

  const streamed = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < 10; i++) controller.enqueue(new Uint8Array(10));
      controller.close();
    },
  });
  const chunked = new Request("http://localhost/x", { method: "POST", body: streamed, duplex: "half" } as RequestInit);
  assert.equal(await readBodyText(chunked, 64), null, "a stream without content-length is capped while reading");
});

test("sizing: a share smaller than one base unit is a 422", async () => {
  const result = await handleSizingRequest(sizingBody({ budget: { tokens: "0.00003" }, guests: 4 }), deps(OBSERVATION));
  assert.equal(result.status, 422);
  assert.equal(result.body.success ? null : result.body.error.code, "share_too_small");
});
