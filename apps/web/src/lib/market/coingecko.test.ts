import assert from "node:assert/strict";
import { test } from "node:test";
import { CoinGeckoError, fetchOnchainPrices, fetchSimplePrices, type FetchLike } from "./coingecko";
import { toPlainString } from "./decimal";
import { BONK_MINT, jsonResponse, onchainPriceBody, simplePriceBody } from "./test-support";

interface Call {
  url: URL;
  headers: Headers;
  init: RequestInit;
}

function recordingFetch(respond: () => Response | Promise<Response>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url: new URL(url), headers: new Headers(init.headers), init });
    return respond();
  };
  return { fetch, calls };
}

function rejectsWith(kind: CoinGeckoError["kind"]): (error: unknown) => boolean {
  return (error) => {
    assert.ok(error instanceof CoinGeckoError, `expected a CoinGeckoError, got ${String(error)}`);
    assert.equal(error.kind, kind);
    return true;
  };
}

const UPDATED_AT = 1_797_255_414;

test("simple price: reads the USD price, update time and volume by reviewed coin ID", async () => {
  const { fetch, calls } = recordingFetch(() => jsonResponse(simplePriceBody({ bonk: 1.88e-6 }, UPDATED_AT)));
  const quote = (await fetchSimplePrices(["bonk"], { fetch, apiKey: null })).get("bonk");

  assert.ok(quote);
  assert.equal(toPlainString(quote.priceUsd), "0.00000188");
  assert.equal(quote.sourceTimeMs, UPDATED_AT * 1000);
  assert.equal(quote.volume24hUsd && toPlainString(quote.volume24hUsd), "1000");
  assert.equal(quote.totalReserveUsd, null);
  assert.equal(quote.source, "simple");

  const [call] = calls;
  assert.equal(`${call.url.origin}${call.url.pathname}`, "https://api.coingecko.com/api/v3/simple/price");
  assert.equal(call.url.searchParams.get("ids"), "bonk");
  assert.equal(call.url.searchParams.get("vs_currencies"), "usd");
  assert.equal(call.url.searchParams.get("include_last_updated_at"), "true");
  assert.equal(call.headers.get("x-cg-demo-api-key"), null);
});

test("simple price: batches several coin IDs into one request", async () => {
  const body = simplePriceBody({ solana: 57.49, "usd-coin": 0.999726 }, UPDATED_AT);
  const { fetch, calls } = recordingFetch(() => jsonResponse(body));
  const quotes = await fetchSimplePrices(["solana", "usd-coin"], { fetch, apiKey: null });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get("ids"), "solana,usd-coin");
  assert.equal(quotes.size, 2);
  assert.equal(toPlainString(quotes.get("usd-coin")?.priceUsd ?? { units: 0n, scale: 0 }), "0.999726");
});

test("sends the Demo key as a header, never in the URL, and never to a redirect target", async () => {
  const { fetch, calls } = recordingFetch(() => jsonResponse(simplePriceBody({ solana: 57.49 }, UPDATED_AT)));
  await fetchSimplePrices(["solana"], { fetch, apiKey: "demo-key-123" });

  assert.equal(calls[0].headers.get("x-cg-demo-api-key"), "demo-key-123");
  assert.equal(calls[0].url.toString().includes("demo-key-123"), false);
  assert.equal(calls[0].init.redirect, "error");
});

test("onchain price: reads the token by mint with volume, reserve and last trade time", async () => {
  const { fetch, calls } = recordingFetch(() => jsonResponse(onchainPriceBody(BONK_MINT, "0.000001883", UPDATED_AT)));
  const quote = (await fetchOnchainPrices([BONK_MINT], { fetch, apiKey: "demo-key" })).get(BONK_MINT);

  assert.ok(quote);
  assert.equal(toPlainString(quote.priceUsd), "0.000001883");
  assert.equal(quote.sourceTimeMs, UPDATED_AT * 1000);
  assert.equal(quote.volume24hUsd && toPlainString(quote.volume24hUsd), "2500000.5");
  assert.equal(quote.totalReserveUsd && toPlainString(quote.totalReserveUsd), "41000000.25");
  assert.equal(quote.source, "onchain");

  const { url } = calls[0];
  assert.equal(url.pathname, `/api/v3/onchain/simple/networks/solana/token_price/${BONK_MINT}`);
  assert.equal(url.searchParams.get("include_24hr_vol"), "true");
  assert.equal(url.searchParams.get("include_total_reserve_in_usd"), "true");
  assert.equal(url.searchParams.get("include_inactive_source"), "false");
});

