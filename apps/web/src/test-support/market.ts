import { PRICE_VIEW } from "../components/market/test-fixtures";
import type { DropMarket } from "../lib/drops/budget";
import type { PriceView } from "../lib/market/handlers";

/**
 * A stand-in for the CoinGecko-backed price the gift services read. Tests set the price view it returns
 * (or null for "no price"), and can see what each request asked for.
 */
export interface FakeMarket extends DropMarket {
  view: PriceView | null;
  /** When set, the next read throws it, as an unexpected failure would. */
  failWith: Error | null;
  readonly calls: { symbol: string; simulate: boolean }[];
}

/** A fresh price view for DEMO-BONK at the brief's $0.00000187, with any fields replaced. */
export function priceView(overrides: Partial<PriceView> = {}): PriceView {
  return { ...PRICE_VIEW, ...overrides };
}

/** The same price, judged stale (too old), as the market service would report it. */
export function stalePriceView(overrides: Partial<PriceView> = {}): PriceView {
  return priceView({
    freshness: { ...PRICE_VIEW.freshness, fresh: false, reasons: ["retrieval_too_old"], message: "The latest CoinGecko price is older than the freshness limit." },
    ...overrides,
  });
}

export function fakeMarket(view: PriceView | null = priceView()): FakeMarket {
  const market: FakeMarket = {
    view,
    failWith: null,
    calls: [],
    price: async (symbol, options) => {
      market.calls.push({ symbol, simulate: options.simulate });
      if (market.failWith) {
        const error = market.failWith;
        market.failWith = null;
        throw error;
      }
      if (market.view === null) return null;
      return options.simulate
        ? { ...market.view, simulated: true, freshness: { ...market.view.freshness, fresh: false, reasons: ["simulated"], message: "Simulated stale price." } }
        : market.view;
    },
  };
  return market;
}
