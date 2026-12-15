import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createHarness, rejectsWith, tokens, type Harness } from "../../test-support/drop-harness";
import { findDropByPublicId } from "../db/drop-store";
import { ChainUnavailableError } from "../solana/chain";
import { prepareClaim } from "./claim";
import { createDrop } from "./create";
import { readOperation, reconcileDrop, submitOperation } from "./operations";
import { refundDrop } from "./refund";
import { getGiftView } from "./view";

/**
 * Recovery after a refresh, a closed tab or a closed wallet (M5). Whatever the browser does, the database
 * must end up matching the chain the next time anyone opens the gift, nothing may be sent twice, and the
 * person must be able to try again once a transfer is known to have failed.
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

let keyCounter = 0;
const key = (prefix: string) => `${prefix}-recovery-${String(++keyCounter).padStart(12, "0")}`;

/** Every blockhash handed out so far runs out, as if the person came back a few minutes later. */
const blockhashesRunOut = () => {
  h.chain.height = 1_001;
};

async function startFunding(recipient = "creator") {
  return createDrop(h.deps, await h.viewer("friend"), {
    caption: "Me waiting for the build to pass",
    templateId: "sleepy-keyboard",
    recipient,
    amount: "1000",
    token: "DEMO-BONK",
    wallet: h.wallet("friend").publicKey.toBase58(),
    idempotencyKey: key("fund"),
  });
}

async function prepareClaimFor(login: string, publicId: string) {
  return prepareClaim(h.deps, await h.viewer(login), publicId, { wallet: h.wallet(login).publicKey.toBase58(), idempotencyKey: key("claim") });
}

describe("funding after a refresh or a closed wallet", () => {
  it("a funding the network dropped fails once its blockhash runs out, nothing moved, and the sender can fund a new gift", async () => {
    const sender = await h.viewer("friend");
    const created = await startFunding();
    h.chain.dropSends = true;
    const sent = await submitOperation(h.deps, sender, created.operationId, h.signWith(created.transaction, h.wallet("friend")));
    assert.equal(sent.state, "submitted");

    // The sender closed the tab. Opening the gift later settles it from the chain.
    blockhashesRunOut();
    await reconcileDrop(h.deps, created.publicId);
    assert.equal((await readOperation(h.deps, sender, created.operationId)).state, "failed");
    assert.equal((await getGiftView(h.db, created.publicId, null, h.clock))?.status, "funding", "it never shows as claimable");
    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), tokens(20_000_000n), "the sender's tokens never left");

    h.chain.dropSends = false;
    h.chain.height = 0;
    const again = await startFunding();
    const funded = await submitOperation(h.deps, sender, again.operationId, h.signWith(again.transaction, h.wallet("friend")));
    assert.equal(funded.state, "confirmed");
  });

  it("a funding never signed (the wallet was closed) expires, and a late signature is not sent", async () => {
    const sender = await h.viewer("friend");
    const created = await startFunding();
    blockhashesRunOut();
    assert.equal((await readOperation(h.deps, sender, created.operationId)).state, "failed");
    const late = await submitOperation(h.deps, sender, created.operationId, h.signWith(created.transaction, h.wallet("friend")));
    assert.equal(late.state, "failed");
    assert.equal(h.chain.sent.length, 0, "nothing was sent");
  });
});

