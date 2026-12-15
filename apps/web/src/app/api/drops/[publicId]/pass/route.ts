import { preparePass } from "@/lib/drops/pass";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** Prepares "Keep some, pass the rest" for the signed-in recipient: the exact claim_and_pass transaction for their wallet. */
export async function POST(request: Request, ctx: RouteContext<"/api/drops/[publicId]/pass">) {
  const { publicId } = await ctx.params;
  return viewerRoute(request, { limiter: limits.pass, mutation: true }, (viewer, body) => preparePass(getDropDeps(), viewer, publicId, body));
}
