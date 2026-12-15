import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createHarness, tokens, type Harness } from "../../test-support/drop-harness";
import { preparePass } from "./pass";
import { getTrailView, type TrailView } from "./trail";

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

const DAY_MS = 86_400_000;

/** The spec's story: 10M to the creator, who keeps 6M and passes 4M; the developer keeps 3M and passes 1M; the last friend keeps 1M. */
async function story(): Promise<[string, string, string]> {
  const first = await h.fundGift("creator", "10000000");
  const second = (await h.pass("creator", first, { keepPercent: 60, caption: "Me finding out who fixed it", recipient: "developer" })).childPublicId;
  assert.ok(second);
  const third = (await h.pass("developer", second, { keepAmount: "3000000", caption: "It was the intern", recipient: "lastfriend" })).childPublicId;
  assert.ok(third);
  assert.equal((await h.claim("lastfriend", third)).state, "confirmed");
  return [first, second, third];
}

async function trailFor(login: string, publicId: string): Promise<TrailView> {
  const trail = await getTrailView(h.db, publicId, await h.viewer(login), h.clock);
  assert.ok(trail && trail !== "private", `${login} can see the trail`);
  return trail;
}

const units = (whole: bigint) => tokens(whole).toString();

describe("following the meme", () => {
  it("shows the captions in order and reconciles 10M funded into 6M, 3M and 1M kept, with nothing waiting", async () => {
    const [first, second, third] = await story();
    for (const publicId of [first, second, third]) {
      const trail = await trailFor("lastfriend", publicId);
      assert.deepEqual(
        trail.steps.map((step) => step.caption),
        ["Me waiting for the build to pass", "Me finding out who fixed it", "It was the intern"],
        "the same trail from any of its links",
      );
      assert.deepEqual(
        trail.steps.map((step) => step.status),
        ["passed", "passed", "kept"],
      );
      assert.deepEqual(
        trail.steps.map((step) => [step.share.units, step.kept.units, step.passed.units]),
        [
          [units(10_000_000n), units(6_000_000n), units(4_000_000n)],
          [units(4_000_000n), units(3_000_000n), units(1_000_000n)],
          [units(1_000_000n), units(1_000_000n), "0"],
        ],
      );
      assert.equal(trail.totals.funded.units, units(10_000_000n));
      assert.equal(trail.totals.funded.display, "10000000");
      assert.equal(trail.totals.kept.units, units(10_000_000n));
      assert.equal(trail.totals.passed.units, units(5_000_000n));
      assert.equal(trail.totals.waiting.units, "0");
      assert.equal(trail.totals.expired.units, "0");
      assert.equal(trail.totals.balanced, true);
      assert.equal(trail.symbol, "DEMO-BONK");
    }
  });

  it("names only the viewer and the people next to them; everyone else is anonymous", async () => {
    const [first, , third] = await story();

    const last = await trailFor("lastfriend", third);
    assert.deepEqual(
      last.steps.map((step) => [step.from, step.to]),
      [
        [{ kind: "hidden" }, { kind: "hidden" }],
        [{ kind: "hidden" }, { kind: "person", login: "developer" }],
        [{ kind: "person", login: "developer" }, { kind: "you" }],
      ],
    );
    const json = JSON.stringify(last);
    assert.ok(!json.includes('"friend"') && !json.includes("creator"), "people two steps away are never named");
    assert.deepEqual(
      last.steps.map((step) => step.publicId ?? null),
      [null, null, third],
      "links are given only for the viewer's own steps",
    );

    const funder = await trailFor("friend", first);
    assert.deepEqual(
      funder.steps.map((step) => [step.from.kind, step.to.kind]),
      [
        ["you", "person"],
        ["person", "hidden"],
        ["hidden", "hidden"],
      ],
    );
    assert.equal(funder.steps[0].to.login, "creator");

    const middle = await trailFor("developer", first);
    assert.deepEqual(
      middle.steps.map((step) => [step.from.kind, step.to.kind]),
      [
        ["hidden", "person"],
        ["person", "you"],
        ["you", "person"],
      ],
    );
    assert.ok(!JSON.stringify(middle).includes('"friend"'));
  });

  it("is private to the people in it", async () => {
    const [first] = await story();
    assert.equal(await getTrailView(h.db, first, await h.viewer("stranger"), h.clock), "private");
    assert.equal(await getTrailView(h.db, first, null, h.clock), "private");
    assert.equal(await getTrailView(h.db, "AAAAAAAAAAAAAAAAAAAAAA", await h.viewer("creator"), h.clock), null);
    assert.equal(await getTrailView(h.db, "not a link", await h.viewer("creator"), h.clock), null);
  });

  it("shows the part still waiting while the next person has not claimed, and the totals still balance", async () => {
    const first = await h.fundGift("creator", "10000000");
    const second = (await h.pass("creator", first, { keepPercent: 60, caption: "Me finding out who fixed it", recipient: "developer" })).childPublicId;
    assert.ok(second);
    const trail = await trailFor("creator", second);
    assert.deepEqual(
      trail.steps.map((step) => step.status),
      ["passed", "waiting"],
    );
    assert.equal(trail.totals.kept.units, units(6_000_000n));
    assert.equal(trail.totals.passed.units, units(4_000_000n));
    assert.equal(trail.totals.waiting.units, units(4_000_000n));
    assert.equal(trail.totals.balanced, true);
  });

  it("marks an unclaimed step as expired once its deadline passes, and it still balances", async () => {
    const first = await h.fundGift("creator", "10000000");
    await h.pass("creator", first, { keepPercent: 60, caption: "Me finding out who fixed it", recipient: "developer" });
    h.clock = new Date(h.clock.getTime() + 7 * DAY_MS + 1_000);
    const trail = await trailFor("creator", first);
    assert.deepEqual(
      trail.steps.map((step) => step.status),
      ["passed", "expired"],
    );
    assert.equal(trail.totals.waiting.units, "0");
    assert.equal(trail.totals.expired.units, units(4_000_000n));
    assert.equal(trail.totals.balanced, true);
  });

  it("a single gift that was simply kept has a one-step trail", async () => {
    const first = await h.fundGift("creator", "10000000");
    await h.claim("creator", first);
    const trail = await trailFor("creator", first);
    assert.equal(trail.steps.length, 1);
    assert.equal(trail.steps[0].status, "kept");
    assert.equal(trail.totals.kept.units, units(10_000_000n));
    assert.equal(trail.totals.balanced, true);
  });

  it("does not show a gift that is not funded yet, or the new gift of a pass that has not landed", async () => {
    const first = await h.fundGift("creator", "10000000");
    const viewer = await h.viewer("creator");
    await preparePass(h.deps, viewer, first, {
      keepPercent: 60,
      caption: "Me finding out who fixed it",
      recipient: "developer",
      wallet: h.wallet("creator").publicKey.toBase58(),
      idempotencyKey: "pass-key-trail-0000001",
    });
    const { rows } = await h.db.query<{ public_id: string }>("SELECT public_id FROM meme_drop WHERE depth = 1");
    assert.equal(await getTrailView(h.db, rows[0].public_id, viewer, h.clock), null);
    const trail = await trailFor("creator", first);
    assert.deepEqual(
      trail.steps.map((step) => step.status),
      ["waiting"],
      "the prepared pass is not part of the trail",
    );
  });
});
