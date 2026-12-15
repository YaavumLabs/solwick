import { handlePriceRequest, toJsonResponse } from "@/lib/market/handlers";
import { marketDeps } from "@/lib/market/server";

/** GET /api/market/price?asset=DEMO-BONK|SOL|USDC — the latest CoinGecko price and its freshness. */
export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  return toJsonResponse(await handlePriceRequest(searchParams, marketDeps()));
}
