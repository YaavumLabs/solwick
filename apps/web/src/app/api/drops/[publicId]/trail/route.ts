import { DropError } from "@/lib/drops/errors";
import { getTrailView, parseShareParam } from "@/lib/drops/trail";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** Follow the meme: captions and reconciled amounts, for the people in the trail only. */
export async function GET(request: Request, ctx: RouteContext<"/api/drops/[publicId]/trail">) {
  const { publicId } = await ctx.params;
  return viewerRoute(request, { limiter: limits.read, mutation: false }, async (viewer) => {
    const deps = getDropDeps();
    const share = parseShareParam(new URL(request.url).searchParams.get("share") ?? undefined);
    const trail = await getTrailView(deps.db, publicId, viewer, deps.now(), { share });
    if (trail === null) throw new DropError("not_found", "There is no gift at this link.");
    if (trail === "private") throw new DropError("wrong_account", "This trail is private to the people in it.");
    return trail;
  });
}
