import assert from "node:assert/strict";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import type { FetchLike } from "../lib/auth/github";
import type { Viewer } from "../lib/auth/session";
import { upsertVerifiedIdentity } from "../lib/db/auth-store";
import { prepareClaim } from "../lib/drops/claim";
import { createDrop } from "../lib/drops/create";
import type { DropDeps, DropToken } from "../lib/drops/deps";
import { DropError } from "../lib/drops/errors";
import { submitOperation, type OperationView } from "../lib/drops/operations";
import { preparePass } from "../lib/drops/pass";
import { FakeChain } from "./fake-chain";
import { createTestDatabase, type TestDatabase } from "./pglite";

/**
 * The world the M3 tests run in: a real Postgres (PGlite), the fake program, a fake GitHub with a cast of
 * accounts, and a wallet per account. Helpers walk a gift through the same service calls the API routes make.
 */

export const programId = new PublicKey("2kfSWENGNzpoo27HvWaX7RGovC4Kb5xGhrXir39PHyzd");
export const mint = new PublicKey("CTZ3NABq38pWkjMBLE5N7jaMqfBy5AfKVjapXLGv1FQA");
export const DECIMALS = 5;
/** Whole tokens to base units: DEMO-BONK has 5 decimals. */
export const tokens = (whole: bigint): bigint => whole * 10n ** BigInt(DECIMALS);

export const token: DropToken = {
  symbol: "DEMO-BONK",
  name: "Demo BONK",
  mint: mint.toBase58(),
  decimals: DECIMALS,
  isTestToken: true,
  tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  marketId: "bonk",
  referenceMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
};

/** The spec's story: a friend tips the creator, who passes some to the developer, who passes some to a last friend. */
export const ACCOUNTS: Record<string, { id: number; type: string }> = {
  friend: { id: 100, type: "User" },
  creator: { id: 200, type: "User" },
  developer: { id: 300, type: "User" },
  lastfriend: { id: 400, type: "User" },
  stranger: { id: 500, type: "User" },
  "some-org": { id: 600, type: "Organization" },
  hop1: { id: 701, type: "User" },
  hop2: { id: 702, type: "User" },
  hop3: { id: 703, type: "User" },
  hop4: { id: 704, type: "User" },
  hop5: { id: 705, type: "User" },
  hop6: { id: 706, type: "User" },
};

const github: FetchLike = async (url) => {
  const login = /\/users\/([^/]+)$/.exec(url)?.[1]?.toLowerCase();
  const account = login ? ACCOUNTS[login] : undefined;
  return account && login ? Response.json({ ...account, login }) : new Response("Not Found", { status: 404 });
};

export interface PassRequest {
  readonly keepPercent?: number;
  readonly keepAmount?: string;
  readonly caption: string;
  readonly recipient: string;
}

export interface Harness {
  readonly db: TestDatabase;
  chain: FakeChain;
  deps: DropDeps;
  clock: Date;
  readonly approver: Keypair;
  /** Resets the database and the chain, and funds the friend's wallet with 20M DEMO-BONK. */
  reset(): Promise<void>;
  viewer(login: string): Promise<Viewer>;
  wallet(login: string): Keypair;
  signWith(base64: string, signer: Keypair): string;
  /** The friend funds a gift for `recipient` and it confirms. Returns its public id. */
  fundGift(recipient: string, amount: string, caption?: string): Promise<string>;
  /** The friend funds a Token Rain for `guests`, splitting the token `budget` equally, and it confirms. */
  fundRain(guests: readonly string[], budget: string, caption?: string): Promise<string>;
  claim(login: string, publicId: string, key?: string): Promise<OperationView>;
  pass(login: string, publicId: string, request: PassRequest, key?: string): Promise<OperationView>;
  close(): Promise<void>;
}

let keyCounter = 0;
const nextKey = (prefix: string) => `${prefix}-${String(++keyCounter).padStart(16, "0")}`;

export async function createHarness(): Promise<Harness> {
  const db = await createTestDatabase();
  const approver = Keypair.generate();
  const wallets = new Map<string, Keypair>();
  const wallet = (login: string) => {
    let keypair = wallets.get(login);
    if (!keypair) {
      keypair = Keypair.generate();
      wallets.set(login, keypair);
    }
    return keypair;
  };

  const signWith = (base64: string, signer: Keypair): string => {
    const tx = Transaction.from(Buffer.from(base64, "base64"));
    tx.partialSign(signer);
    return tx.serialize({ requireAllSignatures: false }).toString("base64");
  };

  const harness: Harness = {
    db,
    approver,
    clock: new Date("2026-12-15T05:00:00Z"),
    chain: undefined as unknown as FakeChain,
    deps: undefined as unknown as DropDeps,

    async reset() {
      await db.reset();
      harness.clock = new Date("2026-12-15T05:00:00Z");
      harness.chain = new FakeChain(programId, mint, () => BigInt(Math.floor(harness.clock.getTime() / 1000)));
      harness.chain.fund(wallet("friend").publicKey, tokens(20_000_000n));
      harness.deps = { db, chain: harness.chain, programId, approver, tokens: [token], github: { fetch: github }, now: () => harness.clock };
    },

    async viewer(login) {
      const account = ACCOUNTS[login];
      const record = await upsertVerifiedIdentity(db, { provider: "github", providerUserId: String(account.id), login, avatarUrl: null }, harness.clock);
      return { identityId: record.id, provider: "github", providerUserId: record.providerUserId, login, avatarUrl: null };
    },

    wallet,
    signWith,

    async fundGift(recipient, amount, caption = "Me waiting for the build to pass") {
      const sender = await harness.viewer("friend");
      const created = await createDrop(harness.deps, sender, {
        caption,
        templateId: "sleepy-keyboard",
        recipient,
        amount,
        token: "DEMO-BONK",
        wallet: wallet("friend").publicKey.toBase58(),
        idempotencyKey: nextKey("fund"),
      });
      const funded = await submitOperation(harness.deps, sender, created.operationId, signWith(created.transaction, wallet("friend")));
      assert.equal(funded.state, "confirmed", "the gift is funded");
      return created.publicId;
    },

    async fundRain(guests, budget, caption = "Shipping day for the whole team") {
      const sender = await harness.viewer("friend");
      const created = await createDrop(harness.deps, sender, {
        caption,
        templateId: "sleepy-keyboard",
        recipients: guests,
        amount: budget,
        token: "DEMO-BONK",
        wallet: wallet("friend").publicKey.toBase58(),
        idempotencyKey: nextKey("rain"),
      });
      const funded = await submitOperation(harness.deps, sender, created.operationId, signWith(created.transaction, wallet("friend")));
      assert.equal(funded.state, "confirmed", "the Token Rain is funded");
      return created.publicId;
    },

    async claim(login, publicId, key = nextKey("claim")) {
      const viewer = await harness.viewer(login);
      const prepared = await prepareClaim(harness.deps, viewer, publicId, { wallet: wallet(login).publicKey.toBase58(), idempotencyKey: key });
      return submitOperation(harness.deps, viewer, prepared.operationId, signWith(prepared.transaction, wallet(login)));
    },

    async pass(login, publicId, request, key = nextKey("pass")) {
      const viewer = await harness.viewer(login);
      const prepared = await preparePass(harness.deps, viewer, publicId, { ...request, wallet: wallet(login).publicKey.toBase58(), idempotencyKey: key });
      return submitOperation(harness.deps, viewer, prepared.operationId, signWith(prepared.transaction, wallet(login)));
    },

    close: () => db.close(),
  };
  await harness.reset();
  return harness;
}

export const rejectsWith = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof DropError, `expected a DropError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });
