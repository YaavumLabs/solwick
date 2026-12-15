import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { PublicKey } from "@solana/web3.js";
import { createHarness, rejectsWith, tokens, type Harness } from "../../test-support/drop-harness";
import { findDropByPublicId, findOperation } from "../db/drop-store";
import { readOperation, reconcileDrop, submitOperation } from "./operations";
import { refundDrop } from "./refund";
import { getTrailView } from "./trail";
import { getGiftView } from "./view";

/**
 * Refunding an expired gift (M5). Only the person whose wallet funded the gift (the sender, or whoever passed
 * a child gift on) may ask. The server builds `refund_expired` with its approver as fee payer; the program
 * fixes both the amount (the unclaimed shares) and the destination (the recorded funder).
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

const FRIEND_START = tokens(20_000_000n);
let keyCounter = 0;
const key = () => `refund-key-${String(++keyCounter).padStart(12, "0")}`;

/** Moves the clock to one second after the gift's deadline. */
async function expire(publicId: string): Promise<void> {
  const drop = await findDropByPublicId(h.db, publicId);
  assert.ok(drop);
  h.clock = new Date(drop.expiresAt.getTime() + 1_000);
}

async function refund(login: string, publicId: string, idempotencyKey = key()) {
  return refundDrop(h.deps, await h.viewer(login), publicId, { idempotencyKey });
}

