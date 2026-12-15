import assert from "node:assert/strict";
import { test } from "node:test";
import { toPlainString } from "./decimal";
import {
  BACKOFF_BASE_MS,
  CACHE_TTL_MS,
  MIN_REFRESH_INTERVAL_MS,
  NOT_LISTED_RETRY_MS,
  PriceUnavailableError,
  UnknownAssetError,
  createMarketDataService,
  type MarketDataService,
} from "./service";
import { BONK_MINT, NOW, TEST_ASSETS, jsonResponse, onchainPriceBody, simplePriceBody } from "./test-support";

const SECOND = 1000;
const NOW_SECONDS = NOW / SECOND;

interface Harness {
  service: MarketDataService;
  calls: URL[];
  advance: (ms: number) => void;
}

function harness(respond: (url: URL) => Response | Promise<Response>, apiKey: string | null = null): Harness {
  const clock = { now: NOW };
  const calls: URL[] = [];
  const service = createMarketDataService({
    assets: TEST_ASSETS,
    apiKey,
    now: () => clock.now,
    fetch: async (url) => {
      const parsed = new URL(url);
      calls.push(parsed);
      return respond(parsed);
    },
  });
  return { service, calls, advance: (ms) => (clock.now += ms) };
}

const bonkSimple = (): Response => jsonResponse(simplePriceBody({ bonk: 1.88e-6 }, NOW_SECONDS - 30));

test("uses the keyless simple price endpoint when no Demo key is set", async () => {
  const { service, calls } = harness(bonkSimple);
  const observation = await service.getObservation("DEMO-BONK");

  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, "/api/v3/simple/price");
  assert.equal(calls[0].searchParams.get("ids"), "bonk");
  assert.equal(observation.asset, "DEMO-BONK");
  assert.equal(observation.source, "simple");
  assert.equal(toPlainString(observation.priceUsd), "0.00000188");
  assert.equal(observation.retrievedAtMs, NOW);
  assert.equal(observation.sourceTimeMs, NOW - 30 * SECOND);
  assert.equal(observation.referenceMint, BONK_MINT);
});

test("uses the onchain price by mint when a Demo key is set", async () => {
  const { service, calls } = harness(() => jsonResponse(onchainPriceBody(BONK_MINT, "0.000001883", NOW_SECONDS)), "k");
  const observation = await service.getObservation("DEMO-BONK");

  assert.equal(calls.length, 1);
  assert.match(calls[0].pathname, /\/onchain\/simple\/networks\/solana\/token_price\//);
  assert.equal(observation.source, "onchain");
  assert.equal(toPlainString(observation.priceUsd), "0.000001883");
});

test("falls back to the simple price when the onchain lookup has no price for the mint", async () => {
  const { service, calls } = harness(
    (url) => (url.pathname.includes("/onchain/") ? jsonResponse({ data: { attributes: { token_prices: {} } } }) : bonkSimple()),
    "k",
  );
  const observation = await service.getObservation("DEMO-BONK");

  assert.equal(calls.length, 2);
  assert.equal(observation.source, "simple");
});

test("serves a cached observation inside the cache window and refetches after it", async () => {
  const { service, calls, advance } = harness(bonkSimple);
  await service.getObservation("DEMO-BONK");
  advance(CACHE_TTL_MS - SECOND);
  await service.getObservation("DEMO-BONK");
  assert.equal(calls.length, 1);

  advance(2 * SECOND);
  const refreshed = await service.getObservation("DEMO-BONK");
  assert.equal(calls.length, 2);
  assert.equal(refreshed.retrievedAtMs, NOW + CACHE_TTL_MS + SECOND);
});

test("coalesces simultaneous reads into one upstream request", async () => {
  const { service, calls } = harness(bonkSimple);
  const observations = await Promise.all(Array.from({ length: 5 }, () => service.getObservation("DEMO-BONK")));

  assert.equal(calls.length, 1);
  assert.ok(observations.every((observation) => observation === observations[0]));
});

test("batches SOL and USDC into one simple price request", async () => {
  const { service, calls } = harness(() =>
    jsonResponse(simplePriceBody({ solana: 57.49, "usd-coin": 0.999726 }, NOW_SECONDS)),
  );
  const observations = await service.getObservations(["SOL", "USDC"]);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].searchParams.get("ids"), "solana,usd-coin");
  assert.equal(toPlainString(observations.get("SOL")?.priceUsd ?? { units: 0n, scale: 0 }), "57.49");
  assert.equal(observations.size, 2);
});

test("a refresh before signing bypasses the cache, but never more than once every 10 s", async () => {
  const { service, calls, advance } = harness(bonkSimple);
  await service.getObservation("DEMO-BONK");
  advance(MIN_REFRESH_INTERVAL_MS - SECOND);
  await service.getObservation("DEMO-BONK", { maxAgeMs: 0 });
  assert.equal(calls.length, 1);

  advance(2 * SECOND);
  await service.getObservation("DEMO-BONK", { maxAgeMs: 0 });
  assert.equal(calls.length, 2);
});

