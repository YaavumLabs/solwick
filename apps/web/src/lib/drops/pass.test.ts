import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { PublicKey, Transaction } from "@solana/web3.js";
import { createHarness, mint, programId, rejectsWith, tokens, type Harness } from "../../test-support/drop-harness";
import { findDropByPublicId, findHandoffForSlot } from "../db/drop-store";
import { claimAndPassInstruction, dropAddress, refundExpiredInstruction } from "../solana/instructions";
import { prepareClaim } from "./claim";
import { createDrop } from "./create";
import { DropError } from "./errors";
import { readOperation, reconcileDrop, submitOperation } from "./operations";
import { preparePass, previewPass } from "./pass";
import { getGiftView } from "./view";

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

const passRequest = (overrides: Record<string, unknown> = {}) => ({
  keepPercent: 60,
  caption: "Me finding out who fixed it",
  recipient: "developer",
  ...overrides,
});

async function prepare(login: string, publicId: string, overrides: Record<string, unknown> = {}, key = `pass-key-${login}-000001`) {
  const viewer = await h.viewer(login);
  return preparePass(h.deps, viewer, publicId, { ...passRequest(overrides), wallet: h.wallet(login).publicKey.toBase58(), idempotencyKey: key });
}

async function childrenOf(publicId: string): Promise<string[]> {
  const parent = await findDropByPublicId(h.db, publicId);
  assert.ok(parent);
  const { rows } = await h.db.query<{ public_id: string }>("SELECT public_id FROM meme_drop WHERE parent_drop_id = $1 ORDER BY id", [parent.id]);
  return rows.map((row) => row.public_id);
}

const hasLog = (name: string) => (error: Error & { logs?: string[] }) => (error.logs ?? []).join(" ").includes(name);

