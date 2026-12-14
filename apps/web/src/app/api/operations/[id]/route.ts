import { readOperation } from "@/lib/drops/operations";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** The latest state of the viewer's own operation, for recovering after a refresh or lost connection. */
export async function GET(request: Request, ctx: RouteContext<"/api/operations/[id]">) {
  const { id } = await ctx.params;
  return viewerRoute(request, { limiter: limits.read, mutation: false }, (viewer) => readOperation(getDropDeps(), viewer, id));
}
