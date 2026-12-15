import { MAX_BODY_BYTES, handleSizingRequest, readBodyText, toJsonResponse } from "@/lib/market/handlers";
import { marketDeps } from "@/lib/market/server";

/** POST /api/market/sizing — the group sizing preview for a budget, guest count and optional USD minimum. */
export async function POST(request: Request): Promise<Response> {
  const body = await readBodyText(request, MAX_BODY_BYTES);
  return toJsonResponse(await handleSizingRequest(body, marketDeps()));
}
