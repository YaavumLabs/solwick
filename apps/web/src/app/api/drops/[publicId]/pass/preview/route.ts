import { previewPass } from "@/lib/drops/pass";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** Checks a pass and resolves the next recipient to their GitHub account, for the review step. Sends nothing. */
export async function POST(request: Request, ctx: RouteContext<"/api/drops/[publicId]/pass/preview">) {
  const { publicId } = await ctx.params;
  return viewerRoute(request, { limiter: limits.preview, mutation: true }, (viewer, body) => previewPass(getDropDeps(), viewer, publicId, body));
}
