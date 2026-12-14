import { ATTRIBUTION } from "./coingecko";
import { toPlainString, type Decimal } from "./decimal";
import { FRESHNESS_POLICY, assessFreshness, type FreshnessDecision, type StaleReason } from "./freshness";
import type { PricedAsset } from "./registry";
import { parsePriceQuery, parseSizingRequest } from "./requests";
import { PriceUnavailableError, type MarketDataService, type PriceObservation } from "./service";
import { previewSizing, type SizingError, type SizingPreview } from "./sizing";

/**
 * The market data API, independent of Next.js so it can be tested directly. The route files only read
 * the request and turn a HandlerResult into a Response.
 *
 * Every response uses one envelope: `{ success, data, error }`.
 */

/** Largest sizing request body accepted. A valid body is well under 1 KB. */
export const MAX_BODY_BYTES = 4096;

const UNAVAILABLE_MESSAGE =
  "No CoinGecko price is available right now, so USD entry and recommendations are off. Exact token amounts still work.";
const STALE_MESSAGE =
  "The latest CoinGecko price is older than the freshness limit, so USD entry and recommendations are off. Exact token amounts still work.";

export interface ApiError {
  readonly code: string;
  readonly message: string;
}

export type ApiBody<T> =
  | { readonly success: true; readonly data: T; readonly error: null }
  | { readonly success: false; readonly data: null; readonly error: ApiError };

export interface HandlerResult<T> {
  readonly status: number;
  readonly body: ApiBody<T>;
}

export interface HandlerDeps {
  readonly service: MarketDataService;
  readonly assets: readonly PricedAsset[];
  readonly now: () => number;
  /** Told about unexpected failures, for server-side logs. Visitors get a generic message. */
  readonly onError?: (error: unknown) => void;
}

export interface PriceView {
  readonly asset: string;
  readonly priceUsd: string;
  readonly source: PriceObservation["source"];
  readonly sourceTime: string | null;
  readonly retrievedAt: string;
  readonly volume24hUsd: string | null;
  readonly totalReserveUsd: string | null;
  readonly freshness: {
    readonly fresh: boolean;
    readonly reasons: readonly StaleReason[];
    readonly maxRetrievalAgeSeconds: number;
    readonly maxSourceAgeSeconds: number;
  };
  readonly reference: {
    readonly coingeckoId: string;
    readonly mainnetMint: string | null;
    readonly isTestToken: boolean;
    readonly note: string | null;
  };
  readonly attribution: { readonly text: string; readonly url: string };
}

export interface SizingView {
  readonly preview: SizingPreview;
  /** The price the preview used, or null when none was available. */
  readonly price: PriceView | null;
}

const SIZING_ERRORS: Record<SizingError, { status: number; message: string }> = {
  price_unavailable: { status: 503, message: UNAVAILABLE_MESSAGE },
  price_stale: { status: 503, message: STALE_MESSAGE },
  share_too_small: { status: 422, message: "The budget is too small to give every guest at least one base unit." },
  budget_too_large: { status: 422, message: "The budget is larger than one token account can hold." },
};

/** GET /api/market/price?asset=SYMBOL */
export async function handlePriceRequest(params: URLSearchParams, deps: HandlerDeps): Promise<HandlerResult<PriceView>> {
  const query = parsePriceQuery(params, deps.assets);
  if (!query.ok) return failure(400, "invalid_request", query.message);

  try {
    const observation = await deps.service.getObservation(query.value.asset.symbol);
    return success(priceView(observation, query.value.asset, assessFreshness(observation, deps.now())));
  } catch (error) {
    if (error instanceof PriceUnavailableError) return failure(503, "price_unavailable", UNAVAILABLE_MESSAGE);
    return unexpected(error, deps);
  }
}

/**
 * POST /api/market/sizing. `bodyText` is the raw request body, or null when it was larger than
 * MAX_BODY_BYTES and was not read.
 */
export async function handleSizingRequest(bodyText: string | null, deps: HandlerDeps): Promise<HandlerResult<SizingView>> {
  if (bodyText === null || new TextEncoder().encode(bodyText).byteLength > MAX_BODY_BYTES) {
    return failure(413, "body_too_large", `The request body must be at most ${MAX_BODY_BYTES} bytes.`);
  }

  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return failure(400, "invalid_json", "The request body must be JSON.");
  }

  const request = parseSizingRequest(body, deps.assets);
  if (!request.ok) return failure(400, "invalid_request", request.message);
  const { asset, budget, guestCount, minimumUsd } = request.value;

  try {
    const observation = await readObservation(asset.symbol, deps);
    const price = observation === null ? null : { observation, freshness: assessFreshness(observation, deps.now()) };

    const result = previewSizing({ budget, guestCount, minimumUsd, decimals: asset.decimals }, price);
    if (!result.ok) {
      const { status, message } = SIZING_ERRORS[result.error];
      return failure(status, result.error, message);
    }
    return success({
      preview: result.preview,
      price: price === null ? null : priceView(price.observation, asset, price.freshness),
    });
  } catch (error) {
    return unexpected(error, deps);
  }
}

/** Reads a request body up to `maxBytes`. Returns null, without reading the rest, when it is larger. */
export async function readBodyText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) return null;
  if (request.body === null) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export function toJsonResponse<T>(result: HandlerResult<T>): Response {
  return Response.json(result.body, { status: result.status, headers: { "cache-control": "no-store" } });
}

async function readObservation(symbol: string, deps: HandlerDeps): Promise<PriceObservation | null> {
  try {
    return await deps.service.getObservation(symbol);
  } catch (error) {
    if (error instanceof PriceUnavailableError) return null;
    throw error;
  }
}

function priceView(observation: PriceObservation, asset: PricedAsset, freshness: FreshnessDecision): PriceView {
  return {
    asset: observation.asset,
    priceUsd: toPlainString(observation.priceUsd),
    source: observation.source,
    sourceTime: observation.sourceTimeMs === null ? null : new Date(observation.sourceTimeMs).toISOString(),
    retrievedAt: new Date(observation.retrievedAtMs).toISOString(),
    volume24hUsd: plainOrNull(observation.volume24hUsd),
    totalReserveUsd: plainOrNull(observation.totalReserveUsd),
    freshness: {
      fresh: freshness.fresh,
      reasons: freshness.reasons,
      maxRetrievalAgeSeconds: FRESHNESS_POLICY.maxRetrievalAgeMs / 1000,
      maxSourceAgeSeconds: FRESHNESS_POLICY.maxSourceAgeMs / 1000,
    },
    reference: {
      coingeckoId: observation.coingeckoId,
      mainnetMint: observation.referenceMint,
      isTestToken: asset.isTestToken,
      note: asset.note,
    },
    attribution: { text: ATTRIBUTION.text, url: ATTRIBUTION.url },
  };
}

function plainOrNull(value: Decimal | null): string | null {
  return value === null ? null : toPlainString(value);
}

function success<T>(data: T): HandlerResult<T> {
  return { status: 200, body: { success: true, data, error: null } };
}

function failure<T>(status: number, code: string, message: string): HandlerResult<T> {
  return { status, body: { success: false, data: null, error: { code, message } } };
}

function unexpected<T>(error: unknown, deps: HandlerDeps): HandlerResult<T> {
  deps.onError?.(error);
  return failure(500, "internal_error", "Something went wrong while reading market data.");
}
