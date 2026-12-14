import { prepareClaim } from "@/lib/drops/claim";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** Prepares the "Keep all" claim for the signed-in recipient and the wallet they connected. */
export async function POST(request: Request, ctx: RouteContext<"/api/drops/[publicId]/claim">) {
  const { publicId } = await ctx.params;
  return viewerRoute(request, { limiter: limits.claim, mutation: true }, (viewer, body) => prepareClaim(getDropDeps(), viewer, publicId, body));
}
