import assert from "node:assert/strict";
import { test } from "node:test";
import type { PriceObservation } from "./service";
import { previewSizing, type PriceInput, type SizingPreview, type SizingResult } from "./sizing";
import { BONK_DECIMALS, BONK_MINT, BRIEF_BONK_PRICE, NOW, TEN_MILLION_BONK, d } from "./test-support";

const OBSERVATION: PriceObservation = {
  asset: "DEMO-BONK",
  coingeckoId: "bonk",
  referenceMint: BONK_MINT,
  source: "simple",
  priceUsd: d(BRIEF_BONK_PRICE),
  sourceTimeMs: NOW - 60_000,
  retrievedAtMs: NOW - 1_000,
  volume24hUsd: null,
  totalReserveUsd: null,
};
const FRESH: PriceInput = { observation: OBSERVATION, freshness: { fresh: true, reasons: [] } };
const STALE: PriceInput = { observation: OBSERVATION, freshness: { fresh: false, reasons: ["retrieval_too_old"] } };

function tokens(units: bigint, guestCount: number, minimumUsd: string | null = null) {
  return {
    budget: { kind: "tokens" as const, units },
    guestCount,
    minimumUsd: minimumUsd === null ? null : d(minimumUsd),
    decimals: BONK_DECIMALS,
  };
}

function expectPreview(result: SizingResult): SizingPreview {
  assert.ok(result.ok, result.ok ? "" : `expected a preview, got ${result.error}`);
  return result.preview;
}

test("100 guests at a $1 minimum: $0.187 each, an 18-gift ceiling, and the guest list left alone", () => {
  const preview = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 100, "1"), FRESH));

  assert.equal(preview.guestCount, 100);
  assert.equal(preview.shareTokens, "100000");
  assert.equal(preview.remainderUnits, "0");
  assert.equal(preview.priceStatus, "fresh");
  assert.deepEqual(preview.usd, {
    priceUsd: "0.00000187",
    budgetUsd: "18.7",
    perGuestUsd: "0.187",
    minimumUsd: "1",
    requiredUnitsPerGuest: "53475935829",
    meetsMinimum: false,
    coveredGuestCeiling: 18,
  });
  assert.deepEqual(preview.actions, ["change_guest_list", "increase_budget", "change_minimum"]);
  assert.equal(preview.message, "At this price, your budget covers up to 18 gifts of about $1. You selected 100 people.");
});

test("10 guests clear the $1 minimum, so there is no warning", () => {
  const preview = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 10, "1"), FRESH));

  assert.equal(preview.usd?.perGuestUsd, "1.87");
  assert.equal(preview.usd?.meetsMinimum, true);
  assert.deepEqual(preview.actions, []);
  assert.equal(preview.message, null);
});

test("a USD budget becomes exact token units at the observed price", () => {
  const input = { budget: { kind: "usd" as const, amountUsd: d("5") }, guestCount: 4, minimumUsd: null, decimals: 5 };
  const preview = expectPreview(previewSizing(input, FRESH));

  assert.equal(preview.totalUnits, "267379679144");
  assert.equal(preview.shareUnits, "66844919786");
  assert.equal(preview.fundedUnits, "267379679144");
  assert.equal(preview.remainderUnits, "0");
  assert.equal(preview.usd?.minimumUsd, null);
  assert.equal(preview.usd?.meetsMinimum, null);
  assert.equal(preview.usd?.coveredGuestCeiling, null);
  assert.equal(preview.message, null);
});

test("a stale or missing price refuses a USD budget, and says which", () => {
  const input = { budget: { kind: "usd" as const, amountUsd: d("5") }, guestCount: 4, minimumUsd: null, decimals: 5 };
  const stale = previewSizing(input, STALE);
  assert.equal(stale.ok ? null : stale.error, "price_stale");
  const missing = previewSizing(input, null);
  assert.equal(missing.ok ? null : missing.error, "price_unavailable");
});

test("a stale price still splits an exact token budget, with no USD estimate or recommendation", () => {
  const preview = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 100, "1"), STALE));

  assert.equal(preview.priceStatus, "stale");
  assert.equal(preview.shareTokens, "100000");
  assert.equal(preview.usd, null);
  assert.deepEqual(preview.actions, []);
  assert.equal(preview.message, null);
});

test("with no price at all, an exact token budget still splits", () => {
  const preview = expectPreview(previewSizing(tokens(100n, 7), null));

  assert.equal(preview.priceStatus, "unavailable");
  assert.equal(preview.shareUnits, "14");
  assert.equal(preview.fundedUnits, "98");
  assert.equal(preview.remainderUnits, "2");
});

test("a budget too small to give every guest one base unit is refused", () => {
  const tooFewUnits = previewSizing(tokens(3n, 4), FRESH);
  assert.equal(tooFewUnits.ok ? null : tooFewUnits.error, "share_too_small");

  // $0.00000000001 buys about 0.53 of one DEMO-BONK base unit, which rounds down to none.
  const input = { budget: { kind: "usd" as const, amountUsd: d("0.00000000001") }, guestCount: 1, minimumUsd: null, decimals: 5 };
  const tinyUsd = previewSizing(input, FRESH);
  assert.equal(tinyUsd.ok ? null : tinyUsd.error, "share_too_small");
});

test("a USD budget worth more base units than a token account can hold is refused", () => {
  const tinyPrice: PriceInput = { ...FRESH, observation: { ...OBSERVATION, priceUsd: d("0.000000000001") } };
  const input = { budget: { kind: "usd" as const, amountUsd: d("1000000") }, guestCount: 1, minimumUsd: null, decimals: 9 };
  const result = previewSizing(input, tinyPrice);
  assert.equal(result.ok ? null : result.error, "budget_too_large");
});

test("the message reads naturally for one gift, for none, and for cents", () => {
  const oneGift = expectPreview(previewSizing(tokens(60_000_000_000n, 3, "1"), FRESH));
  assert.equal(oneGift.message, "At this price, your budget covers up to 1 gift of about $1. You selected 3 people.");

  const none = expectPreview(previewSizing(tokens(1_000_000_000n, 2, "1"), FRESH));
  assert.equal(none.usd?.coveredGuestCeiling, 0);
  assert.equal(none.message, "At this price, your budget does not cover one gift of $1. You selected 2 people.");

  const cents = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 100, "1.5"), FRESH));
  assert.equal(cents.message, "At this price, your budget covers up to 12 gifts of about $1.50. You selected 100 people.");
});
