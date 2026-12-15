import { refundDrop } from "@/lib/drops/refund";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/**
 * Refunds the unclaimed shares of an expired gift to the wallet that funded it. Only that gift's funder
 * (its sender, or the passer of a child gift) may ask; the server signs and pays, and the program picks the
 * destination, so no wallet needs to be connected.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/drops/[publicId]/refund">) {
  const { publicId } = await ctx.params;
  return viewerRoute(request, { limiter: limits.refund, mutation: true }, (viewer, body) => refundDrop(getDropDeps(), viewer, publicId, body));
}
