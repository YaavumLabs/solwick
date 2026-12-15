import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { PublicKey } from "@solana/web3.js";
import { createHarness, rejectsWith, tokens, type Harness } from "../../test-support/drop-harness";
import { findDropByPublicId, findHandoffForSlot } from "../db/drop-store";
import { getTrailView } from "./trail";
import { getGiftView } from "./view";

/**
 * Token Rain meets Pass It Forward (M3 merged into M4): each guest owns one slot of the rain and can keep it
 * or pass part of it on. A pass uses the guest's own slot, never slot 0, and leaves the other guests alone.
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

const GUESTS = ["creator", "developer", "lastfriend", "stranger"] as const;
/** 10M DEMO-BONK over four guests: 2.5M each. */
const BUDGET = "10000000";
const SHARE = tokens(2_500_000n);

describe("a Token Rain guest passing their share on", () => {
  it("passes part of their own slot, the child is claimed, the trail balances and the other guests are unaffected", async () => {
    const rain = await h.fundRain(GUESTS, BUDGET);

    // The second guest (slot 1, not slot 0) keeps 60% and passes 40% to someone new.
    const passed = await h.pass("developer", rain, { keepPercent: 60, caption: "Half the team was asleep", recipient: "hop1" });
    assert.equal(passed.state, "confirmed");
    const child = passed.childPublicId;
    assert.ok(child, "the child link is given once the pass confirms");

    const claimed = await h.claim("hop1", child);
    assert.equal(claimed.state, "confirmed");

    // Balances: the developer kept 1.5M, hop1 got 1M, and nobody else moved.
    assert.equal(h.chain.balanceOf(h.wallet("developer").publicKey), tokens(1_500_000n));
    assert.equal(h.chain.balanceOf(h.wallet("hop1").publicKey), tokens(1_000_000n));
    for (const other of ["creator", "lastfriend", "stranger"]) assert.equal(h.chain.balanceOf(h.wallet(other).publicKey), 0n, `${other} received nothing`);

    // The database: only slot 1 is claimed, and the handoff points at slot 1, not slot 0.
    const drop = await findDropByPublicId(h.db, rain);
    assert.ok(drop);
    assert.deepEqual(
      drop.slots.map((slot) => slot.status),
      ["reserved", "claimed", "reserved", "reserved"],
    );
    assert.equal(await findHandoffForSlot(h.db, drop.slots[0].id), null, "slot 0 was not passed on");
    const handoff = await findHandoffForSlot(h.db, drop.slots[1].id);
    assert.equal(handoff?.keptUnits, tokens(1_500_000n));
    assert.equal(handoff?.passedUnits, tokens(1_000_000n));
    assert.equal(h.chain.vaultBalance(new PublicKey(drop.dropAddress)), SHARE * 3n, "the other three shares stay in the vault");

    // The developer's trail follows their share only, and balances against it.
    const trail = await getTrailView(h.db, rain, await h.viewer("developer"), h.clock);
    assert.ok(trail && trail !== "private");
    assert.deepEqual(trail.share, { position: 2, guestCount: 4, others: [] });
    assert.deepEqual(
      trail.steps.map((step) => step.status),
      ["passed", "kept"],
    );
    assert.equal(trail.totals.funded.units, SHARE.toString(), "a share is what this trail started from");
    assert.equal(trail.totals.kept.units, SHARE.toString());
    assert.equal(trail.totals.passed.units, tokens(1_000_000n).toString());
    assert.equal(trail.totals.balanced, true);

    // From the child's side the same trail is found through the handoff.
    const fromChild = await getTrailView(h.db, child, await h.viewer("hop1"), h.clock);
    assert.ok(fromChild && fromChild !== "private");
    assert.equal(fromChild.share?.position, 2);
    assert.equal(fromChild.steps[0].from.kind, "hidden", "hop1 does not see the first sender, who is two steps away");
    assert.deepEqual(fromChild.steps[0].to, { kind: "person", login: "developer" });

    // The other guests still claim or pass their own shares as normal.
    assert.equal((await h.claim("creator", rain)).state, "confirmed");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), SHARE);
    const lastPass = await h.pass("lastfriend", rain, { keepPercent: 50, caption: "Passing the rain on", recipient: "hop2" });
    assert.equal(lastPass.state, "confirmed");
    assert.equal(h.chain.balanceOf(h.wallet("lastfriend").publicKey), tokens(1_250_000n));

    const after = await findDropByPublicId(h.db, rain);
    assert.deepEqual(
      after?.slots.map((slot) => slot.status),
      ["claimed", "claimed", "claimed", "reserved"],
    );
    const strangerView = await getGiftView(h.db, rain, await h.viewer("stranger"), h.clock);
    assert.equal(strangerView?.status, "claimable");
    assert.equal(strangerView?.canPass, true, "the last guest can still pass their share");
    assert.equal(strangerView?.claimedCount, 3);
  });

  it("refuses a guest who tries to pass a share that is already theirs and claimed", async () => {
    const rain = await h.fundRain(GUESTS, BUDGET);
    await h.claim("developer", rain);
    await rejectsWith(h.pass("developer", rain, { keepPercent: 50, caption: "Again", recipient: "hop1" }), "already_claimed");
    const view = await getGiftView(h.db, rain, await h.viewer("developer"), h.clock);
    assert.equal(view?.viewerClaimed, true);
    assert.equal(view?.canPass, false, "a guest's own claimed slot cannot be passed, even while others can claim");
  });

  it("refuses someone off the guest list, with the guest-list wording", async () => {
    const rain = await h.fundRain(GUESTS, BUDGET);
    await assert.rejects(h.pass("hop3", rain, { keepPercent: 50, caption: "Not mine", recipient: "hop1" }), (error: Error) => {
      assert.match(error.message, /guest list you are not on/);
      return true;
    });
  });

  it("shows each guest only their own handoff, and lets the sender follow every share", async () => {
    const rain = await h.fundRain(GUESTS, BUDGET);
    await h.pass("developer", rain, { keepPercent: 60, caption: "Half the team was asleep", recipient: "hop1" });

    const developerView = await getGiftView(h.db, rain, await h.viewer("developer"), h.clock);
    assert.equal(developerView?.handoff?.nextLogin, "hop1");
    assert.equal(developerView?.hasTrail, true);
    const creatorView = await getGiftView(h.db, rain, await h.viewer("creator"), h.clock);
    assert.equal(creatorView?.handoff, undefined, "another guest does not see the developer's pass");
    assert.equal(creatorView?.hasTrail, false);
    assert.equal(creatorView?.canPass, true);

    const senderView = await getGiftView(h.db, rain, await h.viewer("friend"), h.clock);
    assert.equal(senderView?.handoff, undefined, "the sender of a rain follows each share on the trail page");
    assert.equal(senderView?.hasTrail, true);

    const senderTrail = await getTrailView(h.db, rain, await h.viewer("friend"), h.clock, { share: 2 });
    assert.ok(senderTrail && senderTrail !== "private");
    assert.deepEqual(senderTrail.share, { position: 2, guestCount: 4, others: [1, 3, 4] });
    assert.equal(senderTrail.steps[0].status, "passed");
    const firstShare = await getTrailView(h.db, rain, await h.viewer("friend"), h.clock);
    assert.ok(firstShare && firstShare !== "private");
    assert.equal(firstShare.share?.position, 1, "the first share by default");
    assert.equal(firstShare.steps[0].status, "waiting");

    // A guest cannot use the share option to read another guest's trail.
    const creatorTrail = await getTrailView(h.db, rain, await h.viewer("creator"), h.clock, { share: 2 });
    assert.ok(creatorTrail && creatorTrail !== "private");
    assert.equal(creatorTrail.share?.position, 1);
    assert.equal(
      creatorTrail.steps.some((step) => step.to.kind === "person" && step.to.login === "hop1"),
      false,
    );
  });
});
