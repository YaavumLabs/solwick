import "server-only";
import type { Viewer } from "../auth/session";
import { errorResponse, fail, isSameOrigin, ok, readJsonBody } from "../http/api";
import { createRateLimiter, type RateLimiter } from "../http/rate-limit";
import { env } from "./env";
import { currentViewer } from "./viewer";

/** Shared limits per signed-in account. Generous for people, tight enough to slow a script. */
export const limits = {
  preview: createRateLimiter({ limit: 30, windowMs: 60_000 }),
  create: createRateLimiter({ limit: 10, windowMs: 60_000 }),
  claim: createRateLimiter({ limit: 10, windowMs: 60_000 }),
  pass: createRateLimiter({ limit: 10, windowMs: 60_000 }),
  /** The approver pays each refund's fee, and a gift is refunded once, so a handful a minute is plenty. */
  refund: createRateLimiter({ limit: 5, windowMs: 60_000 }),
  /** The split slider asks as it moves, debounced in the browser. It reads the database only. */
  split: createRateLimiter({ limit: 90, windowMs: 60_000 }),
  submit: createRateLimiter({ limit: 20, windowMs: 60_000 }),
  read: createRateLimiter({ limit: 120, windowMs: 60_000 }),
};

interface RouteOptions {
  readonly limiter: RateLimiter;
  /** State-changing requests must come from this site and carry a JSON body. */
  readonly mutation: boolean;
}

/** Runs an API handler for a signed-in viewer, with the origin check, rate limit and error mapping. */
export async function viewerRoute(request: Request, options: RouteOptions, run: (viewer: Viewer, body: unknown) => Promise<unknown>): Promise<Response> {
  try {
    if (options.mutation && !isSameOrigin(request, env.appUrl().origin)) {
      return fail(403, "cross_site", "This request must come from the Meme Drops site.");
    }
    const viewer = await currentViewer();
    if (!viewer) return fail(401, "signed_out", "Sign in with GitHub first.");
    const limit = options.limiter.take(viewer.identityId);
    if (!limit.allowed) {
      return fail(429, "rate_limited", "Too many requests. Wait a moment and try again.", undefined, { "retry-after": String(limit.retryAfterSeconds) });
    }
    const body = options.mutation ? await readJsonBody(request) : undefined;
    return ok(await run(viewer, body));
  } catch (error) {
    return errorResponse(error);
  }
}
