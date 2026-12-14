import { NextResponse, type NextRequest } from "next/server";
import { cookieOptions, sessionCookieName } from "@/lib/auth/cookies";
import { endSession } from "@/lib/auth/session";
import { errorResponse, fail, isSameOrigin } from "@/lib/http/api";
import { getDatabase } from "@/lib/server/deps";
import { env } from "@/lib/server/env";

/** Ends the session in the database and clears the cookie. Posted by the sign-out form. */
export async function POST(request: NextRequest) {
  try {
    if (!isSameOrigin(request, env.appUrl().origin)) return fail(403, "cross_site", "This request must come from the Meme Drops site.");
    const secure = env.secureCookies();
    const name = sessionCookieName(secure);
    await endSession(getDatabase(), env.sessionSecret(), request.cookies.get(name)?.value, new Date());
    const response = NextResponse.redirect(new URL("/", env.appUrl()), 303);
    response.cookies.set(name, "", cookieOptions(secure, 0));
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
