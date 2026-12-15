import { decimalFromNumber, parseDecimal, type Decimal } from "./decimal";

/**
 * A thin client for the two CoinGecko endpoints the app uses.
 *
 * - `/simple/price` by reviewed coin ID. Works without a key.
 * - `/onchain/simple/networks/solana/token_price/{mints}` by mainnet mint. Needs a Demo key.
 *
 * The Demo key travels in the `x-cg-demo-api-key` header and never in a URL, so it cannot leak into logs
 * or error messages. Identifiers come from the reviewed registry and are checked again here, so a
 * visitor can never steer the request.
 */

export const COINGECKO_API_BASE = "https://api.coingecko.com/api/v3";

/** CoinGecko's attribution terms ask for this wording and link wherever its data is shown. */
export const ATTRIBUTION = Object.freeze({
  text: "Powered by CoinGecko API",
  url: "https://www.coingecko.com/en/api",
});

const REQUEST_TIMEOUT_MS = 8_000;
/** The Demo plan accepts at most this many addresses in one onchain price request. */
const MAX_ONCHAIN_ADDRESSES = 30;
const COIN_ID = /^[a-z0-9-]{1,64}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const UNIX_TIME_TEXT = /^\d{1,16}$/;
const RETRY_AFTER_SECONDS = /^\d{1,6}$/;
/**
 * CoinGecko documents its timestamps as Unix seconds. A value this large can only be milliseconds
 * (as seconds it would be the year 33658), so it is read as milliseconds instead of being rejected.
 */
const MILLISECONDS_THRESHOLD = 1e12;
/** The latest time a JavaScript Date can hold. Anything later cannot be shown, so it is unknown. */
const MAX_DATE_MS = 8.64e15;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface CoinGeckoDeps {
  readonly fetch: FetchLike;
  /** CoinGecko Demo API key, or null to use the keyless public endpoint. */
  readonly apiKey: string | null;
}

export type QuoteSource = "simple" | "onchain";

export interface RawQuote {
  readonly priceUsd: Decimal;
  /** The provider's own time for the price: last trade (onchain) or last update (simple). */
  readonly sourceTimeMs: number | null;
  readonly volume24hUsd: Decimal | null;
  readonly totalReserveUsd: Decimal | null;
  readonly source: QuoteSource;
}

export type CoinGeckoErrorKind = "rate_limited" | "unauthorized" | "upstream" | "bad_response" | "network";

export class CoinGeckoError extends Error {
  readonly kind: CoinGeckoErrorKind;
  readonly status: number | null;
  /** From the Retry-After header of a 429, when CoinGecko sends one. */
  readonly retryAfterMs: number | null;

