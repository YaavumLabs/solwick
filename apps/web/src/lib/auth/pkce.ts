import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Random values for the sign-in flow and sessions. Server only. */

const MIN_TOKEN_BYTES = 16;
const VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

/** An unguessable token as unpadded base64url. */
export function randomToken(bytes = 32): string {
  if (!Number.isInteger(bytes) || bytes < MIN_TOKEN_BYTES) throw new RangeError(`A token needs at least ${MIN_TOKEN_BYTES} random bytes.`);
  return randomBytes(bytes).toString("base64url");
}

/** RFC 7636 S256: base64url(sha256(verifier)). */
export function codeChallengeS256(verifier: string): string {
  if (!VERIFIER_PATTERN.test(verifier)) throw new RangeError("A PKCE verifier is 43 to 128 unreserved characters.");
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomToken(32);
  return { verifier, challenge: codeChallengeS256(verifier) };
}

/**
 * What the database stores in place of a browser token. Keyed with the session secret, so a copy of
 * the database alone cannot be used to forge or look up a cookie.
 */
export function hashToken(secret: string, token: string): string {
  return createHmac("sha256", secret).update(token, "utf8").digest("hex");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a, "utf8").digest();
  const right = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(left, right) && a.length === b.length;
}
