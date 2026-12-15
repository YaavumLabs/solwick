/** Where to send someone after they sign in. Only paths on this site, so the flow cannot be used as an open redirect. */

const MAX_LENGTH = 512;
const BASE = "http://return-to.invalid";

export function safeReturnTo(value: string | null | undefined): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(value)) return "/";

  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE) return "/";
    const path = `${url.pathname}${url.search}`;
    // Resolving dot segments can turn "/..//host" into "//host", which a browser reads as another site.
    if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return "/";
    return path;
  } catch {
    return "/";
  }
}
