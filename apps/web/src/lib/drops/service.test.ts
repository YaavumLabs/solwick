import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { FakeChain } from "../../test-support/fake-chain";
import { createTestDatabase, type TestDatabase } from "../../test-support/pglite";
import type { FetchLike } from "../auth/github";
import type { Viewer } from "../auth/session";
import { upsertVerifiedIdentity } from "../db/auth-store";
import { findDropByPublicId } from "../db/drop-store";
import { prepareClaim } from "./claim";
import { createDrop, previewDrop } from "./create";
import type { DropDeps, DropToken } from "./deps";
import { DropError } from "./errors";
import { readOperation, reconcileDrop, submitOperation } from "./operations";
import { getGiftView } from "./view";

const programId = new PublicKey("2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd");
const mint = new PublicKey("CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA");
const token: DropToken = {
  symbol: "DEMO-BONK",
  name: "Demo BONK",
  mint: mint.toBase58(),
  decimals: 5,
  isTestToken: true,
  tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  marketId: "bonk",
  referenceMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
};

const accounts: Record<string, { id: number; login: string; type: string }> = {
  sender: { id: 100, login: "sender", type: "User" },
  friend: { id: 200, login: "friend", type: "User" },
  stranger: { id: 300, login: "stranger", type: "User" },
  "some-org": { id: 400, login: "some-org", type: "Organization" },
};

const github: FetchLike = async (url) => {
  const login = /\/users\/([^/]+)$/.exec(url)?.[1];
  const account = login ? accounts[login.toLowerCase()] : undefined;
  return account ? Response.json(account) : new Response("Not Found", { status: 404 });
};

let db: TestDatabase;
let clock: Date;
let chain: FakeChain;
let deps: DropDeps;
let sender: Viewer;
let friend: Viewer;
let stranger: Viewer;
const approver = Keypair.generate();
const senderWallet = Keypair.generate();
const friendWallet = Keypair.generate();
const strangerWallet = Keypair.generate();

before(async () => {
  db = await createTestDatabase();
});
after(async () => {
  await db.close();
});

async function viewerFor(login: string): Promise<Viewer> {
  const account = accounts[login];
  const record = await upsertVerifiedIdentity(db, { provider: "github", providerUserId: String(account.id), login, avatarUrl: null }, clock);
  return { identityId: record.id, provider: "github", providerUserId: record.providerUserId, login, avatarUrl: null };
}

beforeEach(async () => {
  await db.reset();
  clock = new Date("2026-12-15T05:00:00Z");
  chain = new FakeChain(programId, mint, () => BigInt(Math.floor(clock.getTime() / 1000)));
  chain.fund(senderWallet.publicKey, 10_000_000n);
  deps = { db, chain, programId, approver, tokens: [token], github: { fetch: github }, now: () => clock };
  sender = await viewerFor("sender");
  friend = await viewerFor("friend");
  stranger = await viewerFor("stranger");
});

const draft = (overrides: Record<string, unknown> = {}) => ({
  caption: "Me waiting for the build to pass",
  templateId: "sleepy-keyboard",
  recipient: "friend",
  amount: "12.345",
  token: "DEMO-BONK",
  ...overrides,
});

function signWith(base64: string, signer: Keypair): string {
  const tx = Transaction.from(Buffer.from(base64, "base64"));
  tx.partialSign(signer);
  return tx.serialize({ requireAllSignatures: false }).toString("base64");
}

async function fundedGift(key = "fund-key-0000000001"): Promise<string> {
  const created = await createDrop(deps, sender, { ...draft(), wallet: senderWallet.publicKey.toBase58(), idempotencyKey: key });
  const result = await submitOperation(deps, sender, created.operationId, signWith(created.transaction, senderWallet));
  assert.equal(result.state, "confirmed");
  return created.publicId;
}

async function claimAs(viewer: Viewer, wallet: Keypair, publicId: string, key = "claim-key-000000001") {
  const prepared = await prepareClaim(deps, viewer, publicId, { wallet: wallet.publicKey.toBase58(), idempotencyKey: key });
  return submitOperation(deps, viewer, prepared.operationId, signWith(prepared.transaction, wallet));
}

const rejectsWith = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: unknown) => error instanceof DropError && error.code === code);

