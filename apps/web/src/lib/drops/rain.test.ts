import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { FakeChain } from "../../test-support/fake-chain";
import { fakeMarket, priceView, stalePriceView, type FakeMarket } from "../../test-support/market";
import { createTestDatabase, type TestDatabase } from "../../test-support/pglite";
import type { FetchLike } from "../auth/github";
import type { Viewer } from "../auth/session";
import { upsertVerifiedIdentity } from "../db/auth-store";
import { findDropByPublicId, findOperation } from "../db/drop-store";
import { associatedTokenAddress, dropAddress } from "../solana/instructions";
import { claimRefusal, prepareClaim } from "./claim";
import { rosterCommitment } from "./commitment";
import { createDrop, previewDrop } from "./create";
import type { DropDeps, DropToken } from "./deps";
import { DropError } from "./errors";
import { submitOperation } from "./operations";
import { getGiftView } from "./view";

/**
 * Token Rain with four slots (milestone M4): one sender funds equal shares for a guest list of GitHub
 * accounts, each guest claims only their own slot, and the remainder never leaves the sender.
 */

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
  ann: { id: 201, login: "ann", type: "User" },
  bob: { id: 202, login: "bob", type: "User" },
  cat: { id: 203, login: "cat", type: "User" },
  dan: { id: 204, login: "dan", type: "User" },
  eve: { id: 205, login: "eve", type: "User" },
  // A renamed account: an old login that GitHub still resolves to Ann's numeric ID.
  "ann-old": { id: 201, login: "ann", type: "User" },
  "some-org": { id: 400, login: "some-org", type: "Organization" },
};

const github: FetchLike = async (url) => {
  const login = /\/users\/([^/]+)$/.exec(url)?.[1];
  const account = login ? accounts[login.toLowerCase()] : undefined;
  return account ? Response.json(account) : new Response("Not Found", { status: 404 });
};

/** 10,000,000.00003 DEMO-BONK: four shares of 2,500,000 and a remainder of 3 base units. */
const BUDGET_UNITS = 1_000_000_000_003n;
const SHARE_UNITS = 250_000_000_000n;
const FUNDED_UNITS = 1_000_000_000_000n;
const REMAINDER_UNITS = 3n;
const SENDER_START = 2_000_000_000_000n;

let db: TestDatabase;
let clock: Date;
let chain: FakeChain;
let market: FakeMarket;
let deps: DropDeps;
const viewers: Record<string, Viewer> = {};
const wallets: Record<string, Keypair> = {};
const approver = Keypair.generate();
for (const login of ["sender", "ann", "bob", "cat", "dan", "eve"]) wallets[login] = Keypair.generate();

before(async () => {
  db = await createTestDatabase();
});
after(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.reset();
  clock = new Date("2026-12-15T05:00:00Z");
  chain = new FakeChain(programId, mint, () => BigInt(Math.floor(clock.getTime() / 1000)));
  chain.fund(wallets.sender.publicKey, SENDER_START);
  market = fakeMarket(priceView());
  deps = { db, chain, programId, approver, tokens: [token], github: { fetch: github }, now: () => clock, market };
  for (const login of ["sender", "ann", "bob", "cat", "dan", "eve"]) {
    const record = await upsertVerifiedIdentity(db, { provider: "github", providerUserId: String(accounts[login].id), login, avatarUrl: null }, clock);
    viewers[login] = { identityId: record.id, provider: "github", providerUserId: record.providerUserId, login, avatarUrl: null };
  }
});

const rainDraft = (overrides: Record<string, unknown> = {}) => ({
  caption: "Ship day snacks are on me",
  templateId: "sleepy-keyboard",
  recipients: ["ann", "bob", "cat", "dan"],
  amount: "10000000.00003",
  token: "DEMO-BONK",
  ...overrides,
});

function signWith(base64: string, signer: Keypair): string {
  const tx = Transaction.from(Buffer.from(base64, "base64"));
  tx.partialSign(signer);
  return tx.serialize({ requireAllSignatures: false }).toString("base64");
}

