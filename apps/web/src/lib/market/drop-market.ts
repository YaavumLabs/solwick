import type { DropMarket } from "../drops/budget";
import { handlePriceRequest, type HandlerDeps } from "./handlers";

/**
 * The gift services' price reader, on top of the same handler the `/api/market/price` route uses, so the
 * composer, its review and funding all judge freshness, attribution and the demo's simulated stale price
 * exactly as the market API does. It shares that service's cache, coalescing and rate-limit backoff.
 *
 * Any failure reads as "no price": USD budgets are then refused while exact token amounts keep working.
 * Unexpected failures are already reported to the server log by the handler's `onError`.
 */
export function createDropMarket(getDeps: () => HandlerDeps): DropMarket {
  return {
    price: async (symbol, { simulate }) => {
      const params = new URLSearchParams({ asset: symbol });
      if (simulate) params.set("simulate", "stale");
      const result = await handlePriceRequest(params, getDeps());
      return result.body.success ? result.body.data : null;
    },
  };
}
