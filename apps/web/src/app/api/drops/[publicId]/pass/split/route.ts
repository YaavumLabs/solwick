import { previewSplit } from "@/lib/drops/pass";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** The exact keep and pass amounts for a percentage or amount, worked out in base units for the split slider. */
export async function POST(request: Request, ctx: RouteContext<"/api/drops/[publicId]/pass/split">) {
  const { publicId } = await ctx.params;
  return viewerRoute(request, { limiter: limits.split, mutation: true }, (viewer, body) => previewSplit(getDropDeps(), viewer, publicId, body));
}
