import "server-only";
import { demoControlsEnabled } from "./demo";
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
  // Read the demo flag on every request, as the /size page does, so the page and the API always agree.
  return { ...deps, demoControls: demoControlsOn() };
}

/** Whether MARKET_DEMO_CONTROLS=1 is set, so a page can show the simulated-stale control. */
export function demoControlsOn(): boolean {
  return demoControlsEnabled(process.env);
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
    demoControls: demoControlsOn(),
  };
}
