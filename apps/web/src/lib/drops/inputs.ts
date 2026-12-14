import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { DropError } from "./errors";

/** Server-side checks for the identifiers the browser sends. */

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,64}$/;
const PUBLIC_ID = /^[A-Za-z0-9_-]{22}$/;
const OPERATION_ID = /^[A-Za-z0-9_-]{22}$/;

/** A wallet address: base58, 32 bytes and on the curve, so it is a real key and not a program address. */
export function parseWallet(value: unknown): PublicKey {
  if (typeof value === "string" && BASE58.test(value)) {
    try {
      const key = new PublicKey(value);
      if (PublicKey.isOnCurve(key.toBytes())) return key;
    } catch {
      // Falls through to the error below.
    }
  }
  throw new DropError("invalid_input", "Connect a Solana wallet.", { wallet: "That is not a wallet address." });
}

/** Keys an idempotency key to the account, so one account's keys cannot collide with another's. */
export function scopedIdempotencyKey(identityId: string, value: unknown): string {
  if (typeof value !== "string" || !IDEMPOTENCY_KEY.test(value)) {
    throw new DropError("invalid_input", "The request is missing its retry key.", { idempotencyKey: "Use 16 to 64 letters, digits, - or _." });
  }
  return createHash("sha256").update(`${identityId}:${value}`, "utf8").digest("hex");
}

export function isPublicId(value: unknown): value is string {
  return typeof value === "string" && PUBLIC_ID.test(value);
}

export function isOperationId(value: unknown): value is string {
  return typeof value === "string" && OPERATION_ID.test(value);
}

/** A digest of a request's meaningful fields, to tell a repeat from a different request. */
export function requestDigest(fields: Readonly<Record<string, string | number>>): string {
  const canonical = JSON.stringify(Object.keys(fields).sort().map((key) => [key, fields[key]]));
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}
