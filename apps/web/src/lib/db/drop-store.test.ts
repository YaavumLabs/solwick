import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createTestDatabase, type TestDatabase } from "../../test-support/pglite";
import { upsertVerifiedIdentity } from "./auth-store";
import { applySchema } from "./schema";
import { isUniqueViolation } from "./types";
import {
  countClaimsSince,
  findDropById,
  findDropByPublicId,
  findHandoffForSlot,
  findOpenOperations,
  findOperation,
  findOperationByKey,
  hasOpenOperationFor,
  insertDrop,
  insertHandoff,
  insertOperation,
  markDropFunded,
  markOperationConfirmed,
  markOperationFailed,
  markOperationSubmitted,
  markSlotClaimed,
  reserveCosign,
  upsertAsset,
  type NewDrop,
  type NewOperation,
} from "./drop-store";

const now = new Date("2026-12-15T05:00:00Z");

let db: TestDatabase;
before(async () => {
  db = await createTestDatabase();
});
after(async () => {
  await db.close();
});

let senderId: string;
let recipientId: string;
let assetId: string;

beforeEach(async () => {
  await db.reset();
  senderId = (await upsertVerifiedIdentity(db, { provider: "github", providerUserId: "100", login: "sender", avatarUrl: null }, now)).id;
  recipientId = (await upsertVerifiedIdentity(db, { provider: "github", providerUserId: "200", login: "friend", avatarUrl: null }, now)).id;
  assetId = await upsertAsset(db, {
    network: "devnet",
    mint: "CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA",
    tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    decimals: 5,
    symbol: "DEMO-BONK",
    name: "Demo BONK",
    isTestToken: true,
    marketId: "bonk",
    referenceMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  });
});

function newDrop(overrides: Partial<NewDrop> = {}): NewDrop {
  return {
    parentDropId: null,
    depth: 0,
    publicId: "p".repeat(32),
    dropIdHex: "0".repeat(32),
    programId: "2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd",
    dropAddress: "Drop1111111111111111111111111111111111111111",
    vaultAddress: "Vau1t111111111111111111111111111111111111111",
    assetId,
    senderIdentityId: senderId,
    funderWallet: "Wa11et11111111111111111111111111111111111111",
    approver: "Appr0ver11111111111111111111111111111111111",
    shareUnits: 18_446_744_073_709_551_615n,
    slotCount: 1,
    rosterCommitmentHex: "c".repeat(64),
    expiresAt: new Date("2026-12-22T05:00:00Z"),
    caption: "Me waiting for the build to pass",
    templateId: "sleepy-keyboard",
    altText: "A cat asleep on a keyboard",
    slot: { provider: "github", providerUserId: "200", recipientLogin: "friend", saltHex: "a".repeat(64) },
    ...overrides,
  };
}

function newOperation(dropId: string, overrides: Partial<NewOperation> = {}): NewOperation {
  return {
    id: "o".repeat(32),
    idempotencyKey: "k".repeat(32),
    kind: "fund",
    identityId: senderId,
    dropId,
    childDropId: null,
    slotIndex: null,
    wallet: "Wa11et11111111111111111111111111111111111111",
    requestDigest: "d".repeat(64),
    messageBase64: "bWVzc2FnZQ==",
    blockhash: "Bh11111111111111111111111111111111111111111",
    lastValidBlockHeight: 1_000,
    ...overrides,
  };
}

