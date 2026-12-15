import assert from "node:assert/strict";
import { parseDecimal, type Decimal } from "./decimal";
import type { PricedAsset } from "./registry";

/** Shared fixtures for the market data tests. Nothing in the app imports this file. */

/** 14 December 2026, 12:00 UTC. Every test clock starts here. */
export const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

export const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
export const BONK_DECIMALS = 5;

/** 10,000,000 BONK in base units: the brief's example budget. */
export const TEN_MILLION_BONK = 10_000_000n * 10n ** 5n;

/** The CoinGecko BONK close for 13 December 2026 that the brief's examples use. */
export const BRIEF_BONK_PRICE = "0.00000187";

export const TEST_ASSETS: readonly PricedAsset[] = [
  {
    symbol: "DEMO-BONK",
    coingeckoId: "bonk",
    mainnetMint: BONK_MINT,
    decimals: BONK_DECIMALS,
    isTestToken: true,
    note: "Price reference only.",
  },
  { symbol: "SOL", coingeckoId: "solana", mainnetMint: null, decimals: null, isTestToken: false, note: null },
  { symbol: "USDC", coingeckoId: "usd-coin", mainnetMint: null, decimals: null, isTestToken: false, note: null },
];

/** Parses a decimal the test knows is valid. */
export function d(text: string): Decimal {
  const value = parseDecimal(text);
  assert.ok(value, `not a decimal: ${text}`);
  return value;
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** A CoinGecko /simple/price body for the given coin IDs and USD prices. */
export function simplePriceBody(prices: Record<string, number>, updatedAtSeconds: number): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(prices).map(([id, usd]) => [id, { usd, usd_24h_vol: 1000, last_updated_at: updatedAtSeconds }]),
  );
}

/** A CoinGecko onchain token price body, shaped as the Demo API documents it. */
export function onchainPriceBody(mint: string, price: string, lastTradeSeconds: number): Record<string, unknown> {
  return {
    data: {
      id: "test",
      type: "simple_token_price",
      attributes: {
        token_prices: { [mint]: price },
        h24_volume_usd: { [mint]: "2500000.5" },
        total_reserve_in_usd: { [mint]: "41000000.25" },
        last_trade_timestamp: { [mint]: String(lastTradeSeconds) },
      },
    },
  };
}
