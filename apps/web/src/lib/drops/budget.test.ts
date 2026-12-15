import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fakeMarket, priceView, stalePriceView } from "../../test-support/market";
import { checkReviewedUnits, quoteBudget, sizingForQuote, splitGift, type BudgetRequest } from "./budget";
import type { DropToken } from "./deps";
import { DropError } from "./errors";

const token: DropToken = {
  symbol: "DEMO-BONK",
  name: "Demo BONK",
  mint: "CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA",
  decimals: 5,
  isTestToken: true,
  tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  marketId: "bonk",
  referenceMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
};

/** $5 at the brief's $0.00000187: floor(5 × 10^5 / 0.00000187) base units. */
const FIVE_DOLLARS_UNITS = 267_379_679_144n;

function usd(amount: string, units: bigint | null = null): BudgetRequest {
  const [whole, fraction = ""] = amount.split(".");
  return { amountMode: "usd", amountUsd: { units: BigInt(whole + fraction), scale: fraction.length }, units };
}
const tokens = (units: bigint): BudgetRequest => ({ amountMode: "tokens", amountUsd: null, units });

const rejectsWith = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: unknown) => error instanceof DropError && error.code === code);

describe("splitGift", () => {
  it("gives every guest floor(total / guests) and leaves the remainder with the sender", () => {
    assert.deepEqual(splitGift(10n, 4), { totalUnits: 10n, guests: 4, shareUnits: 2n, fundedUnits: 8n, remainderUnits: 2n });
    assert.deepEqual(splitGift(12n, 1), { totalUnits: 12n, guests: 1, shareUnits: 12n, fundedUnits: 12n, remainderUnits: 0n });
  });

  it("keeps share × guests + remainder equal to the budget", () => {
    for (const [total, guests] of [[1_000_000_000_007n, 4], [3n, 3], [99_999n, 2]] as const) {
      const split = splitGift(total, guests);
      assert.equal(split.shareUnits * BigInt(guests) + split.remainderUnits, total);
      assert.ok(split.remainderUnits < BigInt(guests));
    }
  });

  it("refuses a budget too small to give each guest one base unit", () => {
    assert.throws(() => splitGift(3n, 4), (error: unknown) => error instanceof DropError && error.code === "invalid_input" && Boolean(error.fields?.amount));
  });
});

describe("quoteBudget", () => {
  it("converts a USD budget to exact base units on the server, from a fresh price", async () => {
    const market = fakeMarket(priceView());
    const quote = await quoteBudget(market, token, usd("5"), 3, false);
    assert.equal(quote.split.totalUnits, FIVE_DOLLARS_UNITS);
    assert.equal(quote.split.shareUnits, 89_126_559_714n);
    assert.equal(quote.split.remainderUnits, 2n);
    assert.equal(quote.price?.priceUsd, "0.00000187");
    assert.equal(quote.usd?.budget, "4.9999999999928", "the units bought are worth just under the $5 asked");
    assert.equal(quote.usd?.share, "1.6666666666518");
    assert.deepEqual(market.calls, [{ symbol: "DEMO-BONK", simulate: false }]);
  });

  it("refuses a USD budget while the price is stale, simulated stale, or missing", async () => {
    await rejectsWith(quoteBudget(fakeMarket(stalePriceView()), token, usd("5"), 1, false), "price_stale");
    await rejectsWith(quoteBudget(fakeMarket(priceView()), token, usd("5"), 1, true), "price_stale");
    await rejectsWith(quoteBudget(fakeMarket(null), token, usd("5"), 1, false), "price_unavailable");
    await rejectsWith(quoteBudget(undefined, token, usd("5"), 1, false), "price_unavailable");
    const failing = fakeMarket();
    failing.failWith = new Error("CoinGecko is down");
    await rejectsWith(quoteBudget(failing, token, usd("5"), 1, false), "price_unavailable");
  });

  it("still splits an exact token budget when the price is stale or missing, without USD figures", async () => {
    const stale = await quoteBudget(fakeMarket(stalePriceView()), token, tokens(1_000_000_000_000n), 4, false);
    assert.equal(stale.split.shareUnits, 250_000_000_000n);
    assert.equal(stale.usd, null);
    assert.equal(stale.price?.freshness.fresh, false, "the stale price is still shown, labelled");

    const failing = fakeMarket();
    failing.failWith = new Error("CoinGecko is down");
    const missing = await quoteBudget(failing, token, tokens(1_000_000_000_000n), 4, false);
    assert.equal(missing.price, null);
    assert.equal(missing.split.fundedUnits, 1_000_000_000_000n);
  });

  it("values an exact token budget in USD when the price is fresh", async () => {
    const quote = await quoteBudget(fakeMarket(), token, tokens(1_000_000_000_000n), 4, false);
    assert.equal(quote.usd?.budget, "18.7");
    assert.equal(quote.usd?.share, "4.675");
    assert.equal(quote.usd?.funded, "18.7");
  });

  it("refuses a request with no amount for its mode", async () => {
    await rejectsWith(quoteBudget(fakeMarket(), token, { amountMode: "tokens", amountUsd: null, units: null }, 1, false), "invalid_input");
    await rejectsWith(quoteBudget(fakeMarket(), token, { amountMode: "usd", amountUsd: null, units: null }, 1, false), "invalid_input");
  });

  it("refuses a USD budget that buys less than one unit per guest", async () => {
    const pricey = priceView({ priceUsd: "100000" });
    await rejectsWith(quoteBudget(fakeMarket(pricey), token, usd("0.01"), 4, false), "invalid_input");
  });
});