describe("drops", () => {
  it("stores a gift with its slot and reads back exact u64 units", async () => {
    await insertDrop(db, newDrop(), now);
    const drop = await findDropByPublicId(db, "p".repeat(32));
    assert.ok(drop);
    assert.equal(drop.state, "funding");
    assert.equal(drop.shareUnits, 18_446_744_073_709_551_615n);
    assert.equal(drop.fundedUnits, 18_446_744_073_709_551_615n);
    assert.equal(drop.senderLogin, "sender");
    assert.equal(drop.asset.decimals, 5);
    assert.equal(drop.asset.symbol, "DEMO-BONK");
    assert.equal(drop.slot.status, "reserved");
    assert.equal(drop.slot.providerUserId, "200");
    assert.equal(drop.expiresAt.toISOString(), "2026-12-22T05:00:00.000Z");
    assert.equal(await findDropByPublicId(db, "q".repeat(32)), null);
  });

  it("refuses a duplicate public id", async () => {
    await insertDrop(db, newDrop(), now);
    await assert.rejects(insertDrop(db, newDrop({ dropIdHex: "1".repeat(32), dropAddress: "Other111111111111111111111111111111111111111" }), now));
  });

  it("marks a gift funded once", async () => {
    const id = await insertDrop(db, newDrop(), now);
    assert.equal(await markDropFunded(db, id, "sig-fund", now), true);
    assert.equal(await markDropFunded(db, id, "sig-again", now), false);
    const drop = await findDropByPublicId(db, "p".repeat(32));
    assert.equal(drop?.state, "funded");
    assert.equal(drop?.fundingSignature, "sig-fund");
  });

  it("marks a slot claimed once, and never with a signature already used", async () => {
    const id = await insertDrop(db, newDrop(), now);
    await markDropFunded(db, id, "sig-fund", now);
    const claim = { dropId: id, slotIndex: 0, wallet: "Rec1pient1111111111111111111111111111111111", identityId: recipientId, signature: "sig-claim" };
    assert.equal(await markSlotClaimed(db, claim, now), true);
    assert.equal(await markSlotClaimed(db, { ...claim, signature: "sig-claim-2" }, now), false);

    const drop = await findDropByPublicId(db, "p".repeat(32));
    assert.equal(drop?.slot.status, "claimed");
    assert.equal(drop?.slot.claimSignature, "sig-claim");
    assert.equal(drop?.slot.boundWallet, claim.wallet);
  });
});

describe("operations", () => {
  it("stores an operation and finds it by id and by idempotency key", async () => {
    const dropId = await insertDrop(db, newDrop(), now);
    await insertOperation(db, newOperation(dropId), now);
    const byId = await findOperation(db, "o".repeat(32));
    assert.equal(byId?.state, "prepared");
    assert.equal(byId?.kind, "fund");
    assert.equal(byId?.lastValidBlockHeight, 1_000);
    assert.equal((await findOperationByKey(db, "k".repeat(32)))?.id, "o".repeat(32));
    await assert.rejects(insertOperation(db, newOperation(dropId, { id: "x".repeat(32) }), now), "the idempotency key is unique");
  });

  it("reserves the approver's signature for an operation only once", async () => {
    const dropId = await insertDrop(db, newDrop(), now);
    await insertOperation(db, newOperation(dropId, { kind: "claim", slotIndex: 0, identityId: recipientId }), now);
    assert.equal(await reserveCosign(db, "o".repeat(32), now), true);
    assert.equal(await reserveCosign(db, "o".repeat(32), now), false);
  });

  it("moves through submitted to confirmed, or to failed with a reason", async () => {
    const dropId = await insertDrop(db, newDrop(), now);
    await insertOperation(db, newOperation(dropId), now);
    assert.equal(await markOperationSubmitted(db, "o".repeat(32), "sig-1", now), true);
    assert.equal(await markOperationSubmitted(db, "o".repeat(32), "sig-2", now), false);
    await markOperationConfirmed(db, "o".repeat(32), now);
    const confirmed = await findOperation(db, "o".repeat(32));
    assert.equal(confirmed?.state, "confirmed");
    assert.equal(confirmed?.signature, "sig-1");

    await insertOperation(db, newOperation(dropId, { id: "y".repeat(32), idempotencyKey: "j".repeat(32) }), now);
    await markOperationFailed(db, "y".repeat(32), "The gift expired.", now);
    const failed = await findOperation(db, "y".repeat(32));
    assert.equal(failed?.state, "failed");
    assert.equal(failed?.failureReason, "The gift expired.");
  });
});