describe("passing a gift on", () => {
  it("10M funded, 6M kept and 4M passed, then 3M and 1M: every balance matches and nothing is left outstanding", async () => {
    const first = await h.fundGift("creator", "10000000");
    const creator = h.wallet("creator").publicKey;
    const developer = h.wallet("developer").publicKey;
    const lastfriend = h.wallet("lastfriend").publicKey;

    const sentBefore = h.chain.sent.length;
    const preview = await previewPass(h.deps, await h.viewer("creator"), first, passRequest());
    assert.equal(preview.split.keepUnits, tokens(6_000_000n).toString());
    assert.equal(preview.split.passUnits, tokens(4_000_000n).toString());
    assert.equal(preview.split.keepDisplay, "6000000");
    assert.equal(preview.split.passDisplay, "4000000");
    assert.equal(preview.recipient.login, "developer");
    assert.equal(preview.caption, "Me finding out who fixed it");
    assert.equal(h.chain.sent.length, sentBefore, "a preview sends nothing");
    assert.deepEqual(await childrenOf(first), [], "and saves nothing");

    const passed = await h.pass("creator", first, passRequest());
    assert.equal(passed.state, "confirmed");
    assert.ok(passed.childPublicId, "the new link is given once the pass is confirmed");
    const second = passed.childPublicId;

    const passedAgain = await h.pass("developer", second, { keepAmount: "3000000", caption: "It was the intern", recipient: "lastfriend" });
    assert.equal(passedAgain.state, "confirmed");
    const third = passedAgain.childPublicId;
    assert.ok(third);

    const kept = await h.claim("lastfriend", third);
    assert.equal(kept.state, "confirmed");

    assert.equal(h.chain.balanceOf(creator), tokens(6_000_000n));
    assert.equal(h.chain.balanceOf(developer), tokens(3_000_000n));
    assert.equal(h.chain.balanceOf(lastfriend), tokens(1_000_000n));
    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), tokens(10_000_000n), "the friend paid 10M once");

    for (const publicId of [first, second, third]) {
      const drop = await findDropByPublicId(h.db, publicId);
      assert.ok(drop);
      assert.equal(h.chain.vaultBalance(new PublicKey(drop.dropAddress)), 0n, "no gift vault holds anything");
      assert.equal(drop.slot.status, "claimed");
    }

    const secondDrop = await findDropByPublicId(h.db, second);
    const thirdDrop = await findDropByPublicId(h.db, third);
    assert.equal(secondDrop?.depth, 1);
    assert.equal(secondDrop?.caption, "Me finding out who fixed it");
    assert.equal(secondDrop?.senderLogin, "creator");
    assert.equal(secondDrop?.funderWallet, creator.toBase58(), "the person who passed it on is its funder, so an expiry refunds them");
    assert.equal(thirdDrop?.depth, 2);
    assert.equal(thirdDrop?.shareUnits, tokens(1_000_000n));

    const firstDrop = await findDropByPublicId(h.db, first);
    assert.ok(firstDrop);
    const handoff = await findHandoffForSlot(h.db, firstDrop.slot.id);
    assert.equal(handoff?.keptUnits, tokens(6_000_000n));
    assert.equal(handoff?.passedUnits, tokens(4_000_000n));
    assert.equal(handoff?.childDropId, secondDrop?.id);
  });

  it("the first link can never pay twice: Keep all and passing again are both refused", async () => {
    const first = await h.fundGift("creator", "10000000");
    await h.pass("creator", first, passRequest());

    await rejectsWith(h.claim("creator", first), "already_claimed");
    await rejectsWith(h.pass("creator", first, passRequest({ recipient: "lastfriend" })), "already_claimed");
    assert.equal((await getGiftView(h.db, first, null, h.clock))?.status, "claimed", "reopening the first link shows Already claimed");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(6_000_000n));
  });

  it("keeps the new link hidden until the pass is confirmed", async () => {
    const first = await h.fundGift("creator", "10000000");
    const prepared = await prepare("creator", first);
    const [child] = await childrenOf(first);
    assert.ok(child, "the child gift is saved as it is prepared");
    assert.ok(!JSON.stringify(prepared).includes(child), "preparing the pass does not reveal the new link");
    assert.equal((await getGiftView(h.db, child, null, h.clock))?.status, "funding", "and the child is not shown as funded");

    h.chain.slowConfirm = true;
    const viewer = await h.viewer("creator");
    const submitted = await submitOperation(h.deps, viewer, prepared.operationId, h.signWith(prepared.transaction, h.wallet("creator")));
    assert.equal(submitted.state, "submitted");
    assert.equal(submitted.childPublicId, null);
    const settled = await readOperation(h.deps, viewer, prepared.operationId);
    assert.equal(settled.state, "confirmed", "checking again settles it from the chain");
    assert.equal(settled.childPublicId, child);
  });

  it("a failed child creation rolls back the whole pass, and Keep all still works afterwards", async () => {
    const first = await h.fundGift("creator", "10000000");
    h.chain.failChildCreation = true;
    const failed = await h.pass("creator", first, passRequest());
    assert.equal(failed.state, "failed");
    assert.equal(failed.childPublicId, null);
    assert.ok(failed.failureReason);

    const drop = await findDropByPublicId(h.db, first);
    assert.ok(drop);
    assert.equal(drop.slot.status, "reserved", "the slot is still unclaimed");
    assert.equal(await findHandoffForSlot(h.db, drop.slot.id), null);
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), 0n, "the kept part was not paid either");
    assert.equal(h.chain.vaultBalance(new PublicKey(drop.dropAddress)), tokens(10_000_000n));
    const [child] = await childrenOf(first);
    assert.equal((await findDropByPublicId(h.db, child))?.state, "funding", "the child never became a funded gift");

    h.chain.failChildCreation = false;
    assert.equal((await h.claim("creator", first)).state, "confirmed");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(10_000_000n));
  });

  it("enforces the depth cap of 5 passes, in the service and on chain", async () => {
    let publicId = await h.fundGift("hop1", "1000");
    for (let hop = 1; hop <= 5; hop += 1) {
      const result = await h.pass(`hop${hop}`, publicId, { keepPercent: 10, caption: `Hop ${hop}`, recipient: `hop${hop + 1}` });
      assert.equal(result.state, "confirmed", `pass ${hop} lands`);
      assert.ok(result.childPublicId);
      publicId = result.childPublicId;
    }
    const last = await findDropByPublicId(h.db, publicId);
    assert.ok(last);
    assert.equal(last.depth, 5);
    assert.equal((await getGiftView(h.db, publicId, await h.viewer("hop6"), h.clock))?.canPass, false);

    await rejectsWith(prepare("hop6", publicId, { recipient: "creator" }), "max_depth");

    // The program refuses it too, even for a transaction built by hand.
    const { blockhash } = await h.chain.latestBlockhash();
    const tx = new Transaction({ feePayer: h.approver.publicKey, recentBlockhash: blockhash }).add(
      claimAndPassInstruction({
        programId,
        payer: h.approver.publicKey,
        recipient: h.wallet("hop6").publicKey,
        approver: h.approver.publicKey,
        mint,
        parentDropId: Buffer.from(last.dropIdHex, "hex"),
        slot: 0,
        keepUnits: 0n,
        childDropId: new Uint8Array(16).fill(7),
        childExpiresAt: BigInt(Math.floor(h.clock.getTime() / 1000) + 86_400),
        childRosterCommitment: new Uint8Array(32),
      }),
    );
    tx.sign(h.approver, h.wallet("hop6"));
    await assert.rejects(h.chain.sendRaw(tx.serialize()), hasLog("MaxDepthReached"));

    assert.equal((await h.claim("hop6", publicId)).state, "confirmed", "Keep all still works at the cap");
  });

  it("an expired child refunds the person who passed it on, not the original funder", async () => {
    const first = await h.fundGift("creator", "10000000");
    const passed = await h.pass("creator", first, passRequest());
    assert.ok(passed.childPublicId);
    const child = await findDropByPublicId(h.db, passed.childPublicId);
    assert.ok(child);

    h.clock = new Date(h.clock.getTime() + 7 * DAY_MS + 1_000);
    assert.equal((await getGiftView(h.db, passed.childPublicId, null, h.clock))?.status, "expired");
    await rejectsWith(h.claim("developer", passed.childPublicId), "expired");
    await rejectsWith(h.pass("developer", passed.childPublicId, { keepPercent: 50, caption: "Too late", recipient: "lastfriend" }), "expired");

    const refund = async (funder: PublicKey) => {
      const { blockhash } = await h.chain.latestBlockhash();
      const caller = h.wallet("creator");
      const tx = new Transaction({ feePayer: caller.publicKey, recentBlockhash: blockhash }).add(
        refundExpiredInstruction({ programId, caller: caller.publicKey, mint, dropId: Buffer.from(child.dropIdHex, "hex"), funder }),
      );
      tx.sign(caller);
      return h.chain.sendRaw(tx.serialize());
    };
    await assert.rejects(refund(h.wallet("friend").publicKey), hasLog("WrongRefundWallet"));
    await refund(h.wallet("creator").publicKey);

    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(10_000_000n), "6M kept plus the 4M refund");
    assert.equal(h.chain.balanceOf(h.wallet("friend").publicKey), tokens(10_000_000n), "the friend gets nothing back");
    assert.equal(h.chain.vaultBalance(dropAddress(programId, Buffer.from(child.dropIdHex, "hex"))), 0n);
  });

  it("refuses the wrong account, a self-pass, an organization, a missing account and bad input", async () => {
    const first = await h.fundGift("creator", "10000000");
    await rejectsWith(prepare("stranger", first), "wrong_account");
    await rejectsWith(prepare("creator", first, { recipient: "creator" }), "self_send");
    await rejectsWith(prepare("creator", first, { recipient: "some-org" }), "recipient_not_user");
    await rejectsWith(prepare("creator", first, { recipient: "nobody-here" }), "recipient_not_found");

    await assert.rejects(prepare("creator", first, { keepPercent: 100, caption: "", recipient: "" }), (error: Error & { code?: string; fields?: Record<string, string> }) => {
      assert.equal(error.code, "invalid_input");
      assert.ok(error.fields?.keep, "the split is explained");
      assert.ok(error.fields?.caption, "the caption is explained");
      assert.ok(error.fields?.recipient, "the recipient is explained");
      return true;
    });
    await rejectsWith(prepare("creator", first, { keepPercent: 60, keepAmount: "1" }), "invalid_input");
    await rejectsWith(prepare("creator", first, { caption: "x".repeat(121) }), "invalid_input");
    await rejectsWith(prepare("creator", first, { caption: "Hidden ‮ text" }), "invalid_input");
    const viewer = await h.viewer("creator");
    const wallet = h.wallet("creator").publicKey.toBase58();
    await rejectsWith(preparePass(h.deps, viewer, first, { ...passRequest(), wallet: "not-a-wallet", idempotencyKey: "pass-key-creator-000002" }), "invalid_input");
    await rejectsWith(preparePass(h.deps, viewer, first, { ...passRequest(), wallet: h.approver.publicKey.toBase58(), idempotencyKey: "pass-key-creator-000003" }), "invalid_input");
    await rejectsWith(preparePass(h.deps, viewer, first, { ...passRequest(), wallet, idempotencyKey: "short" }), "invalid_input");
    await rejectsWith(preparePass(h.deps, viewer, first, "not an object"), "invalid_input");
    await rejectsWith(preparePass(h.deps, viewer, "nope", { ...passRequest(), wallet, idempotencyKey: "pass-key-creator-000004" }), "not_found");
    await rejectsWith(previewPass(h.deps, viewer, first, { keepAmount: "10000000", caption: "All of it", recipient: "developer" }), "invalid_input");
    await rejectsWith(previewPass(h.deps, viewer, "nope", passRequest()), "not_found");
    assert.deepEqual(await childrenOf(first), [], "nothing was saved for a refused pass");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), 0n);
  });

  it("an unfunded gift cannot be passed on", async () => {
    const created = await createDrop(h.deps, await h.viewer("friend"), {
      caption: "Not yet",
      templateId: "sleepy-keyboard",
      recipient: "creator",
      amount: "5",
      token: "DEMO-BONK",
      wallet: h.wallet("friend").publicKey.toBase58(),
      idempotencyKey: "fund-key-unfunded-0001",
    });
    await rejectsWith(prepare("creator", created.publicId), "not_funded");
  });

  it("replays the same request and refuses a key reused for a different one", async () => {
    const first = await h.fundGift("creator", "10000000");
    const one = await prepare("creator", first, {}, "pass-key-replay-0000001");
    const two = await prepare("creator", first, {}, "pass-key-replay-0000001");
    assert.equal(two.operationId, one.operationId);
    assert.equal(two.transaction, one.transaction);
    assert.equal(two.keepUnits, tokens(6_000_000n).toString());
    assert.equal(two.passUnits, tokens(4_000_000n).toString());
    assert.equal((await childrenOf(first)).length, 1, "a replay does not save a second child");

    await rejectsWith(prepare("creator", first, { keepPercent: 50 }, "pass-key-replay-0000001"), "conflict");
    const viewer = await h.viewer("creator");
    await rejectsWith(prepareClaim(h.deps, viewer, first, { wallet: h.wallet("creator").publicKey.toBase58(), idempotencyKey: "pass-key-replay-0000001" }), "conflict");

    await submitOperation(h.deps, viewer, one.operationId, h.signWith(one.transaction, h.wallet("creator")));
    await rejectsWith(prepare("creator", first, {}, "pass-key-replay-0000001"), "conflict");
  });

  it("refuses a second transfer while one is still being checked, and the gift pays once", async () => {
    const first = await h.fundGift("creator", "10000000");
    const viewer = await h.viewer("creator");
    const claim = await prepareClaim(h.deps, viewer, first, { wallet: h.wallet("creator").publicKey.toBase58(), idempotencyKey: "claim-key-race-000001" });
    const pass = await prepare("creator", first, {}, "pass-key-race-0000001");

    h.chain.slowConfirm = true;
    const claimed = await submitOperation(h.deps, viewer, claim.operationId, h.signWith(claim.transaction, h.wallet("creator")));
    assert.equal(claimed.state, "submitted");
    assert.equal((await getGiftView(h.db, first, viewer, h.clock))?.pendingTransfer, true);
    await rejectsWith(submitOperation(h.deps, viewer, pass.operationId, h.signWith(pass.transaction, h.wallet("creator"))), "conflict");
    await rejectsWith(prepare("creator", first, {}, "pass-key-race-0000002"), "conflict");

    h.chain.slowConfirm = false;
    await reconcileDrop(h.deps, first);
    assert.equal((await getGiftView(h.db, first, viewer, h.clock))?.pendingTransfer, false);
    await rejectsWith(submitOperation(h.deps, viewer, pass.operationId, h.signWith(pass.transaction, h.wallet("creator"))), "already_claimed");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(10_000_000n));
  });

  it("when two tabs send a claim and a pass at the same moment, only one is ever co-signed", async () => {
    const first = await h.fundGift("creator", "10000000");
    const viewer = await h.viewer("creator");
    const claim = await prepareClaim(h.deps, viewer, first, { wallet: h.wallet("creator").publicKey.toBase58(), idempotencyKey: "claim-key-tabs-000001" });
    const pass = await prepare("creator", first, {}, "pass-key-tabs-0000001");
    const sends: number[] = [];
    const sendRaw = h.chain.sendRaw;
    h.chain.sendRaw = async (raw) => {
      sends.push(raw.length);
      return sendRaw.call(h.chain, raw);
    };

    h.chain.slowConfirm = true;
    let results: PromiseSettledResult<unknown>[];
    try {
      results = await Promise.allSettled([
        submitOperation(h.deps, viewer, claim.operationId, h.signWith(claim.transaction, h.wallet("creator"))),
        submitOperation(h.deps, viewer, pass.operationId, h.signWith(pass.transaction, h.wallet("creator"))),
      ]);
    } finally {
      h.chain.sendRaw = sendRaw;
    }

    assert.equal(sends.length, 1, "the approver signed and sent exactly one transaction");
    assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
    const refused = results.find((result) => result.status === "rejected");
    assert.equal(refused?.status === "rejected" && refused.reason instanceof DropError ? refused.reason.code : null, "conflict");
  });

  it("if both transfers reach the network, the program pays only one of them", async () => {
    const first = await h.fundGift("creator", "10000000");
    const viewer = await h.viewer("creator");
    const claim = await prepareClaim(h.deps, viewer, first, { wallet: h.wallet("creator").publicKey.toBase58(), idempotencyKey: "claim-key-race-000002" });
    const pass = await prepare("creator", first, {}, "pass-key-race-0000003");
    const claimTx = h.signWith(claim.transaction, h.wallet("creator"));
    const passTx = h.signWith(pass.transaction, h.wallet("creator"));

    // The pass lands first. Even a claim co-signed outside the server's checks is then refused by the program.
    h.chain.slowConfirm = true;
    assert.equal((await submitOperation(h.deps, viewer, pass.operationId, passTx)).state, "submitted");
    const raw = Transaction.from(Buffer.from(claimTx, "base64"));
    raw.partialSign(h.approver);
    await assert.rejects(h.chain.sendRaw(raw.serialize()), hasLog("SlotAlreadyClaimed"));

    h.chain.slowConfirm = false;
    await reconcileDrop(h.deps, first);
    await rejectsWith(submitOperation(h.deps, viewer, claim.operationId, claimTx), "already_claimed");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), tokens(6_000_000n));
  });

  it("recovers a pass whose page closed mid-way: once landed it is recorded, and once expired it fails", async () => {
    const first = await h.fundGift("creator", "10000000");
    const viewer = await h.viewer("creator");

    // It landed, but the browser left before confirmation: opening either gift page settles it.
    h.chain.slowConfirm = true;
    const landed = await h.pass("creator", first, passRequest());
    assert.equal(landed.state, "submitted");
    const [child] = await childrenOf(first);
    await reconcileDrop(h.deps, child);
    const settled = await readOperation(h.deps, viewer, landed.id);
    assert.equal(settled.state, "confirmed");
    assert.equal(settled.childPublicId, child);
    assert.equal((await getGiftView(h.db, child, await h.viewer("developer"), h.clock))?.status, "claimable");
    h.chain.slowConfirm = false;

    // It was sent but the network dropped it: it fails once its blockhash runs out, and nothing moved.
    const second = await h.fundGift("lastfriend", "500");
    h.chain.dropSends = true;
    const dropped = await h.pass("lastfriend", second, passRequest({ recipient: "developer" }));
    assert.equal(dropped.state, "submitted");
    h.chain.height = 1_001;
    await reconcileDrop(h.deps, second);
    const lastViewer = await h.viewer("lastfriend");
    const expired = await readOperation(h.deps, lastViewer, dropped.id);
    assert.equal(expired.state, "failed");
    assert.equal(expired.childPublicId, null);
    assert.equal((await findDropByPublicId(h.db, second))?.slot.status, "reserved");
    h.chain.dropSends = false;
    assert.equal((await h.claim("lastfriend", second)).state, "confirmed", "the gift can still be claimed afterwards");
  });

  it("a prepared pass that is never signed fails once its blockhash runs out", async () => {
    const first = await h.fundGift("creator", "10000000");
    const prepared = await prepare("creator", first);
    h.chain.height = 1_001;
    const viewer = await h.viewer("creator");
    assert.equal((await readOperation(h.deps, viewer, prepared.operationId)).state, "failed");
    const again = await submitOperation(h.deps, viewer, prepared.operationId, h.signWith(prepared.transaction, h.wallet("creator")));
    assert.equal(again.state, "failed", "a late signature is not sent");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), 0n);
  });

  it("refuses a transaction that is not the one prepared, and hides it from other accounts", async () => {
    const first = await h.fundGift("creator", "10000000");
    const prepared = await prepare("creator", first);
    const viewer = await h.viewer("creator");
    const claim = await prepareClaim(h.deps, viewer, first, { wallet: h.wallet("creator").publicKey.toBase58(), idempotencyKey: "claim-key-swap-000001" });
    const otherSigned = h.signWith(claim.transaction, h.wallet("creator"));
    await rejectsWith(submitOperation(h.deps, viewer, prepared.operationId, otherSigned), "transaction_mismatch");
    await rejectsWith(submitOperation(h.deps, viewer, prepared.operationId, prepared.transaction), "transaction_mismatch");
    assert.equal(h.chain.balanceOf(h.wallet("creator").publicKey), 0n);
    await rejectsWith(submitOperation(h.deps, await h.viewer("stranger"), prepared.operationId, "x"), "not_found");
  });

  it("counts passes toward the same daily allowance as claims", async () => {
    h.deps = { ...h.deps, limits: { claimsPerDay: 1 } };
    const first = await h.fundGift("creator", "1000");
    const second = await h.fundGift("creator", "1000");
    assert.equal((await h.pass("creator", first, passRequest())).state, "confirmed");
    await rejectsWith(h.claim("creator", second), "claim_limit");
    await rejectsWith(h.pass("creator", second, passRequest()), "claim_limit");
  });

  it("pauses passes while the approver is low on SOL", async () => {
    const first = await h.fundGift("creator", "1000");
    h.chain.setLamports(h.approver.publicKey, 1_000);
    await rejectsWith(prepare("creator", first), "claims_paused");
  });

  it("the gift page tells the sender and recipient what was kept and passed, and names the next person only to the recipient", async () => {
    const first = await h.fundGift("creator", "10000000");
    const passed = await h.pass("creator", first, passRequest());

    const recipient = await getGiftView(h.db, first, await h.viewer("creator"), h.clock);
    assert.equal(recipient?.status, "claimed");
    assert.equal(recipient?.handoff?.keptDisplay, "6000000");
    assert.equal(recipient?.handoff?.passedDisplay, "4000000");
    assert.equal(recipient?.handoff?.nextLogin, "developer");
    assert.equal(recipient?.handoff?.childPublicId, passed.childPublicId);
    assert.equal(recipient?.hasTrail, true);
    assert.equal(recipient?.canPass, false);

    const sender = await getGiftView(h.db, first, await h.viewer("friend"), h.clock);
    assert.equal(sender?.handoff?.passedDisplay, "4000000");
    assert.equal(sender?.handoff?.nextLogin, undefined, "the original sender is not told who got it next");
    assert.equal(sender?.handoff?.childPublicId, undefined);
    assert.equal(sender?.hasTrail, true);

    for (const viewer of [null, await h.viewer("stranger")]) {
      const outsider = await getGiftView(h.db, first, viewer, h.clock);
      assert.equal(outsider?.status, "claimed");
      assert.equal(outsider?.handoff, undefined);
      assert.equal(outsider?.hasTrail, false);
      assert.ok(!JSON.stringify(outsider).includes("developer"));
    }
  });

  it("the passed gift reaches the next person through the normal claim path", async () => {
    const first = await h.fundGift("creator", "10000000");
    const passed = await h.pass("creator", first, passRequest());
    assert.ok(passed.childPublicId);
    const view = await getGiftView(h.db, passed.childPublicId, await h.viewer("developer"), h.clock);
    assert.equal(view?.viewer, "recipient");
    assert.equal(view?.status, "claimable");
    assert.equal(view?.senderLogin, "creator");
    assert.equal(view?.amount.display, "4000000");
    assert.equal(view?.depth, 1);
    assert.equal(view?.canPass, true);
    await rejectsWith(h.claim("creator", passed.childPublicId), "wrong_account");
    assert.equal((await h.claim("developer", passed.childPublicId)).state, "confirmed");
    assert.equal(h.chain.balanceOf(h.wallet("developer").publicKey), tokens(4_000_000n));
  });
});
