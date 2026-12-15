import { DropError } from "../drops/errors";
import { ChainUnavailableError } from "../solana/chain";
import { EnvError } from "../server/env";

/**
 * Helpers for the API routes: one response envelope, bounded JSON bodies, a same-origin check for
 * every state-changing request, and error mapping that never leaks internals.
 */

export interface ApiErrorBody {
  readonly code: string;
  readonly message: string;
  readonly fields?: Readonly<Record<string, string>>;
}

export type ApiResponse<T> = { success: true; data: T; error: null } | { success: false; data: null; error: ApiErrorBody };

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const MAX_BODY_BYTES = 16_384;
const NO_STORE = { "cache-control": "no-store" };

export function ok<T>(data: T, status = 200): Response {
  return Response.json({ success: true, data, error: null } satisfies ApiResponse<T>, { status, headers: NO_STORE });
}

export function fail(status: number, code: string, message: string, fields?: Readonly<Record<string, string>>, headers: Record<string, string> = {}): Response {
  const error: ApiErrorBody = fields ? { code, message, fields } : { code, message };
  return Response.json({ success: false, data: null, error } satisfies ApiResponse<never>, { status, headers: { ...NO_STORE, ...headers } });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof DropError) return fail(error.status, error.code, error.message, error.fields);
  if (error instanceof HttpError) return fail(error.status, error.code, error.message);
  if (error instanceof ChainUnavailableError) {
    logServerError("chain", error);
    return fail(503, "chain_unavailable", "The Solana network is not responding. Try again in a moment.");
  }
  if (error instanceof EnvError) {
    logServerError("configuration", error);
    return fail(503, "not_configured", "The server is not set up yet. Try again later.");
  }
  logServerError("unexpected", error);
  return fail(500, "internal", "Something went wrong. Try again.");
}

/** Logs the error's type and message only, never request bodies or headers. */
export function logServerError(context: string, error: unknown): void {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : "non-error value thrown";
  console.error(`[meme-drops] ${context}: ${detail}`);
}

export async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(type)) throw new HttpError(415, "unsupported_media_type", "Send the request as JSON.");
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "too_large", "The request is too large.");
  const text = await readCapped(request, maxBytes);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "bad_json", "The request is not valid JSON.");
  }
}

/** Reads the body as text, stopping as soon as it passes the limit, even with no Content-Length. */
async function readCapped(request: Request, maxBytes: number): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "too_large", "The request is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** True when a state-changing request comes from this site's own pages (a CSRF guard). */
export function isSameOrigin(request: Request, appOrigin: string): boolean {
  const origin = request.headers.get("origin");
  if (origin) return origin === appOrigin;
  return request.headers.get("sec-fetch-site") === "same-origin";
}

/** The caller's address for rate limiting, from the proxy's forwarded header. */
export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded ? forwarded.slice(0, 64) : "unknown";
}