describe("checkReviewedUnits", () => {
  it("passes when the fresh price still gives the amount the sender reviewed", async () => {
    const quote = await quoteBudget(fakeMarket(), token, usd("5"), 1, false);
    assert.doesNotThrow(() => checkReviewedUnits(quote, FIVE_DOLLARS_UNITS, token));
  });

  it("refuses with the new amount when the price moved since the review", async () => {
    const quote = await quoteBudget(fakeMarket(priceView({ priceUsd: "0.00000188" })), token, usd("5"), 1, false);
    assert.throws(
      () => checkReviewedUnits(quote, FIVE_DOLLARS_UNITS, token),
      (error: unknown) => error instanceof DropError && error.code === "price_changed" && /2659574\.46808/.test(error.message),
    );
  });

  it("asks for the reviewed amount, without blaming the price, when a USD funding arrives without one", async () => {
    const quote = await quoteBudget(fakeMarket(), token, usd("5"), 1, false);
    assert.throws(
      () => checkReviewedUnits(quote, null, token),
      (error: unknown) =>
        error instanceof DropError && error.code === "invalid_input" && !/price moved/.test(error.message) && "amount" in (error.fields ?? {}),
    );
  });
});

describe("sizingForQuote", () => {
  it("explains a USD budget with the same exact figures the review shows", async () => {
    const request = usd("5");
    const quote = await quoteBudget(fakeMarket(), token, request, 3, false);
    const sizing = sizingForQuote(quote, request, token.decimals);
    assert.equal(sizing.guestCount, 3);
    assert.equal(sizing.decimals, 5);
    assert.equal(sizing.budgetKind, "usd");
    assert.equal(sizing.requestedUsd, "5");
    assert.equal(sizing.totalUnits, FIVE_DOLLARS_UNITS.toString());
    assert.equal(sizing.totalTokens, "2673796.79144");
    assert.equal(sizing.shareUnits, "89126559714");
    assert.equal(sizing.shareTokens, "891265.59714");
    assert.equal(sizing.fundedUnits, "267379679142");
    assert.equal(sizing.remainderUnits, "2");
    assert.equal(sizing.priceStatus, "fresh");
    assert.deepEqual(sizing.usd, {
      priceUsd: "0.00000187",
      budgetUsd: quote.usd?.budget,
      perGuestUsd: quote.usd?.share,
      minimumUsd: null,
      requiredUnitsPerGuest: null,
      meetsMinimum: null,
      coveredGuestCeiling: null,
    });
    assert.deepEqual(sizing.actions, []);
    assert.equal(sizing.message, null);
    assert.equal(sizing.suggestions, null);
  });

  it("has no USD figures for a token budget on a stale or missing price", async () => {
    const request = tokens(1_000_000_000_000n);
    const stale = sizingForQuote(await quoteBudget(fakeMarket(stalePriceView()), token, request, 4, false), request, token.decimals);
    assert.equal(stale.priceStatus, "stale");
    assert.equal(stale.usd, null);
    assert.equal(stale.budgetKind, "tokens");
    assert.equal(stale.requestedUsd, null);
    assert.equal(stale.shareTokens, "2500000");
    const missing = sizingForQuote(await quoteBudget(undefined, token, request, 4, false), request, token.decimals);
    assert.equal(missing.priceStatus, "unavailable");
    assert.equal(missing.usd, null);
  });
});
