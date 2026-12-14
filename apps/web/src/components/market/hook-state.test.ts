import assert from "node:assert/strict";
import { test } from "node:test";
import { settlePrice, settleSizing, shownView, sizingStateFor, stateFor, type PriceEntry } from "./hook-state";
import { PRICE_VIEW, SIZING_VIEW } from "./test-fixtures";

const OK_PRICE = { ok: true as const, data: PRICE_VIEW };
const OK_SIZING = { ok: true as const, data: SIZING_VIEW };
const FAILED = { ok: false as const, code: "price_stale", message: "Stale." };
const TIMING = { requestedAtMs: 100, answeredAtMs: 250, manual: false };

test("a price belongs to the asset and simulation it was asked for; others show as loading", () => {
  const entry = settlePrice(null, "DEMO-BONK|false", OK_PRICE, TIMING);
  assert.deepEqual(entry.state, { kind: "loaded", price: PRICE_VIEW, requestedAtMs: 100 });
  assert.equal(stateFor(entry, "DEMO-BONK|false"), entry.state);
  assert.deepEqual(stateFor(entry, "DEMO-BONK|true"), { kind: "loading" }, "turning simulation on hides the old price");
  assert.deepEqual(stateFor(null, "DEMO-BONK|false"), { kind: "loading" });
});

test("a failed price read keeps its code and message", () => {
  assert.deepEqual(settlePrice(null, "k", FAILED, TIMING).state, { kind: "failed", code: "price_stale", message: "Stale." });
});

test("a manual refresh is remembered until the next one, so polls never re-announce it", () => {
  const refreshed = settlePrice(null, "k", OK_PRICE, { ...TIMING, manual: true });
  assert.equal(refreshed.refreshedAtMs, 250);
  const polled: PriceEntry = settlePrice(refreshed, "k", OK_PRICE, { requestedAtMs: 300, answeredAtMs: 400, manual: false });
  assert.equal(polled.refreshedAtMs, 250);
  assert.equal(settlePrice(refreshed, "other", OK_PRICE, TIMING).refreshedAtMs, null, "a new key starts afresh");
});

test("the sizing preview is idle without input, loading until its own answer arrives, then ready", () => {
  assert.deepEqual(sizingStateFor(null, null), { kind: "idle" });
  assert.deepEqual(sizingStateFor("a", null), { kind: "loading", previous: null });

  const settled = settleSizing(null, "a", OK_SIZING);
  assert.deepEqual(sizingStateFor("a", settled), { kind: "ready", view: SIZING_VIEW });
  assert.deepEqual(sizingStateFor("b", settled), { kind: "loading", previous: SIZING_VIEW }, "keeps the last view on screen");
});

test("a failed preview keeps the last good view for the next load, but shows its own failure", () => {
  const good = settleSizing(null, "a", OK_SIZING);
  const failed = settleSizing(good, "b", FAILED);
  assert.deepEqual(sizingStateFor("b", failed), { kind: "failed", code: "price_stale", message: "Stale." });
  assert.deepEqual(sizingStateFor("c", failed), { kind: "loading", previous: SIZING_VIEW });
});

test("the view on screen is the ready one, or the last one while loading", () => {
  assert.equal(shownView({ kind: "ready", view: SIZING_VIEW }), SIZING_VIEW);
  assert.equal(shownView({ kind: "loading", previous: SIZING_VIEW }), SIZING_VIEW);
  assert.equal(shownView({ kind: "loading", previous: null }), null);
  assert.equal(shownView({ kind: "failed", code: "x", message: "y" }), null);
  assert.equal(shownView({ kind: "idle" }), null);
});
