import { createDrop } from "@/lib/drops/create";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** Builds the funding transaction for a reviewed draft. The gift is not shown as funded until it confirms. */
export async function POST(request: Request) {
  return viewerRoute(request, { limiter: limits.create, mutation: true }, (viewer, body) => createDrop(getDropDeps(), viewer, body));
}