test("a missing, null or zero price is unavailable, never zero", async () => {
  const simple = recordingFetch(() =>
    jsonResponse({ bonk: { usd: 0, last_updated_at: UPDATED_AT }, solana: { last_updated_at: UPDATED_AT } }),
  );
  assert.equal((await fetchSimplePrices(["bonk", "solana"], { fetch: simple.fetch, apiKey: null })).size, 0);

  const onchain = recordingFetch(() => jsonResponse({ data: { attributes: { token_prices: { [BONK_MINT]: null } } } }));
  assert.equal((await fetchOnchainPrices([BONK_MINT], { fetch: onchain.fetch, apiKey: "k" })).size, 0);
});

test("a missing or malformed timestamp leaves the source time unknown", async () => {
  for (const lastUpdated of [undefined, "soon", -5, 1.5, "9999999999999999"]) {
    const { fetch } = recordingFetch(() => jsonResponse({ bonk: { usd: 1.88e-6, last_updated_at: lastUpdated } }));
    const quote = (await fetchSimplePrices(["bonk"], { fetch, apiKey: null })).get("bonk");
    assert.equal(quote?.sourceTimeMs, null, String(lastUpdated));
  }
});

test("a 429 raises a rate_limited error carrying the Retry-After delay", async () => {
  const { fetch } = recordingFetch(() => jsonResponse({ status: { error_code: 429 } }, 429, { "retry-after": "30" }));
  await assert.rejects(fetchSimplePrices(["bonk"], { fetch, apiKey: null }), (error: unknown) => {
    assert.ok(error instanceof CoinGeckoError);
    assert.equal(error.kind, "rate_limited");
    assert.equal(error.retryAfterMs, 30_000);
    return true;
  });
});

test("maps other failures to typed errors without echoing the key", async () => {
  const cases: Array<[CoinGeckoError["kind"], () => Response | Promise<Response>]> = [
    ["unauthorized", () => jsonResponse({}, 401)],
    ["upstream", () => jsonResponse({}, 500)],
    ["bad_response", () => jsonResponse(["not", "an", "object"])],
    ["bad_response", () => new Response("<html>", { status: 200 })],
    ["network", () => Promise.reject(new TypeError("fetch failed"))],
  ];
  for (const [kind, respond] of cases) {
    const { fetch } = recordingFetch(respond);
    await assert.rejects(fetchSimplePrices(["bonk"], { fetch, apiKey: "secret-key" }), (error: unknown) => {
      rejectsWith(kind)(error);
      assert.equal(String((error as Error).message).includes("secret-key"), false);
      return true;
    });
  }
});

test("refuses identifiers outside the reviewed patterns before any request is made", async () => {
  const { fetch, calls } = recordingFetch(() => jsonResponse({}));
  await assert.rejects(fetchSimplePrices(["bonk&ids=bitcoin"], { fetch, apiKey: null }), RangeError);
  await assert.rejects(fetchOnchainPrices(["not-a-mint"], { fetch, apiKey: "k" }), RangeError);
  assert.equal(calls.length, 0);
});

test("an empty list makes no request", async () => {
  const { fetch, calls } = recordingFetch(() => jsonResponse({}));
  assert.equal((await fetchSimplePrices([], { fetch, apiKey: null })).size, 0);
  assert.equal((await fetchOnchainPrices([], { fetch, apiKey: "k" })).size, 0);
  assert.equal(calls.length, 0);
});
