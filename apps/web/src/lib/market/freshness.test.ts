import assert from "node:assert/strict";
import { test } from "node:test";
import { FRESHNESS_POLICY, assessFreshness } from "./freshness";
import { NOW } from "./test-support";

const SECOND = 1000;

test("fresh when retrieved within 60 s and the source is under five minutes old", () => {
  const decision = assessFreshness({ retrievedAtMs: NOW - 59 * SECOND, sourceTimeMs: NOW - 299 * SECOND }, NOW);
  assert.deepEqual(decision, { fresh: true, reasons: [] });
});

test("the limits are inclusive: exactly 60 s and exactly five minutes are still fresh", () => {
  const decision = assessFreshness(
    { retrievedAtMs: NOW - FRESHNESS_POLICY.maxRetrievalAgeMs, sourceTimeMs: NOW - FRESHNESS_POLICY.maxSourceAgeMs },
    NOW,
  );
  assert.equal(decision.fresh, true);
});

test("stale once the retrieval is older than 60 s", () => {
  const decision = assessFreshness({ retrievedAtMs: NOW - 61 * SECOND, sourceTimeMs: NOW - 70 * SECOND }, NOW);
  assert.deepEqual(decision, { fresh: false, reasons: ["retrieval_too_old"] });
});

test("stale once the source is older than five minutes", () => {
  const decision = assessFreshness({ retrievedAtMs: NOW, sourceTimeMs: NOW - 301 * SECOND }, NOW);
  assert.deepEqual(decision, { fresh: false, reasons: ["source_too_old"] });
});

test("a source time in the future is rejected beyond a small clock tolerance", () => {
  assert.deepEqual(assessFreshness({ retrievedAtMs: NOW, sourceTimeMs: NOW + 10 * SECOND }, NOW), {
    fresh: false,
    reasons: ["source_in_future"],
  });
  assert.equal(assessFreshness({ retrievedAtMs: NOW, sourceTimeMs: NOW + 2 * SECOND }, NOW).fresh, true);
});

test("a retrieval time in the future is rejected", () => {
  const decision = assessFreshness({ retrievedAtMs: NOW + 10 * SECOND, sourceTimeMs: NOW }, NOW);
  assert.deepEqual(decision, { fresh: false, reasons: ["retrieval_in_future"] });
});

test("a missing source time is never treated as fresh", () => {
  assert.deepEqual(assessFreshness({ retrievedAtMs: NOW, sourceTimeMs: null }, NOW), {
    fresh: false,
    reasons: ["source_time_missing"],
  });
});

test("reports every reason at once", () => {
  const decision = assessFreshness({ retrievedAtMs: NOW - 120 * SECOND, sourceTimeMs: NOW - 600 * SECOND }, NOW);
  assert.deepEqual(decision, { fresh: false, reasons: ["retrieval_too_old", "source_too_old"] });
});