describe("passing a gift on", () => {
  const childDrop = (parentDropId: string, overrides: Partial<NewDrop> = {}) =>
    newDrop({
      parentDropId,
      depth: 1,
      publicId: "c".repeat(32),
      dropIdHex: "2".repeat(32),
      dropAddress: "Chi1d111111111111111111111111111111111111111",
      senderIdentityId: recipientId,
      shareUnits: 4n,
      slot: { provider: "github", providerUserId: "300", recipientLogin: "next", saltHex: "b".repeat(64) },
      ...overrides,
    });

  it("applies the schema again without error, as a second migration would", async () => {
    await applySchema(db);
    await applySchema(db);
    const parent = await insertDrop(db, newDrop(), now);
    assert.equal((await findDropById(db, parent))?.depth, 0);
  });

  it("stores a child with its parent and depth, and refuses a depth without a parent or past five", async () => {
    const parent = await insertDrop(db, newDrop(), now);
    const child = await findDropById(db, await insertDrop(db, childDrop(parent), now));
    assert.equal(child?.parentDropId, parent);
    assert.equal(child?.depth, 1);
    assert.equal(child?.senderProviderUserId, "200");
    await assert.rejects(insertDrop(db, childDrop(parent, { depth: 0, publicId: "d".repeat(32), dropIdHex: "3".repeat(32), dropAddress: "D3" }), now));
    await assert.rejects(insertDrop(db, newDrop({ depth: 1, publicId: "e".repeat(32), dropIdHex: "4".repeat(32), dropAddress: "E4" }), now));
    await assert.rejects(insertDrop(db, childDrop(parent, { depth: 6, publicId: "f".repeat(32), dropIdHex: "5".repeat(32), dropAddress: "F5" }), now));
  });

  it("requires a pass operation to name the child it funds, and only a pass", async () => {
    const parent = await insertDrop(db, newDrop(), now);
    const child = await insertDrop(db, childDrop(parent), now);
    await assert.rejects(insertOperation(db, newOperation(parent, { kind: "pass", slotIndex: 0 }), now));
    await assert.rejects(insertOperation(db, newOperation(parent, { kind: "claim", slotIndex: 0, childDropId: child }), now));
    await insertOperation(db, newOperation(parent, { kind: "pass", slotIndex: 0, identityId: recipientId, childDropId: child }), now);
    assert.equal((await findOperation(db, "o".repeat(32)))?.childDropId, child);
  });

  it("finds a pass in flight from both the parent and the child, and counts it against the daily allowance", async () => {
    const parent = await insertDrop(db, newDrop(), now);
    const child = await insertDrop(db, childDrop(parent), now);
    await insertOperation(db, newOperation(parent, { kind: "pass", slotIndex: 0, identityId: recipientId, childDropId: child }), now);
    assert.equal(await hasOpenOperationFor(db, parent, recipientId), false, "prepared is not in flight yet");
    await markOperationSubmitted(db, "o".repeat(32), "sig-pass", now);

    assert.deepEqual((await findOpenOperations(db, parent)).map((op) => op.id), ["o".repeat(32)]);
    assert.deepEqual((await findOpenOperations(db, child)).map((op) => op.id), ["o".repeat(32)]);
    assert.equal(await hasOpenOperationFor(db, parent, recipientId), true);
    assert.equal(await hasOpenOperationFor(db, parent, senderId), false);
    assert.equal(await countClaimsSince(db, recipientId, new Date(now.getTime() - 1)), 1);
  });

  it("lets only one claim or pass of a slot be co-signed at a time, and frees the slot when it settles", async () => {
    const parent = await insertDrop(db, newDrop(), now);
    const child = await insertDrop(db, childDrop(parent), now);
    const pass = newOperation(parent, { id: "a".repeat(32), idempotencyKey: "ka".repeat(16), kind: "pass", slotIndex: 0, identityId: recipientId, childDropId: child });
    const claim = newOperation(parent, { id: "b".repeat(32), idempotencyKey: "kb".repeat(16), kind: "claim", slotIndex: 0, identityId: recipientId });
    const retry = newOperation(parent, { id: "c".repeat(32), idempotencyKey: "kc".repeat(16), kind: "claim", slotIndex: 0, identityId: recipientId });
    for (const op of [pass, claim, retry]) await insertOperation(db, op, now);

    assert.equal(await reserveCosign(db, pass.id, now), true);
    await assert.rejects(reserveCosign(db, claim.id, now), isUniqueViolation, "a second operation on the same slot cannot be co-signed while the first is in flight");
    assert.equal((await findOperation(db, claim.id))?.state, "prepared");

    await markOperationFailed(db, pass.id, "The transaction failed on chain.", now);
    assert.equal(await reserveCosign(db, retry.id, now), true, "once the first has settled, another may go");
  });

  it("records a slot's split once and reads it back exactly", async () => {
    const parent = await insertDrop(db, newDrop(), now);
    const child = await insertDrop(db, childDrop(parent), now);
    const slotId = (await findDropById(db, parent))?.slot.id ?? "";
    const handoff = { parentSlotId: slotId, childDropId: child, keptUnits: 6n, passedUnits: 4n, destination: "Rec1pient", signature: "sig-pass" };
    assert.equal(await findHandoffForSlot(db, slotId), null);
    assert.equal(await insertHandoff(db, handoff, now), true);
    assert.equal(await insertHandoff(db, { ...handoff, signature: "sig-other" }, now), false);
    assert.deepEqual(await findHandoffForSlot(db, slotId), { childDropId: child, keptUnits: 6n, passedUnits: 4n, signature: "sig-pass" });
  });
});