async function fundRain(input: Record<string, unknown> = rainDraft(), key = "fund-key-0000000001"): Promise<string> {
  const created = await createDrop(deps, viewers.sender, { ...input, wallet: wallets.sender.publicKey.toBase58(), idempotencyKey: key });
  const result = await submitOperation(deps, viewers.sender, created.operationId, signWith(created.transaction, wallets.sender));
  assert.equal(result.state, "confirmed");
  return created.publicId;
}

async function claimAs(login: string, publicId: string, key = `claim-${login}-0000000001`, extra: Record<string, unknown> = {}) {
  const prepared = await prepareClaim(deps, viewers[login], publicId, { wallet: wallets[login].publicKey.toBase58(), idempotencyKey: key, ...extra });
  return { prepared, result: await submitOperation(deps, viewers[login], prepared.operationId, signWith(prepared.transaction, wallets[login])) };
}

const rejectsWith = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: unknown) => error instanceof DropError && error.code === code);

describe("Token Rain with four slots", () => {
  it("funds four equal shares, each guest claims their own slot once, and a fifth account is refused", async () => {
    const preview = await previewDrop(deps, viewers.sender, rainDraft());
    assert.deepEqual(preview.guests.map((guest) => guest.login), ["ann", "bob", "cat", "dan"]);
    assert.equal(preview.units, BUDGET_UNITS.toString());
    assert.equal(preview.shareUnits, SHARE_UNITS.toString());
    assert.equal(preview.shareDisplay, "2500000");
    assert.equal(preview.fundedUnits, FUNDED_UNITS.toString());
    assert.equal(preview.remainderUnits, REMAINDER_UNITS.toString());

    const publicId = await fundRain();
    const drop = await findDropByPublicId(db, publicId);
    assert.ok(drop);
    assert.equal(drop.slotCount, 4);
    assert.equal(drop.mode, "rain");
    assert.deepEqual(
      drop.slots.map((slot) => [slot.index, slot.providerUserId, slot.recipientLogin, slot.status]),
      [[0, "201", "ann", "reserved"], [1, "202", "bob", "reserved"], [2, "203", "cat", "reserved"], [3, "204", "dan", "reserved"]],
      "one guest_slot row per guest, in roster order",
    );

    // The chain holds share × 4; the remainder never left the sender.
    const vault = associatedTokenAddress(mint, dropAddress(programId, Buffer.from(drop.dropIdHex, "hex")));
    assert.equal(chain.tokens.get(vault.toBase58()), FUNDED_UNITS);
    assert.equal(chain.balanceOf(wallets.sender.publicKey), SENDER_START - FUNDED_UNITS);
    const account = await chain.readDrop(new PublicKey(drop.dropAddress));
    assert.equal(account?.slotCount, 4);
    assert.equal(account?.shareUnits, SHARE_UNITS);

    // One hash over the ordered roster, recomputable from the stored rows.
    const commitment = rosterCommitment(
      drop.slots.map((slot) => ({
        dropId: Buffer.from(drop.dropIdHex, "hex"),
        slot: slot.index,
        shareUnits: drop.shareUnits,
        salt: Buffer.from(slot.saltHex, "hex"),
        provider: slot.provider,
        providerUserId: slot.providerUserId,
      })),
    );
    assert.equal(Buffer.from(account?.rosterCommitment ?? []).toString("hex"), Buffer.from(commitment).toString("hex"));

    // Claims in any order; the server picks each guest's own slot.
    for (const [login, slot] of [["cat", 2], ["ann", 0], ["dan", 3], ["bob", 1]] as const) {
      const { prepared, result } = await claimAs(login, publicId);
      assert.equal(result.state, "confirmed", `${login} claims`);
      assert.equal((await findOperation(db, prepared.operationId))?.slotIndex, slot, `${login} gets slot ${slot}`);
      assert.equal(chain.balanceOf(wallets[login].publicKey), SHARE_UNITS, `${login} receives exactly one share`);
      if (login === "cat") {
        assert.equal((await getGiftView(db, publicId, null, clock))?.claimedCount, 1);
        await rejectsWith(claimAs("cat", publicId, "claim-cat-0000000002"), "already_claimed");
      }
    }

    await rejectsWith(prepareClaim(deps, viewers.eve, publicId, { wallet: wallets.eve.publicKey.toBase58(), idempotencyKey: "claim-eve-0000000001" }), "already_claimed");
    await rejectsWith(claimAs("ann", publicId, "claim-ann-0000000002"), "already_claimed");

    // Nothing is outstanding: share × 4 + remainder = budget, and the vault is empty.
    const settled = await chain.readDrop(new PublicKey(drop.dropAddress));
    assert.equal(settled?.claimedCount, 4);
    assert.equal(settled?.claimedBitmap, 0b1111n);
    assert.equal(chain.tokens.get(vault.toBase58()), 0n);
    const paid = ["ann", "bob", "cat", "dan"].reduce((sum, login) => sum + chain.balanceOf(wallets[login].publicKey), 0n);
    assert.equal(paid + REMAINDER_UNITS, BUDGET_UNITS);
    assert.equal(chain.balanceOf(wallets.sender.publicKey) + paid, SENDER_START);

    const view = await getGiftView(db, publicId, null, clock);
    assert.equal(view?.status, "claimed");
    assert.equal(view?.claimedCount, 4);
    assert.equal(view?.guestCount, 4);
  });

  it("refuses an account outside the roster while slots are still open", async () => {
    const publicId = await fundRain();
    await claimAs("ann", publicId);
    await rejectsWith(prepareClaim(deps, viewers.eve, publicId, { wallet: wallets.eve.publicKey.toBase58(), idempotencyKey: "claim-eve-0000000001" }), "wrong_account");
    await rejectsWith(prepareClaim(deps, viewers.sender, publicId, { wallet: wallets.sender.publicKey.toBase58(), idempotencyKey: "claim-snd-0000000001" }), "wrong_account");
  });

  it("picks the slot on the server and ignores a slot the browser names", async () => {
    const publicId = await fundRain();
    const { prepared, result } = await claimAs("bob", publicId, "claim-bob-0000000001", { slot: 0, slotIndex: 0 });
    assert.equal(result.state, "confirmed");
    assert.equal((await findOperation(db, prepared.operationId))?.slotIndex, 1);
    assert.equal((await findDropByPublicId(db, publicId))?.slots[0].status, "reserved", "Ann's slot is untouched");
  });

  it("co-signs only for the slot the signed-in account owns", async () => {
    const publicId = await fundRain();
    const prepared = await prepareClaim(deps, viewers.bob, publicId, { wallet: wallets.bob.publicKey.toBase58(), idempotencyKey: "claim-bob-0000000001" });
    // As if a bug had recorded Ann's slot for Bob's operation.
    await db.query("UPDATE operation SET slot_index = 0 WHERE id = $1", [prepared.operationId]);
    const sentBefore = chain.sent.length;
    await rejectsWith(submitOperation(deps, viewers.bob, prepared.operationId, signWith(prepared.transaction, wallets.bob)), "wrong_account");
    assert.equal(chain.sent.length, sentBefore, "nothing was co-signed or sent");

    const drop = await findDropByPublicId(db, publicId);
    assert.ok(drop);
    assert.equal(claimRefusal(drop, viewers.bob, clock, 0)?.code, "wrong_account");
    assert.equal(claimRefusal(drop, viewers.bob, clock, 1), null);
    assert.equal(claimRefusal(drop, viewers.bob, clock), null);
  });

  it("shows how many guests claimed without revealing the roster, except to the sender", async () => {
    const publicId = await fundRain();
    const { result } = await claimAs("bob", publicId);

    for (const viewer of [null, viewers.eve]) {
      const view = await getGiftView(db, publicId, viewer, clock);
      assert.equal(view?.status, "claimable");
      assert.equal(view?.claimedCount, 1);
      assert.equal(view?.guestCount, 4);
      assert.equal(view?.claimSignature, null, "no guest's claim is linked for outsiders");
      const text = JSON.stringify(view);
      for (const secret of ['"ann"', '"bob"', '"cat"', '"dan"', '"201"', '"202"']) assert.ok(!text.includes(secret), `hides ${secret}`);
    }

    const forBob = await getGiftView(db, publicId, viewers.bob, clock);
    assert.equal(forBob?.viewer, "recipient");
    assert.equal(forBob?.viewerClaimed, true);
    assert.equal(forBob?.claimSignature, result.signature);
    assert.equal(forBob?.guests, undefined);

    const forCat = await getGiftView(db, publicId, viewers.cat, clock);
    assert.equal(forCat?.viewer, "recipient");
    assert.equal(forCat?.viewerClaimed, false);
    assert.ok(!JSON.stringify(forCat).includes('"bob"'), "a guest does not see the other guests");

    const forSender = await getGiftView(db, publicId, viewers.sender, clock);
    assert.deepEqual(forSender?.guests, [
      { login: "ann", claimed: false },
      { login: "bob", claimed: true },
      { login: "cat", claimed: false },
      { login: "dan", claimed: false },
    ]);
  });

  it("refuses duplicates, self-sends, organizations, missing accounts and more than four guests", async () => {
    await rejectsWith(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["ann", "ANN"] })), "invalid_input");
    await rejectsWith(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["ann", "ann-old"] })), "duplicate_recipient");
    await rejectsWith(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["ann", "sender"] })), "self_send");
    await rejectsWith(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["ann", "some-org"] })), "recipient_not_user");
    await rejectsWith(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["ann", "ghost"] })), "recipient_not_found");
    await rejectsWith(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["ann", "bob", "cat", "dan", "eve"] })), "invalid_input");
    await rejectsWith(
      createDrop(deps, viewers.sender, { ...rainDraft({ recipients: ["ann", "ann-old"] }), wallet: wallets.sender.publicKey.toBase58(), idempotencyKey: "fund-key-0000000009" }),
      "duplicate_recipient",
    );
  });

  it("names the guest whose account cannot be used, on the guest list field", async () => {
    const refusal = (code: string, login: string) => (error: unknown) =>
      error instanceof DropError && error.code === code && (error.fields?.recipients ?? "").includes(`@${login}`);
    await assert.rejects(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["ann", "ghost"] })), refusal("recipient_not_found", "ghost"));
    await assert.rejects(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["some-org", "ann"] })), refusal("recipient_not_user", "some-org"));
    await assert.rejects(previewDrop(deps, viewers.sender, rainDraft({ recipients: ["ann", "sender"] })), refusal("self_send", "sender"));
  });

  it("needs the sender to hold only share × guests, since the remainder stays with them", async () => {
    chain.fund(wallets.sender.publicKey, FUNDED_UNITS);
    const publicId = await fundRain();
    assert.equal(chain.balanceOf(wallets.sender.publicKey), 0n);
    assert.equal((await getGiftView(db, publicId, null, clock))?.status, "claimable");

    chain.fund(wallets.sender.publicKey, FUNDED_UNITS - 1n);
    await rejectsWith(
      createDrop(deps, viewers.sender, { ...rainDraft(), wallet: wallets.sender.publicKey.toBase58(), idempotencyKey: "fund-key-0000000002" }),
      "insufficient_balance",
    );
  });

  it("refuses a budget too small for one base unit per guest", async () => {
    await rejectsWith(previewDrop(deps, viewers.sender, rainDraft({ amount: "0.00003" })), "invalid_input");
  });

  it("keeps a one-person gift a single slot", async () => {
    const publicId = await fundRain(rainDraft({ recipients: undefined, recipient: "ann", amount: "12.345" }));
    const drop = await findDropByPublicId(db, publicId);
    assert.equal(drop?.slotCount, 1);
    assert.equal(drop?.mode, "single");
    assert.equal(drop?.shareUnits, 1_234_500n);
    assert.equal((await getGiftView(db, publicId, viewers.sender, clock))?.recipientLogin, "ann");
  });
});

