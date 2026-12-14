import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRateLimiter } from "./rate-limit";

describe("createRateLimiter", () => {
  it("allows up to the limit in a window, then asks the caller to wait", () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 10_000, now: () => now });
    assert.equal(limiter.take("a").allowed, true);
    assert.equal(limiter.take("a").allowed, true);
    const refused = limiter.take("a");
    assert.equal(refused.allowed, false);
    assert.equal(refused.retryAfterSeconds, 10);
    assert.equal(limiter.take("b").allowed, true, "keys are counted separately");

    now = 10_000;
    assert.equal(limiter.take("a").allowed, true, "a new window starts fresh");
  });

  it("keeps its memory bounded", () => {
    let now = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 1_000, now: () => now, maxKeys: 3 });
    for (const key of ["a", "b", "c", "d", "e"]) limiter.take(key);
    assert.ok(limiter.size() <= 3);
    now = 5_000;
    limiter.take("f");
    assert.equal(limiter.size(), 1, "expired windows are dropped");
  });
});