test("backs off after a 429 and keeps serving the last observation for the freshness check to judge", async () => {
  const responses: Array<() => Response> = [
    bonkSimple,
    () => jsonResponse({}, 429, { "retry-after": "60" }),
    bonkSimple,
  ];
  const { service, calls, advance } = harness(() => (responses.shift() ?? bonkSimple)());
  const first = await service.getObservation("DEMO-BONK");

  advance(30 * SECOND);
  assert.equal(await service.getObservation("DEMO-BONK"), first, "the cached observation is served on a 429");
  assert.equal(calls.length, 2);

  advance(30 * SECOND);
  assert.equal(await service.getObservation("DEMO-BONK"), first, "no request while cooling down");
  assert.equal(calls.length, 2);

  advance(31 * SECOND);
  const recovered = await service.getObservation("DEMO-BONK");
  assert.equal(calls.length, 3);
  assert.equal(recovered.retrievedAtMs, NOW + 91 * SECOND);
});

test("with nothing cached, a 429 is reported as rate limited and backs off without Retry-After", async () => {
  const { service, calls, advance } = harness(() => jsonResponse({}, 429));
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("rate_limited"));

  advance(BACKOFF_BASE_MS - SECOND);
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("rate_limited"));
  assert.equal(calls.length, 1);

  advance(2 * SECOND);
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("rate_limited"));
  assert.equal(calls.length, 2);
});

test("an upstream failure with nothing cached rejects, and is not retried straight away", async () => {
  const { service, calls } = harness(() => jsonResponse({}, 500));
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("upstream"));
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("upstream"));
  assert.equal(calls.length, 1);
});

test("an upstream failure starts a cooldown and serves the last observation meanwhile", async () => {
  const responses: Array<() => Response> = [bonkSimple, () => jsonResponse({}, 500)];
  const { service, calls, advance } = harness(() => (responses.shift() ?? bonkSimple)());
  const first = await service.getObservation("DEMO-BONK");

  advance(CACHE_TTL_MS + SECOND);
  assert.equal(await service.getObservation("DEMO-BONK"), first, "the cached observation is served on a 500");
  assert.equal(calls.length, 2);

  advance(BACKOFF_BASE_MS - SECOND);
  assert.equal(await service.getObservation("DEMO-BONK"), first, "no request while cooling down");
  assert.equal(calls.length, 2);

  advance(2 * SECOND);
  assert.notEqual(await service.getObservation("DEMO-BONK"), first);
  assert.equal(calls.length, 3);
});

test("a refused Demo key starts a cooldown for every asset", async () => {
  const { service, calls } = harness(() => jsonResponse({}, 401), "bad-key");
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("upstream"));
  assert.equal(calls.length, 2, "the onchain request, then the simple fallback");

  await assert.rejects(service.getObservation("SOL"), isUnavailable("upstream"));
  assert.equal(calls.length, 2);
});

test("a Retry-After of 0 still backs off for the base interval", async () => {
  const { service, calls, advance } = harness(() => jsonResponse({}, 429, { "retry-after": "0" }));
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("rate_limited"));
  advance(BACKOFF_BASE_MS - SECOND);
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("rate_limited"));
  assert.equal(calls.length, 1);
});

test("an asset CoinGecko does not list is reported as not listed, and not asked for again for a while", async () => {
  const { service, calls, advance } = harness(() => jsonResponse({}));
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("not_listed"));

  advance(NOT_LISTED_RETRY_MS - SECOND);
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("not_listed"));
  assert.equal(calls.length, 1);

  advance(2 * SECOND);
  await assert.rejects(service.getObservation("DEMO-BONK"), isUnavailable("not_listed"));
  assert.equal(calls.length, 2);
});

test("an asset that stops being listed keeps its last observation for the freshness check to judge", async () => {
  const responses: Array<() => Response> = [bonkSimple, () => jsonResponse({})];
  const { service, advance } = harness(() => (responses.shift() ?? bonkSimple)());
  const first = await service.getObservation("DEMO-BONK");
  advance(CACHE_TTL_MS + SECOND);
  assert.equal(await service.getObservation("DEMO-BONK"), first);
});

test("refuses an asset that is not in the reviewed registry, without a request", async () => {
  const { service, calls } = harness(bonkSimple);
  await assert.rejects(service.getObservation("BONK"), UnknownAssetError);
  await assert.rejects(service.getObservations(["SOL", "https://evil.example"]), UnknownAssetError);
  assert.equal(calls.length, 0);
});

function isUnavailable(reason: PriceUnavailableError["reason"]): (error: unknown) => boolean {
  return (error) => {
    assert.ok(error instanceof PriceUnavailableError, `expected PriceUnavailableError, got ${String(error)}`);
    assert.equal(error.reason, reason);
    return true;
  };
}
