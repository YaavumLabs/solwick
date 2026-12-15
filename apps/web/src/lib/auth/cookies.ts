/**
 * Cookie names and options. The `__Host-` prefix makes the browser refuse the cookie unless it is
 * Secure, has no Domain and has Path=/, so it is used whenever the site runs on https.
 */

export interface CookieOptions {
  readonly httpOnly: true;
  readonly secure: boolean;
  readonly sameSite: "lax";
  readonly path: "/";
  readonly maxAge: number;
}

export function sessionCookieName(secure: boolean): string {
  return secure ? "__Host-md_session" : "md_session";
}

export function flowCookieName(secure: boolean): string {
  return secure ? "__Host-md_oauth" : "md_oauth";
}

/** SameSite=Lax lets the cookie ride the top-level redirect back from GitHub, but not cross-site posts. */
export function cookieOptions(secure: boolean, maxAgeSeconds: number): CookieOptions {
  return { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: maxAgeSeconds };
}
