import type { PriceView, SizingView } from "../../lib/market/handlers";

/**
 * API responses for the brief's example (10,000,000 DEMO-BONK, 100 guests, $1 minimum, BONK at
 * $0.00000187), served at 14 December 2026, 12:00:00 UTC. `test-fixtures.test.ts` checks them against what
 * the real handlers return, so they cannot drift from the API. Nothing in the app imports this file.
 */

export const SERVED_AT_MS = Date.UTC(2026, 11, 14, 12, 0, 0);

export const PRICE_VIEW: PriceView = {
  asset: "DEMO-BONK",
  priceUsd: "0.00000187",
  source: "simple",
  sourceTime: "2026-12-14T11:59:00.000Z",
  retrievedAt: "2026-12-14T11:59:55.000Z",
  servedAt: "2026-12-14T12:00:00.000Z",
  volume24hUsd: null,
  totalReserveUsd: null,
  freshness: { fresh: true, reasons: [], maxRetrievalAgeSeconds: 60, maxSourceAgeSeconds: 300, message: null },
  simulated: false,
  reference: {
    coingeckoId: "bonk",
    mainnetMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    isTestToken: true,
    note: "Price reference only.",
  },
  attribution: { text: "Powered by CoinGecko API", url: "https://www.coingecko.com/en/api" },
};

export const SIZING_VIEW: SizingView = {
  preview: {
    guestCount: 100,
    decimals: 5,
    budgetKind: "tokens",
    requestedUsd: null,
    totalUnits: "1000000000000",
    totalTokens: "10000000",
    shareUnits: "10000000000",
    shareTokens: "100000",
    fundedUnits: "1000000000000",
    remainderUnits: "0",
    priceStatus: "fresh",
    usd: {
      priceUsd: "0.00000187",
      budgetUsd: "18.7",
      perGuestUsd: "0.187",
      minimumUsd: "1",
      requiredUnitsPerGuest: "53475935829",
      meetsMinimum: false,
      coveredGuestCeiling: 18,
    },
    actions: ["change_guest_list", "increase_budget", "change_minimum"],
    message: "At this price, your budget covers up to 18 gifts of about $1. You selected 100 people.",
    suggestions: {
      guestCount: 18,
      budget: { units: "5347593582900", tokens: "53475935.829", usd: "100.01" },
      minimumUsd: "0.18",
    },
  },
  price: PRICE_VIEW,
};
