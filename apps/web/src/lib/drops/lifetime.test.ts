import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createHarness, type Harness } from "../../test-support/drop-harness";
import { findDropByPublicId } from "../db/drop-store";
import { GIFT_LIFETIME_MS } from "./deps";
import { refundDrop } from "./refund";

/**
 * A gift's lifetime. Seven days unless the server sets a shorter demo lifetime, which lets a devnet demo
 * show an expired gift being refunded without waiting a week.
 */

let h: Harness;
before(async () => {
  h = await createHarness();
});
after(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.reset();
});

const FIVE_MINUTES = 5 * 60_000;
const wholeSeconds = (ms: number) => Math.floor(ms / 1000) * 1000;

describe("gift lifetime", () => {
  it("is seven days by default", async () => {
    const start = h.clock.getTime();
    const gift = await h.fundGift("creator", "1000");
    const drop = await findDropByPublicId(h.db, gift);
    assert.equal(drop?.expiresAt.getTime(), wholeSeconds(start + GIFT_LIFETIME_MS));
  });

  it("follows the server's demo lifetime for new gifts and for gifts passed on", async () => {
    h.deps = { ...h.deps, giftLifetimeMs: FIVE_MINUTES };
    const start = h.clock.getTime();
    const gift = await h.fundGift("creator", "1000");
    const drop = await findDropByPublicId(h.db, gift);
    assert.equal(drop?.expiresAt.getTime(), wholeSeconds(start + FIVE_MINUTES));

    const passed = await h.pass("creator", gift, { keepPercent: 60, caption: "Your turn", recipient: "developer" });
    assert.equal(passed.state, "confirmed");
    assert.ok(passed.childPublicId);
    const child = await findDropByPublicId(h.db, passed.childPublicId);
    assert.equal(child?.expiresAt.getTime(), wholeSeconds(h.clock.getTime() + FIVE_MINUTES));
  });

  it("lets a short-lived demo gift be refunded to its sender once it expires", async () => {
    h.deps = { ...h.deps, giftLifetimeMs: FIVE_MINUTES };
    const gift = await h.fundGift("creator", "1000");
    h.clock = new Date(h.clock.getTime() + FIVE_MINUTES + 1_000);

    const view = await refundDrop(h.deps, await h.viewer("friend"), gift, { idempotencyKey: "lifetime-refund-000000000001" });
    assert.equal(view.state, "confirmed");
  });
});
