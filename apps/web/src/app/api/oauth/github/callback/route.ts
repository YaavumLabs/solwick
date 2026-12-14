import { connection, NextResponse, type NextRequest } from "next/server";
import { cookieOptions, flowCookieName, sessionCookieName } from "@/lib/auth/cookies";
import { SignInError, finishSignIn } from "@/lib/auth/flow";
import { safeReturnTo } from "@/lib/auth/return-to";
import { SESSION_TTL_MS, endSession } from "@/lib/auth/session";
import { clientAddress, logServerError } from "@/lib/http/api";
import { createRateLimiter } from "@/lib/http/rate-limit";
import { getDatabase, getSignInDeps } from "@/lib/server/deps";
import { env } from "@/lib/server/env";

const perAddress = createRateLimiter({ limit: 20, windowMs: 60_000 });
const siteWide = createRateLimiter({ limit: 300, windowMs: 60_000 });

/** A same-site URL for the stored return path. Anything that would resolve to another origin goes home. */
function returnUrl(returnTo: string, appUrl: URL): URL {
  const target = new URL(safeReturnTo(returnTo), appUrl);
  return target.origin === appUrl.origin ? target : new URL("/", appUrl);
}

/** GitHub sends the browser back here. The flow cookie, state and code must all match, once. */
export async function GET(request: NextRequest) {
  // Sign-in always runs per request; it must never be prerendered at build time.
  await connection();
  const secure = env.secureCookies();
  const flowCookie = flowCookieName(secure);
  const sessionCookie = sessionCookieName(secure);
  const params = request.nextUrl.searchParams;

  const fail = (code: string) => {
    const response = NextResponse.redirect(new URL(`/?signin=${code}`, env.appUrl()), 303);
    response.cookies.set(flowCookie, "", cookieOptions(secure, 0));
    return response;
  };
  if (!perAddress.take(clientAddress(request)).allowed || !siteWide.take("all").allowed) return fail("rate_limited");

  try {
    const deps = getSignInDeps();
    const finished = await finishSignIn(deps, {
      flowToken: request.cookies.get(flowCookie)?.value,
      state: params.get("state"),
      // GitHub reports a cancelled sign-in with an error parameter instead of a code.
      code: params.has("error") ? null : params.get("code"),
    });
    // A new sign-in replaces any session this browser already had, such as the wrong account's.
    await endSession(getDatabase(), deps.secret, request.cookies.get(sessionCookie)?.value, deps.now());

    const response = NextResponse.redirect(returnUrl(finished.returnTo, env.appUrl()), 303);
    response.cookies.set(flowCookie, "", cookieOptions(secure, 0));
    response.cookies.set(sessionCookie, finished.sessionToken, cookieOptions(secure, SESSION_TTL_MS / 1000));
    return response;
  } catch (error) {
    if (error instanceof SignInError) return fail(error.code);
    logServerError("sign-in callback", error);
    return fail("unavailable");
  }
}
