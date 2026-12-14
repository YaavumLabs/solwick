import assert from "node:assert/strict";
import { test } from "node:test";
import { SIMULATED_STALE, demoControlsEnabled, readSimulation } from "./demo";

test("demo controls are off unless the server sets MARKET_DEMO_CONTROLS=1", () => {
  assert.equal(demoControlsEnabled({}), false);
  assert.equal(demoControlsEnabled({ MARKET_DEMO_CONTROLS: "" }), false);
  assert.equal(demoControlsEnabled({ MARKET_DEMO_CONTROLS: "0" }), false);
  assert.equal(demoControlsEnabled({ MARKET_DEMO_CONTROLS: "true" }), false);
  assert.equal(demoControlsEnabled({ MARKET_DEMO_CONTROLS: "1" }), true);
  assert.equal(demoControlsEnabled({ MARKET_DEMO_CONTROLS: " 1 " }), true);
});

test("a simulation request is ignored while demo controls are off", () => {
  assert.equal(readSimulation("stale", false), null);
});

test("with demo controls on, only the exact value 'stale' simulates", () => {
  assert.equal(readSimulation("stale", true), "stale");
  for (const other of [undefined, null, "", "STALE", "unavailable", "fresh", 1, true, ["stale"], { stale: true }]) {
    assert.equal(readSimulation(other, true), null, JSON.stringify(other));
  }
});

test("a simulated stale decision is never fresh and says why", () => {
  assert.equal(SIMULATED_STALE.fresh, false);
  assert.deepEqual(SIMULATED_STALE.reasons, ["simulated"]);
  assert.ok(Object.isFrozen(SIMULATED_STALE));
});
