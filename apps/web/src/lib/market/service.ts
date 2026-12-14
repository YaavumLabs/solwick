import {
  CoinGeckoError,
  fetchOnchainPrices,
  fetchSimplePrices,
  type CoinGeckoDeps,
  type FetchLike,
  type QuoteSource,
  type RawQuote,
} from "./coingecko";
import type { Decimal } from "./decimal";
import { findAsset, type PricedAsset } from "./registry";

/**
 * The server-side market data service (milestone M4).
 *
 * - Caches each asset's latest observation, so page views do not each call CoinGecko.
 * - Coalesces simultaneous reads of the same asset into one upstream request.
 * - Batches assets priced by coin ID (such as SOL and USDC) into one request.
 * - Cools down after any CoinGecko failure (429, refused key, 5xx, timeout), using Retry-After when
 *   CoinGecko sends a longer one, and remembers an unlisted asset for a minute. Visitor traffic therefore
 *   never turns into back-to-back upstream calls, even while CoinGecko is failing.
 * - Keeps serving the last observation when CoinGecko fails or stops listing an asset. The observation
 *   keeps its own retrieval and source times, so the freshness check decides whether it may still drive a
 *   USD decision.
 */

/** How long an observation is served from cache before a normal read fetches again. */
export const CACHE_TTL_MS = 20_000;
/**
 * The shortest interval between two successful fetches of one asset, even when a server-side caller asks
 * for a refresh. Failed fetches are spaced by the cooldown below instead.
 */
export const MIN_REFRESH_INTERVAL_MS = 10_000;
/** First cooldown after a failed request. It doubles with each further failure, up to the max. */
export const BACKOFF_BASE_MS = 15_000;
export const BACKOFF_MAX_MS = 120_000;
/** Longest cooldown honoured from a Retry-After header. */
export const MAX_RETRY_AFTER_MS = 600_000;
/** How long an asset CoinGecko did not list is answered from memory before it is asked for again. */
export const NOT_LISTED_RETRY_MS = 60_000;

export interface PriceObservation {
  readonly asset: string;
  readonly coingeckoId: string;
  readonly referenceMint: string | null;
  readonly source: QuoteSource;
  readonly priceUsd: Decimal;
  readonly sourceTimeMs: number | null;
  readonly retrievedAtMs: number;
  readonly volume24hUsd: Decimal | null;
  readonly totalReserveUsd: Decimal | null;
}

export type UnavailableReason = "rate_limited" | "upstream" | "not_listed";

/** No observation exists for the asset: show "Unavailable" and keep exact-unit flows working. */
export class PriceUnavailableError extends Error {
  readonly asset: string;
  readonly reason: UnavailableReason;

  constructor(asset: string, reason: UnavailableReason) {
    super(`No price is available for ${asset} (${reason}).`);
    this.name = "PriceUnavailableError";
    this.asset = asset;
    this.reason = reason;
  }
}

/** The symbol is not in the reviewed registry. Nothing is fetched for it. */
export class UnknownAssetError extends Error {
  constructor() {
    super("The asset is not in the reviewed registry.");
    this.name = "UnknownAssetError";
  }
}

export interface ObservationOptions {
  /** Oldest cached observation the caller accepts. 0 asks for a new fetch, subject to the refresh floor. */
  readonly maxAgeMs?: number;
}

export interface MarketDataService {
  /** The asset's latest observation. Rejects with PriceUnavailableError when there is none. */
  getObservation(symbol: string, options?: ObservationOptions): Promise<PriceObservation>;
  /** Observations for several assets in as few requests as possible. Unavailable assets are left out. */
  getObservations(symbols: readonly string[], options?: ObservationOptions): Promise<Map<string, PriceObservation>>;
}

export interface MarketDataServiceDeps {
  readonly assets: readonly PricedAsset[];
  readonly apiKey: string | null;
  readonly fetch: FetchLike;
  readonly now: () => number;
  /** Told about every CoinGecko failure, for server-side logs. Never shown to visitors. */
  readonly onUpstreamError?: (error: CoinGeckoError) => void;
}

