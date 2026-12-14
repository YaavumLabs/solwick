import { connection, NextResponse, type NextRequest } from "next/server";
import { cookieOptions, flowCookieName } from "@/lib/auth/cookies";
import { FLOW_TTL_MS, startSignIn } from "@/lib/auth/flow";
import { clientAddress, logServerError } from "@/lib/http/api";
import { createRateLimiter } from "@/lib/http/rate-limit";
import { getSignInDeps } from "@/lib/server/deps";
import { env } from "@/lib/server/env";

const perAddress = createRateLimiter({ limit: 20, windowMs: 60_000 });
// The forwarded address can be spoofed where no proxy overwrites it, so the whole site has a ceiling too.
const siteWide = createRateLimiter({ limit: 300, windowMs: 60_000 });

/** Starts GitHub sign-in: saves a single-use flow for this browser, then sends it to GitHub. */
export async function GET(request: NextRequest) {
  // Sign-in always runs per request; it must never be prerendered at build time.
  await connection();
  const home = (code: string) => NextResponse.redirect(new URL(`/?signin=${code}`, env.appUrl()), 303);
  if (!perAddress.take(clientAddress(request)).allowed || !siteWide.take("all").allowed) return home("rate_limited");
  try {
    const started = await startSignIn(getSignInDeps(), request.nextUrl.searchParams.get("returnTo"));
    const response = NextResponse.redirect(started.authorizeUrl, 303);
    response.cookies.set(flowCookieName(env.secureCookies()), started.flowToken, cookieOptions(env.secureCookies(), FLOW_TTL_MS / 1000));
    return response;
  } catch (error) {
    logServerError("sign-in start", error);
    return home("unavailable");
  }
}
