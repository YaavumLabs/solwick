import { Transaction } from "@solana/web3.js";
import type { ApiErrorBody, ApiResponse } from "@/lib/http/api";
import type { OperationView } from "@/lib/drops/operations";

/**
 * Browser helpers for the API. The browser never talks to the Solana RPC: it fetches a transaction
 * the server built, asks the wallet to sign it, and posts the signed bytes back.
 */

export class ApiCallError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorBody,
  ) {
    super(body.message);
    this.name = "ApiCallError";
  }
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store" });
  } catch {
    throw new ApiCallError(0, { code: "offline", message: "The connection dropped. Check your network and try again." });
  }
  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    payload = null;
  }
  if (payload?.success) return payload.data;
  throw new ApiCallError(response.status, payload?.error ?? { code: "unexpected", message: "Something went wrong. Try again." });
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

export function getJson<T>(path: string): Promise<T> {
  return call<T>(path, { method: "GET" });
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export type SignTransaction = <T extends Transaction>(transaction: T) => Promise<T>;

/** Asks the wallet to sign the server's transaction, unchanged, and returns the signed bytes. */
export async function signServerTransaction(base64: string, signTransaction: SignTransaction): Promise<string> {
  const signed = await signTransaction(Transaction.from(base64ToBytes(base64)));
  return bytesToBase64(new Uint8Array(signed.serialize({ requireAllSignatures: false, verifySignatures: false })));
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls an operation until the chain gives a result, or gives up and returns the last state. */
export async function waitForOperation(id: string, attempts = 30, intervalMs = 2_000): Promise<OperationView> {
  let view = await getJson<OperationView>(`/api/operations/${encodeURIComponent(id)}`);
  for (let attempt = 1; attempt < attempts && (view.state === "submitted" || view.state === "cosigning"); attempt += 1) {
    await sleep(intervalMs);
    view = await getJson<OperationView>(`/api/operations/${encodeURIComponent(id)}`);
  }
  return view;
}

/** A readable message for a failure while signing in the wallet or calling the API. */
export function describeError(error: unknown): string {
  if (error instanceof ApiCallError) return error.message;
  if (error instanceof Error && /reject|denied|cancel/i.test(error.message)) return "You cancelled in the wallet.";
  return "Something went wrong. Try again.";
}