describe("refunding an expired gift", () => {
  it("returns an unclaimed gift to the sender's wallet once it has expired, and records it", async () => {
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);

    const before = await getGiftView(h.db, gift, await h.viewer("friend"), h.clock);
    assert.equal(before?.status, "expired");
    assert.equal(before?.canRefund, true, "the sender sees Refund unclaimed");
    assert.equal(before?.refundable?.units, tokens(1000n).toString());

    const view = await refund("friend", gift);
    assert.equal(view.kind, "refund");
    assert.equal(view.state, "confirmed");
    assert.ok(view.signature);

    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), FRIEND_START, "every token is back with the sender");
    const drop = await findDropByPublicId(h.db, gift);
    assert.ok(drop);
    assert.equal(h.chain.vaultBalance(new PublicKey(drop.dropAddress)), 0n);
    assert.equal(drop.refundedUnits, tokens(1000n));
    assert.equal(drop.refundSignature, view.signature);

    const after = await getGiftView(h.db, gift, await h.viewer("friend"), h.clock);
    assert.equal(after?.canRefund, false);
    assert.deepEqual(after?.refund, { units: tokens(1000n).toString(), display: "1000", signature: view.signature });
    const anonymous = await getGiftView(h.db, gift, null, h.clock);
    assert.equal(anonymous?.canRefund, false);
    assert.equal(anonymous?.refund?.units, tokens(1000n).toString(), "anyone sees the gift was refunded");
  });

  it("does not need the sender's wallet: the approver signs and pays the fee", async () => {
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);
    const view = await refund("friend", gift);
    const op = await findOperation(h.db, view.id);
    assert.equal(op?.kind, "refund");
    assert.equal(op?.wallet, h.wallet("friend").publicKey.toBase58(), "the destination is the recorded funder");
    assert.equal(op?.slotIndex, null);
  });

  it("refuses before the deadline, and anyone but the sender", async () => {
    const gift = await h.fundGift("creator", "1000");
    await rejectsWith(refund("friend", gift), "not_expired");
    const early = await getGiftView(h.db, gift, await h.viewer("friend"), h.clock);
    assert.equal(early?.canRefund, false);

    await expire(gift);
    await rejectsWith(refund("creator", gift), "wrong_account");
    await rejectsWith(refund("stranger", gift), "wrong_account");
    const recipientView = await getGiftView(h.db, gift, await h.viewer("creator"), h.clock);
    assert.equal(recipientView?.canRefund, false, "the recipient never sees the refund button");
    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), FRIEND_START - tokens(1000n), "nothing moved");
  });

  it("refuses a claimed gift and a second refund", async () => {
    const claimedGift = await h.fundGift("creator", "1000");
    await h.claim("creator", claimedGift);
    await expire(claimedGift);
    await rejectsWith(refund("friend", claimedGift), "nothing_to_refund");

    await h.reset();
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);
    await refund("friend", gift);
    await rejectsWith(refund("friend", gift), "already_refunded");
  });

  it("refunds only the unclaimed shares of a Token Rain", async () => {
    const rain = await h.fundRain(["creator", "developer", "lastfriend", "stranger"], "10000000");
    await h.claim("creator", rain);
    await h.claim("stranger", rain);
    await expire(rain);

    const sender = await getGiftView(h.db, rain, await h.viewer("friend"), h.clock);
    assert.equal(sender?.refundable?.units, tokens(5_000_000n).toString(), "two unclaimed shares of 2.5M");

    const view = await refund("friend", rain);
    assert.equal(view.state, "confirmed");
    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), FRIEND_START - tokens(5_000_000n));
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(2_500_000n), "a guest's claimed share stays theirs");
    const drop = await findDropByPublicId(h.db, rain);
    assert.equal(drop?.refundedUnits, tokens(5_000_000n));
  });

  it("returns an expired child gift to the person who passed it on, and shows it in the trail", async () => {
    const first = await h.fundGift("creator", "10000000");
    const passed = await h.pass("creator", first, { keepPercent: 60, caption: "Me finding out who fixed it", recipient: "developer" });
    const child = passed.childPublicId;
    assert.ok(child);
    await expire(child);

    await rejectsWith(refund("friend", child), "wrong_account");
    const passerView = await getGiftView(h.db, child, await h.viewer("creator"), h.clock);
    assert.equal(passerView?.canRefund, true, "the passer is the child's refund wallet");

    const view = await refund("creator", child);
    assert.equal(view.state, "confirmed");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(10_000_000n), "6M kept plus 4M refunded");

    const trail = await getTrailView(h.db, first, await h.viewer("creator"), h.clock);
    assert.ok(trail && trail !== "private");
    assert.deepEqual(
      trail.steps.map((step) => step.status),
      ["passed", "refunded"],
    );
    assert.equal(trail.steps[1].refunded.units, tokens(4_000_000n).toString());
    assert.equal(trail.totals.refunded.units, tokens(4_000_000n).toString());
    assert.equal(trail.totals.expired.units, "0");
    assert.equal(trail.totals.balanced, true, "funded = kept + refunded");
  });

  it("repeats with the same retry key instead of sending twice", async () => {
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);
    const retry = key();
    const first = await refund("friend", gift, retry);
    const sent = h.chain.sent.length;
    const again = await refund("friend", gift, retry);
    assert.equal(again.id, first.id);
    assert.equal(again.state, "confirmed");
    assert.equal(h.chain.sent.length, sent, "nothing was sent the second time");
  });

  it("recovers after the page closed before the network confirmed", async () => {
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);
    h.chain.slowConfirm = true;
    const view = await refund("friend", gift);
    assert.equal(view.state, "submitted");

    const pending = await getGiftView(h.db, gift, await h.viewer("friend"), h.clock);
    assert.equal(pending?.refundPending, true, "a later visit says the refund is being checked");
    assert.equal(pending?.canRefund, false, "and does not offer a second refund");
    await rejectsWith(refund("friend", gift), "conflict");

    // The gift page reconciles open operations on every visit; it only reads the chain.
    await reconcileDrop(h.deps, gift);
    const settled = await getGiftView(h.db, gift, await h.viewer("friend"), h.clock);
    assert.equal(settled?.refund?.units, tokens(1000n).toString());
    assert.equal((await readOperation(h.deps, await h.viewer("friend"), view.id)).state, "confirmed");
  });

  it("never accepts a browser-signed copy of a refund", async () => {
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);
    h.chain.dropSends = true;
    const view = await refund("friend", gift);
    assert.equal(view.state, "submitted");
    const resubmitted = await submitOperation(h.deps, await h.viewer("friend"), view.id, "AAAA");
    assert.equal(resubmitted.state, "submitted", "a submit of a refund only reports its state");
  });

  it("pauses refunds while the approver is low on SOL, and sends nothing", async () => {
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);
    h.chain.setLamports(h.approver.publicKey, 1_000);
    await rejectsWith(refund("friend", gift), "claims_paused");
    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), FRIEND_START - tokens(1000n), "nothing moved");
  });

  it("sends one refund when two arrive at once with different retry keys", async () => {
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);
    const results = await Promise.allSettled([refund("friend", gift), refund("friend", gift)]);
    const confirmed = results.filter((r) => r.status === "fulfilled" && r.value.state === "confirmed");
    assert.equal(confirmed.length, 1, "exactly one refund confirmed");
    const other = results.find((r) => !(r.status === "fulfilled" && r.value.state === "confirmed"));
    assert.ok(other?.status === "rejected", "the other was refused");
    assert.match(String((other.reason as { code?: string }).code), /^(conflict|already_refunded)$/);
    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), FRIEND_START, "the tokens came back once");
  });

  it("marks a refund the program refuses as failed, and lets the sender try again", async () => {
    const gift = await h.fundGift("creator", "1000");
    await expire(gift);
    h.chain.rejectNext = ["Program log: AnchorError occurred. Error Code: DropNotExpired. Error Number: 6000."];
    const failed = await refund("friend", gift);
    assert.equal(failed.state, "failed");
    assert.match(failed.failureReason ?? "", /not expired yet/);
    const retried = await refund("friend", gift);
    assert.equal(retried.state, "confirmed");
  });
});