describe("the claim path", () => {
  it("one account funds a gift, a second claims it on chain, and a third is refused", async () => {
    const preview = await previewDrop(deps, sender, draft());
    assert.equal(preview.units, "1234500");
    assert.equal(preview.recipient.login, "friend");

    const created = await createDrop(deps, sender, { ...draft(), wallet: senderWallet.publicKey.toBase58(), idempotencyKey: "fund-key-0000000001" });
    assert.equal((await getGiftView(db, created.publicId, null, clock))?.status, "funding", "not shown as funded before confirmation");

    const funded = await submitOperation(deps, sender, created.operationId, signWith(created.transaction, senderWallet));
    assert.equal(funded.state, "confirmed");
    assert.equal(chain.balanceOf(senderWallet.publicKey), 10_000_000n - 1_234_500n);

    const sentBefore = chain.sent.length;
    const anonymous = await getGiftView(db, created.publicId, null, clock);
    assert.equal(anonymous?.status, "claimable");
    assert.equal(anonymous?.viewer, "anonymous");
    assert.equal(anonymous?.amount.display, "12.345");
    assert.ok(!JSON.stringify(anonymous).includes("friend") && !JSON.stringify(anonymous).includes('"200"'), "the recipient stays private");
    await getGiftView(db, created.publicId, stranger, clock);
    assert.equal(chain.sent.length, sentBefore, "reading the gift page sends nothing");

    assert.equal((await getGiftView(db, created.publicId, stranger, clock))?.viewer, "other");
    await rejectsWith(prepareClaim(deps, stranger, created.publicId, { wallet: strangerWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000001" }), "wrong_account");

    assert.equal((await getGiftView(db, created.publicId, friend, clock))?.viewer, "recipient");
    const claimed = await claimAs(friend, friendWallet, created.publicId);
    assert.equal(claimed.state, "confirmed");
    assert.equal(chain.balanceOf(friendWallet.publicKey), 1_234_500n, "Keep all pays the full amount");

    const after = await getGiftView(db, created.publicId, friend, clock);
    assert.equal(after?.status, "claimed");
    assert.equal(after?.claimSignature, claimed.signature);
    await rejectsWith(claimAs(friend, friendWallet, created.publicId, "claim-key-000000002"), "already_claimed");
    await rejectsWith(prepareClaim(deps, stranger, created.publicId, { wallet: strangerWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000003" }), "already_claimed");
  });

  it("refuses a claim once the gift has expired", async () => {
    const publicId = await fundedGift();
    clock = new Date(clock.getTime() + 7 * 86_400_000);
    assert.equal((await getGiftView(db, publicId, friend, clock))?.status, "expired");
    await rejectsWith(prepareClaim(deps, friend, publicId, { wallet: friendWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000001" }), "expired");
  });

  it("refuses a claim for a gift that is not funded yet, or does not exist", async () => {
    const created = await createDrop(deps, sender, { ...draft(), wallet: senderWallet.publicKey.toBase58(), idempotencyKey: "fund-key-0000000001" });
    await rejectsWith(prepareClaim(deps, friend, created.publicId, { wallet: friendWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000001" }), "not_funded");
    await rejectsWith(prepareClaim(deps, friend, "A".repeat(22), { wallet: friendWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000002" }), "not_found");
    assert.equal(await getGiftView(db, "A".repeat(22), null, clock), null);
  });

  it("only accepts back the exact transaction it prepared", async () => {
    const publicId = await fundedGift();
    const prepared = await prepareClaim(deps, friend, publicId, { wallet: friendWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000001" });
    const other = await prepareClaim(deps, friend, publicId, { wallet: strangerWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000002" });
    await rejectsWith(submitOperation(deps, friend, prepared.operationId, signWith(other.transaction, strangerWallet)), "transaction_mismatch");
    await rejectsWith(submitOperation(deps, friend, prepared.operationId, prepared.transaction), "transaction_mismatch");

    const claimed = await submitOperation(deps, friend, prepared.operationId, signWith(prepared.transaction, friendWallet));
    assert.equal(claimed.state, "confirmed", "a refused attempt does not use up the operation");
  });

  it("does not let another account submit or read someone else's operation", async () => {
    const publicId = await fundedGift();
    const prepared = await prepareClaim(deps, friend, publicId, { wallet: friendWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000001" });
    await rejectsWith(submitOperation(deps, stranger, prepared.operationId, signWith(prepared.transaction, friendWallet)), "not_found");
    await rejectsWith(readOperation(deps, stranger, prepared.operationId), "not_found");
  });

  it("sends a signed transaction once, even if it is submitted twice", async () => {
    const publicId = await fundedGift();
    const prepared = await prepareClaim(deps, friend, publicId, { wallet: friendWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000001" });
    const signed = signWith(prepared.transaction, friendWallet);
    const first = await submitOperation(deps, friend, prepared.operationId, signed);
    const sentAfterFirst = chain.sent.length;
    const second = await submitOperation(deps, friend, prepared.operationId, signed);
    assert.equal(second.state, "confirmed");
    assert.equal(second.signature, first.signature);
    assert.equal(chain.sent.length, sentAfterFirst);
  });

  it("reports a program refusal and leaves the slot unclaimed", async () => {
    const publicId = await fundedGift();
    chain.rejectNext = ["Program log: AnchorError occurred. Error Code: DropExpired. Error Number: 6006."];
    const result = await claimAs(friend, friendWallet, publicId);
    assert.equal(result.state, "failed");
    assert.match(result.failureReason ?? "", /expired/i);
    assert.equal((await findDropByPublicId(db, publicId))?.slot.status, "reserved");
  });

  it("recovers a send whose result was not known, from the operation id", async () => {
    const publicId = await fundedGift();
    chain.dropSends = true;
    const pending = await claimAs(friend, friendWallet, publicId);
    assert.equal(pending.state, "submitted");
    assert.equal((await readOperation(deps, friend, pending.id)).state, "submitted");

    chain.height = 2_000;
    const expired = await readOperation(deps, friend, pending.id);
    assert.equal(expired.state, "failed");
    assert.equal((await getGiftView(db, publicId, friend, clock))?.status, "claimable", "the friend can try again");
  });
});

describe("creating a gift", () => {
  it("refuses sending to yourself, to an organization, or to an account that does not exist", async () => {
    await rejectsWith(previewDrop(deps, sender, draft({ recipient: "sender" })), "self_send");
    await rejectsWith(previewDrop(deps, sender, draft({ recipient: "https://github.com/some-org" })), "recipient_not_user");
    await rejectsWith(previewDrop(deps, sender, draft({ recipient: "ghost" })), "recipient_not_found");
  });

  it("reports every invalid field and a bad wallet", async () => {
    await assert.rejects(previewDrop(deps, sender, draft({ caption: "", amount: "-1" })), (error: unknown) => {
      assert.ok(error instanceof DropError && error.code === "invalid_input");
      assert.ok(error.fields?.caption && error.fields?.amount);
      return true;
    });
    await rejectsWith(createDrop(deps, sender, { ...draft(), wallet: "not-a-wallet", idempotencyKey: "fund-key-0000000001" }), "invalid_input");
    await rejectsWith(createDrop(deps, sender, { ...draft(), wallet: senderWallet.publicKey.toBase58(), idempotencyKey: "short" }), "invalid_input");
  });

  it("checks the wallet holds enough of the token before asking it to sign", async () => {
    await rejectsWith(createDrop(deps, sender, { ...draft({ amount: "1000" }), wallet: senderWallet.publicKey.toBase58(), idempotencyKey: "fund-key-0000000001" }), "insufficient_balance");
    await rejectsWith(createDrop(deps, sender, { ...draft(), wallet: strangerWallet.publicKey.toBase58(), idempotencyKey: "fund-key-0000000002" }), "insufficient_balance");
  });

  it("returns the same operation for a repeated request, and refuses the key for a different one", async () => {
    const input = { ...draft(), wallet: senderWallet.publicKey.toBase58(), idempotencyKey: "fund-key-0000000001" };
    const first = await createDrop(deps, sender, input);
    const again = await createDrop(deps, sender, input);
    assert.equal(again.operationId, first.operationId);
    assert.equal(again.publicId, first.publicId);
    await rejectsWith(createDrop(deps, sender, { ...input, amount: "2" }), "conflict");
  });

  it("does not hand a finished request out again for signing", async () => {
    const input = { ...draft(), wallet: senderWallet.publicKey.toBase58(), idempotencyKey: "fund-key-0000000001" };
    const created = await createDrop(deps, sender, input);
    await submitOperation(deps, sender, created.operationId, signWith(created.transaction, senderWallet));
    await rejectsWith(createDrop(deps, sender, input), "conflict");

    const claimInput = { wallet: friendWallet.publicKey.toBase58(), idempotencyKey: "claim-key-000000001" };
    const prepared = await prepareClaim(deps, friend, created.publicId, claimInput);
    chain.rejectNext = ["Program log: AnchorError occurred. Error Code: DropExpired. Error Number: 6006."];
    assert.equal((await submitOperation(deps, friend, prepared.operationId, signWith(prepared.transaction, friendWallet))).state, "failed");
    await rejectsWith(prepareClaim(deps, friend, created.publicId, claimInput), "conflict");
  });

  it("shows the sender who the gift is for, and nobody else", async () => {
    const publicId = await fundedGift();
    const forSender = await getGiftView(db, publicId, sender, clock);
    assert.equal(forSender?.viewer, "sender");
    assert.equal(forSender?.recipientLogin, "friend");
    assert.equal((await getGiftView(db, publicId, stranger, clock))?.recipientLogin, undefined);
  });
});

describe("keeping the database in step with the chain", () => {
  it("records a funding that confirmed after the sender left, when the gift is next opened", async () => {
    const created = await createDrop(deps, sender, { ...draft(), wallet: senderWallet.publicKey.toBase58(), idempotencyKey: "fund-key-0000000001" });
    chain.slowConfirm = true;
    const pending = await submitOperation(deps, sender, created.operationId, signWith(created.transaction, senderWallet));
    assert.equal(pending.state, "submitted");
    assert.equal((await getGiftView(db, created.publicId, null, clock))?.status, "funding");

    await reconcileDrop(deps, created.publicId);
    assert.equal((await getGiftView(db, created.publicId, null, clock))?.status, "claimable");
  });

  it("records a claim that confirmed after the recipient left, so the page stops offering Keep all", async () => {
    const publicId = await fundedGift();
    chain.slowConfirm = true;
    const pending = await claimAs(friend, friendWallet, publicId);
    assert.equal(pending.state, "submitted");
    assert.equal((await getGiftView(db, publicId, friend, clock))?.status, "claimable");

    await reconcileDrop(deps, publicId);
    const view = await getGiftView(db, publicId, friend, clock);
    assert.equal(view?.status, "claimed");
    assert.equal(view?.claimSignature, pending.signature);
  });

  it("sends nothing for a gift with no transaction waiting, and ignores a bad link", async () => {
    const publicId = await fundedGift();
    const sentBefore = chain.sent.length;
    await reconcileDrop(deps, publicId);
    await reconcileDrop(deps, "not a public id");
    await reconcileDrop(deps, "B".repeat(22));
    assert.equal(chain.sent.length, sentBefore);
    assert.equal((await getGiftView(db, publicId, null, clock))?.status, "claimable");
  });
});

describe("protecting the approver's SOL", () => {
  const claimInput = (key = "claim-key-000000001") => ({ wallet: friendWallet.publicKey.toBase58(), idempotencyKey: key });

  it("pauses claims while the approver is low on SOL", async () => {
    const publicId = await fundedGift();
    chain.setLamports(approver.publicKey, 1_000_000);
    await rejectsWith(prepareClaim(deps, friend, publicId, claimInput()), "claims_paused");
  });

  it("checks again just before co-signing, without using up the claim", async () => {
    const publicId = await fundedGift();
    const prepared = await prepareClaim(deps, friend, publicId, claimInput());
    const signed = signWith(prepared.transaction, friendWallet);
    chain.setLamports(approver.publicKey, 1_000_000);
    await rejectsWith(submitOperation(deps, friend, prepared.operationId, signed), "claims_paused");

    chain.setLamports(approver.publicKey, 2_000_000_000);
    assert.equal((await submitOperation(deps, friend, prepared.operationId, signed)).state, "confirmed");
  });

  it("limits how many claims one account can make in a day", async () => {
    deps = { ...deps, limits: { claimsPerDay: 1 } };
    const first = await fundedGift("fund-key-0000000001");
    const second = await fundedGift("fund-key-0000000002");
    assert.equal((await claimAs(friend, friendWallet, first)).state, "confirmed");
    await rejectsWith(prepareClaim(deps, friend, second, claimInput("claim-key-000000002")), "claim_limit");

    clock = new Date(clock.getTime() + 25 * 3_600_000);
    assert.equal((await claimAs(friend, friendWallet, second, "claim-key-000000003")).state, "confirmed");
  });
});