type Outcome = PriceObservation | PriceUnavailableError;

export function createMarketDataService(deps: MarketDataServiceDeps): MarketDataService {
  const coinGecko: CoinGeckoDeps = { fetch: deps.fetch, apiKey: deps.apiKey };
  const cache = new Map<string, PriceObservation>();
  const inFlight = new Map<string, Promise<PriceObservation>>();
  const notListedUntilMs = new Map<string, number>();
  let cooldownUntilMs = 0;
  let cooldownReason: UnavailableReason = "upstream";
  let consecutiveFailures = 0;

  function resolveAssets(symbols: readonly string[]): PricedAsset[] {
    return symbols.map((symbol) => {
      const asset = findAsset(deps.assets, symbol);
      if (!asset) throw new UnknownAssetError();
      return asset;
    });
  }

  /** Starts or joins the work for each asset and returns one promise per asset symbol. */
  function observe(assets: readonly PricedAsset[], maxAgeMs: number): Map<string, Promise<PriceObservation>> {
    const nowMs = deps.now();
    const acceptedAgeMs = Math.max(maxAgeMs, MIN_REFRESH_INTERVAL_MS);
    const results = new Map<string, Promise<PriceObservation>>();
    const toFetch: PricedAsset[] = [];

    for (const asset of assets) {
      if (results.has(asset.symbol)) continue;
      const cached = cache.get(asset.symbol);
      const pending = inFlight.get(asset.symbol);
      if (cached && nowMs - cached.retrievedAtMs < acceptedAgeMs) {
        results.set(asset.symbol, Promise.resolve(cached));
      } else if (pending) {
        results.set(asset.symbol, pending);
      } else if (nowMs < cooldownUntilMs) {
        results.set(asset.symbol, cachedOrUnavailable(asset, cached, cooldownReason));
      } else if (nowMs < (notListedUntilMs.get(asset.symbol) ?? 0)) {
        results.set(asset.symbol, cachedOrUnavailable(asset, cached, "not_listed"));
      } else {
        toFetch.push(asset);
      }
    }

    if (toFetch.length > 0) {
      const batch = load(toFetch);
      for (const asset of toFetch) {
        const promise = batch.then((outcomes) => unwrap(outcomes.get(asset.symbol), asset));
        const release = (): void => {
          if (inFlight.get(asset.symbol) === promise) inFlight.delete(asset.symbol);
        };
        promise.then(release, release);
        inFlight.set(asset.symbol, promise);
        results.set(asset.symbol, promise);
      }
    }
    return results;
  }

  async function load(assets: readonly PricedAsset[]): Promise<Map<string, Outcome>> {
    const outcomes = new Map<string, Outcome>();
    try {
      const quotes = await fetchQuotes(assets);
      consecutiveFailures = 0;
      const retrievedAtMs = deps.now();
      for (const asset of assets) {
        const quote = quotes.get(asset.symbol);
        if (!quote) {
          notListedUntilMs.set(asset.symbol, retrievedAtMs + NOT_LISTED_RETRY_MS);
          outcomes.set(asset.symbol, cache.get(asset.symbol) ?? new PriceUnavailableError(asset.symbol, "not_listed"));
          continue;
        }
        notListedUntilMs.delete(asset.symbol);
        const observation = toObservation(asset, quote, retrievedAtMs);
        cache.set(asset.symbol, observation);
        outcomes.set(asset.symbol, observation);
      }
    } catch (error) {
      if (!(error instanceof CoinGeckoError)) throw error;
      const reason = error.kind === "rate_limited" ? "rate_limited" : "upstream";
      startCooldown(reason, error.retryAfterMs);
      for (const asset of assets) {
        outcomes.set(asset.symbol, cache.get(asset.symbol) ?? new PriceUnavailableError(asset.symbol, reason));
      }
    }
    return outcomes;
  }

  /** Onchain by mint when a key is set, then the simple endpoint by coin ID for anything still unpriced. */
  async function fetchQuotes(assets: readonly PricedAsset[]): Promise<Map<string, RawQuote>> {
    const quotes = new Map<string, RawQuote>();
    const byMint = deps.apiKey ? assets.filter((asset) => asset.mainnetMint !== null) : [];
    if (byMint.length > 0) {
      try {
        const onchain = await fetchOnchainPrices(byMint.map((asset) => asset.mainnetMint ?? ""), coinGecko);
        for (const asset of byMint) {
          const quote = onchain.get(asset.mainnetMint ?? "");
          if (quote) quotes.set(asset.symbol, quote);
        }
      } catch (error) {
        if (!(error instanceof CoinGeckoError)) throw error;
        deps.onUpstreamError?.(error);
        // A rate limit applies to the whole key, so the simple endpoint would be refused too.
        if (error.kind === "rate_limited") throw error;
      }
    }

    const remaining = assets.filter((asset) => !quotes.has(asset.symbol));
    if (remaining.length > 0) {
      let simple: Map<string, RawQuote>;
      try {
        simple = await fetchSimplePrices(remaining.map((asset) => asset.coingeckoId), coinGecko);
      } catch (error) {
        if (error instanceof CoinGeckoError) deps.onUpstreamError?.(error);
        throw error;
      }
      for (const asset of remaining) {
        const quote = simple.get(asset.coingeckoId);
        if (quote) quotes.set(asset.symbol, quote);
      }
    }
    return quotes;
  }

  /** Waits the exponential backoff, or a longer Retry-After. A shorter one (even 0) never cuts the backoff. */
  function startCooldown(reason: UnavailableReason, retryAfterMs: number | null): void {
    consecutiveFailures += 1;
    const backoffMs = Math.min(BACKOFF_BASE_MS * 2 ** (consecutiveFailures - 1), BACKOFF_MAX_MS);
    const cooldownMs = Math.min(Math.max(retryAfterMs ?? 0, backoffMs), MAX_RETRY_AFTER_MS);
    cooldownUntilMs = deps.now() + cooldownMs;
    cooldownReason = reason;
  }

  return {
    async getObservation(symbol, options) {
      const [asset] = resolveAssets([symbol]);
      const promise = observe([asset], options?.maxAgeMs ?? CACHE_TTL_MS).get(asset.symbol);
      if (!promise) throw new PriceUnavailableError(asset.symbol, "upstream");
      return promise;
    },

    async getObservations(symbols, options) {
      const assets = resolveAssets(symbols);
      const pending = observe(assets, options?.maxAgeMs ?? CACHE_TTL_MS);
      const settled = await Promise.allSettled(
        [...pending].map(async ([symbol, promise]) => [symbol, await promise] as const),
      );
      const observations = new Map<string, PriceObservation>();
      for (const result of settled) {
        if (result.status === "fulfilled") observations.set(result.value[0], result.value[1]);
        else if (!(result.reason instanceof PriceUnavailableError)) throw result.reason;
      }
      return observations;
    },
  };
}

function toObservation(asset: PricedAsset, quote: RawQuote, retrievedAtMs: number): PriceObservation {
  return {
    asset: asset.symbol,
    coingeckoId: asset.coingeckoId,
    referenceMint: asset.mainnetMint,
    source: quote.source,
    priceUsd: quote.priceUsd,
    sourceTimeMs: quote.sourceTimeMs,
    retrievedAtMs,
    volume24hUsd: quote.volume24hUsd,
    totalReserveUsd: quote.totalReserveUsd,
  };
}

function cachedOrUnavailable(
  asset: PricedAsset,
  cached: PriceObservation | undefined,
  reason: UnavailableReason,
): Promise<PriceObservation> {
  return cached ? Promise.resolve(cached) : Promise.reject(new PriceUnavailableError(asset.symbol, reason));
}

function unwrap(outcome: Outcome | undefined, asset: PricedAsset): PriceObservation {
  if (outcome === undefined) throw new PriceUnavailableError(asset.symbol, "upstream");
  if (outcome instanceof PriceUnavailableError) throw outcome;
  return outcome;
}
