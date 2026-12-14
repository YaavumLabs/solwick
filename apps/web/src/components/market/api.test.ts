import assert from "node:assert/strict";
import { test } from "node:test";
import { priceUrl, readEnvelope, requestPrice, requestSizing, sizingRequestBody, type SizingInput } from "./api";
import { PRICE_VIEW, SIZING_VIEW } from "./test-fixtures";

const INPUT: SizingInput = {
  asset: "DEMO-BONK",
  mode: "tokens",
  amount: "10000000",
  guests: 100,
  minimumUsd: "1",
  simulate: false,
};

function respond(body: unknown, status = 200): typeof fetch {
  return async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("builds the sizing body the API expects, amounts as strings", () => {
  assert.deepEqual(JSON.parse(sizingRequestBody(INPUT)), {
    asset: "DEMO-BONK",
    budget: { tokens: "10000000" },
    guests: 100,
    minimumUsd: "1",
  });
  assert.deepEqual(JSON.parse(sizingRequestBody({ ...INPUT, mode: "usd", amount: "20", minimumUsd: null, simulate: true })), {
    asset: "DEMO-BONK",
    budget: { usd: "20" },
    guests: 100,
    simulate: "stale",
  });
});

test("builds the price URL, adding simulate only when asked", () => {
  assert.equal(priceUrl("DEMO-BONK", false), "/api/market/price?asset=DEMO-BONK");
  assert.equal(priceUrl("DEMO-BONK", true), "/api/market/price?asset=DEMO-BONK&simulate=stale");
  assert.equal(priceUrl("A&B", false), "/api/market/price?asset=A%26B");
});

test("reads a success envelope only when its data has the expected shape", () => {
  const ok = readEnvelope({ success: true, data: PRICE_VIEW, error: null }, "price");
  assert.deepEqual(ok, { ok: true, data: PRICE_VIEW });

  const wrongShape = readEnvelope({ success: true, data: { priceUsd: 1 }, error: null }, "price");
  assert.equal(wrongShape.ok ? null : wrongShape.code, "bad_response");
});

test("passes the server's error code and message through", () => {
  const result = readEnvelope(
    { success: false, data: null, error: { code: "price_unavailable", message: "No CoinGecko price." } },
    "price",
  );
  assert.deepEqual(result, { ok: false, code: "price_unavailable", message: "No CoinGecko price." });
});

test("treats anything else as a bad response, never trusting its fields", () => {
  for (const body of [null, "text", [], { success: "yes" }, { success: false, error: { code: 1 } }]) {
    const result = readEnvelope(body, "sizing");
    assert.equal(result.ok ? null : result.code, "bad_response", JSON.stringify(body));
  }
});

test("requests a price and reads the envelope, whatever the HTTP status", async () => {
  const fresh = await requestPrice("DEMO-BONK", { fetcher: respond({ success: true, data: PRICE_VIEW, error: null }) });
  assert.ok(fresh.ok);
  assert.equal(fresh.data.priceUsd, "0.00000187");

  const missing = await requestPrice("DEMO-BONK", {
    fetcher: respond({ success: false, data: null, error: { code: "price_unavailable", message: "None." } }, 503),
  });
  assert.equal(missing.ok ? null : missing.code, "price_unavailable");
});

test("requests a sizing preview with a POST of the built body", async () => {
  let seen: { url: string; init: RequestInit | undefined } | null = null;
  const fetcher: typeof fetch = async (url, init) => {
    seen = { url: String(url), init };
    return new Response(JSON.stringify({ success: true, data: SIZING_VIEW, error: null }));
  };
  const result = await requestSizing(INPUT, { fetcher });
  assert.ok(result.ok);
  assert.equal(result.data.preview.usd?.coveredGuestCeiling, 18);
  assert.ok(seen);
  const request = seen as { url: string; init: RequestInit | undefined };
  assert.equal(request.url, "/api/market/sizing");
  assert.equal(request.init?.method, "POST");
  assert.equal(request.init?.body, sizingRequestBody(INPUT));
});

test("a network failure, a non-JSON body and a cancelled request each get their own code", async () => {
  const down = await requestPrice("DEMO-BONK", {
    fetcher: async () => {
      throw new TypeError("fetch failed");
    },
  });
  assert.equal(down.ok ? null : down.code, "network");

  const html = await requestPrice("DEMO-BONK", { fetcher: async () => new Response("<html>", { status: 502 }) });
  assert.equal(html.ok ? null : html.code, "bad_response");

  const controller = new AbortController();
  controller.abort();
  const cancelled = await requestPrice("DEMO-BONK", {
    signal: controller.signal,
    fetcher: async (_url, init) => {
      init?.signal?.throwIfAborted();
      throw new Error("unreachable");
    },
  });
  assert.equal(cancelled.ok ? null : cancelled.code, "aborted");
});
