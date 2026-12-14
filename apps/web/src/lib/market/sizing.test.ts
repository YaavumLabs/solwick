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

test("a shortfall suggests a value for each of the three actions", () => {
  const preview = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 100, "1"), FRESH));

  assert.deepEqual(preview.suggestions, {
    guestCount: 18,
    budget: { units: "5347593582900", tokens: "53475935.829", usd: "100.01" },
    minimumUsd: "0.18",
  });
});

test("taking any one suggestion clears the warning", () => {
  const fewerGuests = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 18, "1"), FRESH));
  assert.equal(fewerGuests.usd?.meetsMinimum, true);
  assert.equal(fewerGuests.message, null);
  assert.equal(fewerGuests.suggestions, null);

  const biggerTokenBudget = expectPreview(previewSizing(tokens(5_347_593_582_900n, 100, "1"), FRESH));
  assert.equal(biggerTokenBudget.usd?.meetsMinimum, true);

  // $100 is not quite enough: every guest's units round up, so the budget must too.
  const usd = (amount: string) => ({ ...tokens(0n, 100, "1"), budget: { kind: "usd" as const, amountUsd: d(amount) } });
  assert.equal(expectPreview(previewSizing(usd("100"), FRESH)).usd?.meetsMinimum, false);
  assert.equal(expectPreview(previewSizing(usd("100.01"), FRESH)).usd?.meetsMinimum, true);

  const lowerMinimum = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 100, "0.18"), FRESH));
  assert.equal(lowerMinimum.usd?.meetsMinimum, true);
});

test("an action with no workable value gets a null suggestion", () => {
  // 10,000 DEMO-BONK for 2 guests: each share is under a cent and the budget covers no $1 gift.
  const none = expectPreview(previewSizing(tokens(1_000_000_000n, 2, "1"), FRESH));
  assert.deepEqual(none.suggestions, {
    guestCount: null,
    budget: { units: "106951871658", tokens: "1069518.71658", usd: "2.01" },
    minimumUsd: null,
  });

  // A $1,000,000 minimum for 100 guests needs a USD budget far over the $1,000,000 cap.
  const huge = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 100, "1000000"), FRESH));
  assert.equal(huge.suggestions?.budget?.usd, null);
  assert.equal(huge.suggestions?.budget?.units, "5347593582887700600");

  // More base units than a token account can hold.
  const tinyPrice: PriceInput = { ...FRESH, observation: { ...OBSERVATION, priceUsd: d("0.000000000001") } };
  const input = { ...tokens(10n ** 18n, 100, "1"), decimals: 9 };
  assert.equal(expectPreview(previewSizing(input, tinyPrice)).suggestions?.budget, null);
});

test("the preview echoes what it was asked, so the explanation can show the formula", () => {
  const fromTokens = expectPreview(previewSizing(tokens(TEN_MILLION_BONK, 100, "1"), FRESH));
  assert.equal(fromTokens.decimals, 5);
  assert.equal(fromTokens.budgetKind, "tokens");
  assert.equal(fromTokens.requestedUsd, null);

  const input = { budget: { kind: "usd" as const, amountUsd: d("5") }, guestCount: 4, minimumUsd: null, decimals: 5 };
  const fromUsd = expectPreview(previewSizing(input, FRESH));
  assert.equal(fromUsd.budgetKind, "usd");
  assert.equal(fromUsd.requestedUsd, "5");
  assert.equal(fromUsd.suggestions, null);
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
