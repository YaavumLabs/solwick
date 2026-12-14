"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { requestPrice } from "./api";
import { describePrice, type PriceDescription, type PriceState } from "./price-status";

/**
 * The live price for one asset, read from `/api/market/price`.
 *
 * Every read goes through the server's 20 s cache, so polling and Refresh never reach CoinGecko directly.
 * The clock ticks each second so "updated 12 s ago" stays true while the page is open.
 */

/** How often an open, visible page re-reads the price. */
export const PRICE_POLL_MS = 30_000;
const CLOCK_TICK_MS = 1_000;

export interface MarketPrice {
  readonly state: PriceState;
  readonly description: PriceDescription;
  readonly refreshing: boolean;
  /** Re-reads the price from the server. */
  readonly refresh: () => void;
}

export function useMarketPrice(asset: string, options: { readonly simulate?: boolean } = {}): MarketPrice {
  const simulate = options.simulate === true;
  const [state, setState] = useState<PriceState>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const controllerRef = useRef<AbortController | null>(null);

  /** Starts a read, cancelling any read still in flight. State changes only when the answer arrives. */
  const load = useCallback((): void => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    void requestPrice(asset, { simulate, signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      const receivedAtMs = Date.now();
      setNowMs(receivedAtMs);
      setState(
        result.ok
          ? { kind: "loaded", price: result.data, receivedAtMs }
          : { kind: "failed", code: result.code, message: result.message },
      );
      setRefreshing(false);
    });
  }, [asset, simulate]);

  useEffect(() => {
    load();
    const readIfVisible = (): void => {
      if (document.visibilityState === "visible") load();
    };
    const poll = window.setInterval(readIfVisible, PRICE_POLL_MS);
    const tick = window.setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    document.addEventListener("visibilitychange", readIfVisible);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", readIfVisible);
      controllerRef.current?.abort();
    };
  }, [load]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    load();
  }, [load]);

  return { state, description: describePrice(state, nowMs), refreshing, refresh };
}
