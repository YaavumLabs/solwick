/**
 * When a price may drive a USD decision (brief section 5, "Fresh" and "Stale or missing").
 *
 * A reading is fresh only if the app fetched it recently and the provider's own timestamp (latest trade
 * or price update) is recent too. A missing provider timestamp is not fresh: the app never assumes.
 */

export interface FreshnessPolicy {
  /** Oldest the app's own retrieval may be. */
  readonly maxRetrievalAgeMs: number;
  /** Oldest the provider's timestamp may be. */
  readonly maxSourceAgeMs: number;
  /** How far ahead of the server clock a timestamp may sit before it counts as in the future. */
  readonly futureToleranceMs: number;
}

export const FRESHNESS_POLICY: FreshnessPolicy = Object.freeze({
  maxRetrievalAgeMs: 60_000,
  maxSourceAgeMs: 5 * 60_000,
  futureToleranceMs: 5_000,
});

export type StaleReason =
  | "retrieval_too_old"
  | "retrieval_in_future"
  | "source_too_old"
  | "source_in_future"
  | "source_time_missing"
  /** Set only by the demo controls (`demo.ts`), never by `assessFreshness`. */
  | "simulated";

export interface FreshnessDecision {
  readonly fresh: boolean;
  readonly reasons: readonly StaleReason[];
}

export interface ReadingTimes {
  readonly retrievedAtMs: number;
  readonly sourceTimeMs: number | null;
}

export function assessFreshness(
  times: ReadingTimes,
  nowMs: number,
  policy: FreshnessPolicy = FRESHNESS_POLICY,
): FreshnessDecision {
  const retrieval = ageReason(times.retrievedAtMs, nowMs, policy.maxRetrievalAgeMs, policy, {
    tooOld: "retrieval_too_old",
    inFuture: "retrieval_in_future",
  });
  const source =
    times.sourceTimeMs === null
      ? "source_time_missing"
      : ageReason(times.sourceTimeMs, nowMs, policy.maxSourceAgeMs, policy, {
          tooOld: "source_too_old",
          inFuture: "source_in_future",
        });
  const reasons = [retrieval, source].filter((reason): reason is StaleReason => reason !== null);
  return { fresh: reasons.length === 0, reasons };
}

function ageReason(
  timeMs: number,
  nowMs: number,
  maxAgeMs: number,
  policy: FreshnessPolicy,
  labels: { tooOld: StaleReason; inFuture: StaleReason },
): StaleReason | null {
  if (timeMs > nowMs + policy.futureToleranceMs) return labels.inFuture;
  if (nowMs - timeMs > maxAgeMs) return labels.tooOld;
  return null;
}
