import type { FreshnessDecision } from "./freshness";

/**
 * Demo controls, so the stale-price screen can be shown on demand (milestone M4: "the stale state can be
 * demonstrated").
 *
 * They are off unless the server sets `MARKET_DEMO_CONTROLS=1`. While they are on, a request may add
 * `simulate=stale`, and only that one response marks the price stale, with reason "simulated". The cached
 * reading, its real price and times, and every other visitor's responses are left alone. A simulated
 * request accepts a cached reading of any age, so it never makes an extra fetch from CoinGecko: with a
 * reading cached it fetches nothing, and with none it fetches once, exactly as a normal request would.
 */

export const DEMO_CONTROLS_ENV = "MARKET_DEMO_CONTROLS";

export type Simulation = "stale";

export const SIMULATED_STALE: FreshnessDecision = Object.freeze({
  fresh: false,
  reasons: Object.freeze(["simulated"] as const),
});

export function demoControlsEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env[DEMO_CONTROLS_ENV]?.trim() === "1";
}

/** The simulation a request asked for, or null. Anything but the exact text "stale" is ignored. */
export function readSimulation(value: unknown, enabled: boolean): Simulation | null {
  return enabled && value === "stale" ? "stale" : null;
}