  constructor(
    kind: CoinGeckoErrorKind,
    message: string,
    options: { status?: number; retryAfterMs?: number | null; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "CoinGeckoError";
    this.kind = kind;
    this.status = options.status ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}

/** USD prices by CoinGecko coin ID. An ID with no usable price is left out of the result. */
export async function fetchSimplePrices(ids: readonly string[], deps: CoinGeckoDeps): Promise<Map<string, RawQuote>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  for (const id of unique) {
    if (!COIN_ID.test(id)) throw new RangeError("A CoinGecko coin ID is not in the reviewed format.");
  }

  const url = new URL(`${COINGECKO_API_BASE}/simple/price`);
  url.searchParams.set("ids", unique.join(","));
  url.searchParams.set("vs_currencies", "usd");
  url.searchParams.set("include_24hr_vol", "true");
  url.searchParams.set("include_last_updated_at", "true");
  const body = await requestJson(url, deps);

  const quotes = new Map<string, RawQuote>();
  for (const id of unique) {
    const entry = ownValue(body, id);
    if (!isRecord(entry)) continue;
    const priceUsd = readPrice(entry.usd);
    if (!priceUsd) continue;
    quotes.set(id, {
      priceUsd,
      sourceTimeMs: readUnixTime(entry.last_updated_at),
      volume24hUsd: readAmount(entry.usd_24h_vol),
      totalReserveUsd: null,
      source: "simple",
    });
  }
  return quotes;
}

/** USD prices by Solana mainnet mint, from DEX pools. A mint with no usable price is left out of the result. */
export async function fetchOnchainPrices(mints: readonly string[], deps: CoinGeckoDeps): Promise<Map<string, RawQuote>> {
  const unique = [...new Set(mints)];
  if (unique.length === 0) return new Map();
  if (unique.length > MAX_ONCHAIN_ADDRESSES) {
    throw new RangeError(`At most ${MAX_ONCHAIN_ADDRESSES} mints can be priced in one request.`);
  }
  for (const mint of unique) {
    if (!SOLANA_ADDRESS.test(mint)) throw new RangeError("A mint is not a Solana address.");
  }

  const url = new URL(`${COINGECKO_API_BASE}/onchain/simple/networks/solana/token_price/${unique.join(",")}`);
  url.searchParams.set("include_24hr_vol", "true");
  url.searchParams.set("include_total_reserve_in_usd", "true");
  url.searchParams.set("include_inactive_source", "false");
  const body = await requestJson(url, deps);

  const data = ownValue(body, "data");
  const attributes = isRecord(data) ? ownValue(data, "attributes") : undefined;
  if (!isRecord(attributes)) throw new CoinGeckoError("bad_response", "CoinGecko's onchain price response had no attributes.");

  const field = (name: string, mint: string): unknown => {
    const values = ownValue(attributes, name);
    return isRecord(values) ? ownValue(values, mint) : undefined;
  };

  const quotes = new Map<string, RawQuote>();
  for (const mint of unique) {
    const priceUsd = readPrice(field("token_prices", mint));
    if (!priceUsd) continue;
    quotes.set(mint, {
      priceUsd,
      sourceTimeMs: readUnixTime(field("last_trade_timestamp", mint)),
      volume24hUsd: readAmount(field("h24_volume_usd", mint)),
      totalReserveUsd: readAmount(field("total_reserve_in_usd", mint)),
      source: "onchain",
    });
  }
  return quotes;
}

async function requestJson(url: URL, deps: CoinGeckoDeps): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (deps.apiKey) headers["x-cg-demo-api-key"] = deps.apiKey;

  let response: Response;
  try {
    response = await deps.fetch(url.toString(), {
      headers,
      cache: "no-store",
      // fetch would send the key header on to a redirect target, so a redirect is treated as a failure.
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new CoinGeckoError("network", "Could not reach CoinGecko.", { cause });
  }

  if (!response.ok) {
    await discardBody(response);
    throw errorForStatus(response);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (cause) {
    throw new CoinGeckoError("bad_response", "CoinGecko sent a response that is not JSON.", { cause });
  }
  if (!isRecord(body)) throw new CoinGeckoError("bad_response", "CoinGecko sent an unexpected response shape.");
  return body;
}

function errorForStatus(response: Response): CoinGeckoError {
  const { status } = response;
  if (status === 429) {
    return new CoinGeckoError("rate_limited", "CoinGecko rate limit reached.", {
      status,
      retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
    });
  }
  if (status === 401 || status === 403) {
    return new CoinGeckoError("unauthorized", `CoinGecko refused the request (HTTP ${status}). Check the Demo API key.`, {
      status,
    });
  }
  return new CoinGeckoError("upstream", `CoinGecko returned HTTP ${status}.`, { status });
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The body is unused; failing to release it early only delays garbage collection.
  }
}

/** Retry-After in delta seconds. An HTTP-date or anything else falls back to the service's own backoff. */
function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return RETRY_AFTER_SECONDS.test(trimmed) ? Number(trimmed) * 1000 : null;
}

/** A price must be a positive decimal. Zero or missing means CoinGecko has no price, never a price of zero. */
function readPrice(value: unknown): Decimal | null {
  const price = readAmount(value);
  return price && price.units > 0n ? price : null;
}

/** CoinGecko sends numbers on /simple/price and strings on the onchain endpoints. Accept either. */
function readAmount(value: unknown): Decimal | null {
  if (typeof value === "number") return decimalFromNumber(value);
  if (typeof value === "string") return parseDecimal(value.trim());
  return null;
}

function readUnixTime(value: unknown): number | null {
  let time: number;
  if (typeof value === "number" && Number.isSafeInteger(value)) time = value;
  else if (typeof value === "string" && UNIX_TIME_TEXT.test(value.trim())) time = Number(value.trim());
  else return null;
  if (time <= 0) return null;
  const timeMs = time >= MILLISECONDS_THRESHOLD ? time : time * 1000;
  return timeMs <= MAX_DATE_MS ? timeMs : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads only the object's own keys, so a key such as `__proto__` can never reach the prototype. */
function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}
