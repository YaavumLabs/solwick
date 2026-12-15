import { submitOperation } from "@/lib/drops/operations";
import { limits, viewerRoute } from "@/lib/server/api-route";
import { getDropDeps } from "@/lib/server/deps";

/** Takes the wallet-signed transaction, checks it is the prepared one, then co-signs and sends it. */
export async function POST(request: Request, ctx: RouteContext<"/api/operations/[id]/submit">) {
  const { id } = await ctx.params;
  return viewerRoute(request, { limiter: limits.submit, mutation: true }, (viewer, body) => {
    const transaction = body !== null && typeof body === "object" ? (body as { transaction?: unknown }).transaction : undefined;
    return submitOperation(getDropDeps(), viewer, id, transaction);
  });
}
