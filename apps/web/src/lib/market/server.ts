import "server-only";
import type { HandlerDeps } from "./handlers";
import { pricedAssets } from "./registry";
import { createMarketDataService } from "./service";

/**
 * The one market data service for this server process, so every request shares its cache, coalescing
 * and rate-limit backoff. Server only: it reads the CoinGecko Demo key from the environment.
 */
let deps: HandlerDeps | null = null;

export function marketDeps(): HandlerDeps {
  deps ??= createDeps();
  return deps;
}

function createDeps(): HandlerDeps {
  const apiKey = process.env.COINGECKO_API_KEY?.trim() || null;
  const service = createMarketDataService({
    assets: pricedAssets,
    apiKey,
    now: Date.now,
    fetch: (url, init) => fetch(url, init),
    onUpstreamError: (error) => console.warn(`[market] CoinGecko ${error.kind}: ${error.message}`),
  });
  return {
    service,
    assets: pricedAssets,
    now: Date.now,
    onError: (error) => console.error("[market] Unexpected error", error),
  };
}
