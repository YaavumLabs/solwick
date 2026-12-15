import type { PriceView } from "../../lib/market/handlers";
import type { AmountMode } from "./api";

/**
 * What the screen says about the current price, and whether USD entry is allowed.
 *
 * The server decides freshness. The only judgement made here is a safe one: a price left on screen past
 * the server's own limit is treated as needing a refresh, so an old reading is never offered as fresh.
 */

export type PriceState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly code: string; readonly message: string }
  | {
      readonly kind: "loaded";
      readonly price: PriceView;
      /** When this browser asked for the price. Ages count from here, so network delay makes a price look older, never younger. */
      readonly requestedAtMs: number;
    };

export type PriceStatus = "loading" | "fresh" | "stale" | "expired" | "unavailable" | "error";

export interface PriceDescription {
  readonly status: PriceStatus;
  /** A short word for the status, shown next to an icon so it never relies on colour. */
  readonly label: string;
  readonly usdAllowed: boolean;
  readonly message: string | null;
  readonly simulated: boolean;
  /** Age of CoinGecko's own time for the price, by the server's clock. */
  readonly sourceAgeMs: number | null;
  /** Age of the server's retrieval from CoinGecko, by the server's clock. */
  readonly retrievalAgeMs: number | null;
}

const EXPIRED_MESSAGE =
  "This price is older than the freshness limit. Refresh it to use USD entry and recommendations. Exact token amounts still work.";
const UNREADABLE_MESSAGE =
  "The time on this price could not be read. Refresh it to use USD entry and recommendations. Exact token amounts still work.";

function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

export function describePrice(state: PriceState, nowMs: number): PriceDescription {
  if (state.kind === "loading") return blank("loading", "Loading price", null);
  if (state.kind === "failed") {
    return state.code === "price_unavailable"
      ? blank("unavailable", "Unavailable", state.message)
      : blank("error", "Price error", state.message);
  }

  const { price, requestedAtMs } = state;
  const servedMs = Date.parse(price.servedAt);
  const elapsedMs = Math.max(0, nowMs - requestedAtMs);
  const retrievalAgeMs = finiteOrNull(servedMs - Date.parse(price.retrievedAt) + elapsedMs);
  const sourceAgeMs =
    price.sourceTime === null ? null : finiteOrNull(servedMs - Date.parse(price.sourceTime) + elapsedMs);
  const ages = { sourceAgeMs, retrievalAgeMs, simulated: price.simulated };

  if (!price.freshness.fresh) {
    const label = price.simulated ? "Stale (simulated)" : "Stale";
    return { status: "stale", label, usdAllowed: false, message: price.freshness.message, ...ages };
  }
  // A time that cannot be read gives no age, so the price cannot be shown to be fresh.
  if (retrievalAgeMs === null || (price.sourceTime !== null && sourceAgeMs === null)) {
    return { status: "expired", label: "Refresh needed", usdAllowed: false, message: UNREADABLE_MESSAGE, ...ages };
  }
  const tooOld =
    retrievalAgeMs > price.freshness.maxRetrievalAgeSeconds * 1000 ||
    (sourceAgeMs !== null && sourceAgeMs > price.freshness.maxSourceAgeSeconds * 1000);
  if (tooOld) return { status: "expired", label: "Refresh needed", usdAllowed: false, message: EXPIRED_MESSAGE, ...ages };
  return { status: "fresh", label: "Fresh", usdAllowed: true, message: null, ...ages };
}

/** The mode to use: USD only while USD entry is allowed, otherwise exact tokens. */
export function effectiveMode(mode: AmountMode, usdAllowed: boolean): AmountMode {
  return usdAllowed ? mode : "tokens";
}

function blank(status: PriceStatus, label: string, message: string | null): PriceDescription {
  return { status, label, usdAllowed: false, message, simulated: false, sourceAgeMs: null, retrievalAgeMs: null };
}
