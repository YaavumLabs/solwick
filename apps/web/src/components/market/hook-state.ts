import type { PriceView, SizingView } from "../../lib/market/handlers";
import type { ApiResult } from "./api";
import type { PriceState } from "./price-status";

/**
 * The state behind the market hooks, as pure functions. Each answer is stored with the key of the request it
 * answers, so a screen never shows an answer for inputs it no longer has: until its own answer arrives, it
 * shows "loading".
 */

// ── Price ────────────────────────────────────────────────────────────────────────────────────────────────

export interface PriceEntry {
  /** Which asset and simulation the price was read for. */
  readonly key: string;
  readonly state: PriceState;
  /** When the last manual refresh finished. Kept through automatic polls, so they never re-announce it. */
  readonly refreshedAtMs: number | null;
}

export interface PriceTiming {
  readonly requestedAtMs: number;
  readonly answeredAtMs: number;
  /** True when the visitor pressed Refresh. */
  readonly manual: boolean;
}

export function settlePrice(
  previous: PriceEntry | null,
  key: string,
  result: ApiResult<PriceView>,
  timing: PriceTiming,
): PriceEntry {
  const state: PriceState = result.ok
    ? { kind: "loaded", price: result.data, requestedAtMs: timing.requestedAtMs }
    : { kind: "failed", code: result.code, message: result.message };
  const kept = previous?.key === key ? previous.refreshedAtMs : null;
  return { key, state, refreshedAtMs: timing.manual ? timing.answeredAtMs : kept };
}

const LOADING: PriceState = Object.freeze({ kind: "loading" });

export function stateFor(entry: PriceEntry | null, key: string): PriceState {
  return entry?.key === key ? entry.state : LOADING;
}

// ── Sizing preview ───────────────────────────────────────────────────────────────────────────────────────

export type SizingState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading"; readonly previous: SizingView | null }
  | { readonly kind: "ready"; readonly view: SizingView }
  | { readonly kind: "failed"; readonly code: string; readonly message: string };

export interface SettledSizing {
  readonly key: string;
  readonly state: SizingState;
  /** The last preview that loaded, kept on screen while the next one loads. */
  readonly lastView: SizingView | null;
}

export function settleSizing(previous: SettledSizing | null, key: string, result: ApiResult<SizingView>): SettledSizing {
  if (result.ok) return { key, state: { kind: "ready", view: result.data }, lastView: result.data };
  return {
    key,
    state: { kind: "failed", code: result.code, message: result.message },
    lastView: previous?.lastView ?? null,
  };
}

/** @param key  The current request's key, or null while the inputs are incomplete. */
export function sizingStateFor(key: string | null, settled: SettledSizing | null): SizingState {
  if (key === null) return { kind: "idle" };
  if (settled?.key === key) return settled.state;
  return { kind: "loading", previous: settled?.lastView ?? null };
}

/** The preview to keep on screen: the ready one, or the last one while the next loads. */
export function shownView(sizing: SizingState): SizingView | null {
  if (sizing.kind === "ready") return sizing.view;
  if (sizing.kind === "loading") return sizing.previous;
  return null;
}