describe("USD budgets in the composer", () => {
  /** $5 at $0.00000187 buys 267,379,679,144 base units: four shares of 66,844,919,786. */
  const usdDraft = (overrides: Record<string, unknown> = {}) => rainDraft({ amountMode: "usd", amountUsd: "5", amount: undefined, ...overrides });

  it("converts dollars to exact units on the server from a fresh price, and funds exactly what was reviewed", async () => {
    const preview = await previewDrop(deps, viewers.sender, usdDraft());
    assert.equal(preview.amountMode, "usd");
    assert.equal(preview.requestedUsd, "5");
    assert.equal(preview.units, "267379679144");
    assert.equal(preview.amountDisplay, "2673796.79144");
    assert.equal(preview.shareUnits, "66844919786");
    assert.equal(preview.remainderUnits, "0");
    assert.equal(preview.price?.priceUsd, "0.00000187");
    assert.equal(preview.price?.sourceTime, "2026-12-14T11:59:00.000Z", "CoinGecko's own time is shown");
    assert.equal(preview.usd?.share, "1.2499999999982");
    assert.equal(preview.sizing.budgetKind, "usd", "Why this amount? explains the same figures");
    assert.equal(preview.sizing.shareUnits, preview.shareUnits);
    assert.equal(preview.sizing.usd?.perGuestUsd, preview.usd?.share);

    const publicId = await fundRain(usdDraft({ amount: preview.amountDisplay }));
    assert.equal(chain.balanceOf(wallets.sender.publicKey), SENDER_START - 267_379_679_144n);
    assert.equal((await findDropByPublicId(db, publicId))?.shareUnits, 66_844_919_786n);
  });

  it("refuses to fund a USD budget when the price moved since the review, and says the new amount", async () => {
    const preview = await previewDrop(deps, viewers.sender, usdDraft());
    market.view = priceView({ priceUsd: "0.00000188" });
    const sentBefore = chain.sent.length;
    await assert.rejects(
      createDrop(deps, viewers.sender, { ...usdDraft({ amount: preview.amountDisplay }), wallet: wallets.sender.publicKey.toBase58(), idempotencyKey: "fund-key-0000000001" }),
      (error: unknown) => error instanceof DropError && error.code === "price_changed" && /2659574\.46808/.test(error.message),
    );
    assert.equal(chain.sent.length, sentBefore);
    assert.equal((await db.query<{ count: string }>("SELECT count(*)::text AS count FROM operation")).rows[0].count, "0", "nothing was prepared");
  });

  it("blocks USD entry while the price is stale or missing, but an exact token budget still works", async () => {
    market.view = stalePriceView();
    await rejectsWith(previewDrop(deps, viewers.sender, usdDraft()), "price_stale");
    await rejectsWith(
      createDrop(deps, viewers.sender, { ...usdDraft({ amount: "2673796.79144" }), wallet: wallets.sender.publicKey.toBase58(), idempotencyKey: "fund-key-0000000001" }),
      "price_stale",
    );
    const stale = await previewDrop(deps, viewers.sender, rainDraft());
    assert.equal(stale.usd, null);
    assert.equal(stale.price?.freshness.fresh, false);

    market.view = null;
    await rejectsWith(previewDrop(deps, viewers.sender, usdDraft()), "price_unavailable");
    const missing = await previewDrop(deps, viewers.sender, rainDraft());
    assert.equal(missing.price, null);
    assert.equal(missing.shareUnits, SHARE_UNITS.toString());
    await fundRain(rainDraft(), "fund-key-0000000002");
  });

  it("passes the demo's simulated stale request through to the price reader", async () => {
    await rejectsWith(previewDrop(deps, viewers.sender, usdDraft({ simulate: "stale" })), "price_stale");
    assert.deepEqual(market.calls.at(-1), { symbol: "DEMO-BONK", simulate: true });
    await previewDrop(deps, viewers.sender, usdDraft({ simulate: "yes please" }));
    assert.deepEqual(market.calls.at(-1), { symbol: "DEMO-BONK", simulate: false }, "only the exact value 'stale' asks");
  });
});
