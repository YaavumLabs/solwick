import { previewDrop } from "@/lib/drops/create";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** Checks a draft and resolves the recipient to their GitHub account, for the review screen. */
export async function POST(request: Request) {
  return viewerRoute(request, { limiter: limits.preview, mutation: true }, (viewer, body) => previewDrop(getDropDeps(), viewer, body));
}