describe("claiming after a refresh or a closed wallet", () => {
  it("a claim abandoned before signing does not block a new one, and cannot be used afterwards", async () => {
    const gift = await h.fundGift("creator", "1000");
    const viewer = await h.viewer("creator");
    const abandoned = await prepareClaimFor("creator", gift);
    assert.equal((await getGiftView(h.db, gift, viewer, h.clock))?.pendingTransfer, false, "an unsigned claim is not shown as in flight");

    assert.equal((await h.claim("creator", gift)).state, "confirmed", "the recipient claims again from a fresh page");
    await rejectsWith(submitOperation(h.deps, viewer, abandoned.operationId, h.signWith(abandoned.transaction, h.wallet("creator"))), "already_claimed");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(1000n), "paid once");
  });

  it("a claim the network dropped shows as being checked, then lets the recipient claim again once it has failed", async () => {
    const gift = await h.fundGift("creator", "1000");
    const viewer = await h.viewer("creator");
    h.chain.dropSends = true;
    const dropped = await h.claim("creator", gift);
    assert.equal(dropped.state, "submitted");

    const checking = await getGiftView(h.db, gift, viewer, h.clock);
    assert.equal(checking?.pendingTransfer, true, "a refresh says the transfer is being checked");
    assert.equal(checking?.canPass, false, "and offers nothing that could pay twice");
    await rejectsWith(prepareClaimFor("creator", gift), "conflict");

    blockhashesRunOut();
    await reconcileDrop(h.deps, gift);
    assert.equal((await readOperation(h.deps, viewer, dropped.id)).state, "failed");
    const reopened = await getGiftView(h.db, gift, viewer, h.clock);
    assert.equal(reopened?.pendingTransfer, false);
    assert.equal(reopened?.status, "claimable");

    h.chain.dropSends = false;
    h.chain.height = 0;
    assert.equal((await h.claim("creator", gift)).state, "confirmed");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(1000n));
  });

  it("a Token Rain claim that landed after the guest left is recorded on their slot only", async () => {
    const rain = await h.fundRain(["creator", "developer", "lastfriend"], "3000");
    h.chain.slowConfirm = true;
    const landed = await h.claim("developer", rain);
    assert.equal(landed.state, "submitted");
    h.chain.slowConfirm = false;

    await reconcileDrop(h.deps, rain);
    const drop = await findDropByPublicId(h.db, rain);
    assert.deepEqual(
      drop?.slots.map((slot) => slot.status),
      ["reserved", "claimed", "reserved"],
    );
    const guest = await getGiftView(h.db, rain, await h.viewer("developer"), h.clock);
    assert.equal(guest?.viewerClaimed, true);
    assert.equal(guest?.claimedCount, 1);
    assert.equal((await getGiftView(h.db, rain, await h.viewer("creator"), h.clock))?.viewerClaimed, false, "the other guests are untouched");
  });

  it("keeps a sent claim open while the network cannot be reached, and settles it on a later visit", async () => {
    const gift = await h.fundGift("creator", "1000");
    const viewer = await h.viewer("creator");
    h.chain.slowConfirm = true;
    const landed = await h.claim("creator", gift);
    assert.equal(landed.state, "submitted");
    h.chain.slowConfirm = false;

    const signatureState = h.chain.signatureState.bind(h.chain);
    h.chain.signatureState = async () => {
      throw new ChainUnavailableError();
    };
    await reconcileDrop(h.deps, gift);
    assert.equal((await getGiftView(h.db, gift, viewer, h.clock))?.pendingTransfer, true, "the page still renders and says it is checking");

    h.chain.signatureState = signatureState;
    await reconcileDrop(h.deps, gift);
    const settled = await getGiftView(h.db, gift, viewer, h.clock);
    assert.equal(settled?.status, "claimed");
    assert.equal(settled?.pendingTransfer, false);
  });
});

describe("refunding after a refresh", () => {
  it("a refund the network dropped shows as being checked, then can be asked for again once it has failed", async () => {
    const gift = await h.fundGift("creator", "1000");
    const sender = await h.viewer("friend");
    const drop = await findDropByPublicId(h.db, gift);
    assert.ok(drop);
    h.clock = new Date(drop.expiresAt.getTime() + 1_000);

    h.chain.dropSends = true;
    const dropped = await refundDrop(h.deps, sender, gift, { idempotencyKey: key("refund") });
    assert.equal(dropped.state, "submitted");
    const checking = await getGiftView(h.db, gift, sender, h.clock);
    assert.equal(checking?.refundPending, true);
    assert.equal(checking?.canRefund, false);
    await rejectsWith(refundDrop(h.deps, sender, gift, { idempotencyKey: key("refund") }), "conflict");

    blockhashesRunOut();
    await reconcileDrop(h.deps, gift);
    assert.equal((await readOperation(h.deps, sender, dropped.id)).state, "failed");
    const reopened = await getGiftView(h.db, gift, sender, h.clock);
    assert.equal(reopened?.refundPending, false);
    assert.equal(reopened?.canRefund, true, "the button comes back");

    h.chain.dropSends = false;
    h.chain.height = 0;
    assert.equal((await refundDrop(h.deps, sender, gift, { idempotencyKey: key("refund") })).state, "confirmed");
    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), tokens(20_000_000n), "the sender has everything back");
  });
});
