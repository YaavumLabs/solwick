import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { ACCOUNTS, createHarness, rejectsWith, type Harness } from "../../test-support/drop-harness";
import { createGithubLookupCache } from "../auth/github-cache";
import type { FetchLike } from "../auth/github";
import type { Viewer } from "../auth/session";
import { upsertVerifiedIdentity } from "../db/auth-store";
import { findDropByPublicId } from "../db/drop-store";
import { prepareClaim } from "./claim";

/**
 * Protecting the shared GitHub quota (M5). Keyless GitHub allows 60 lookups an hour, so repeated lookups of
 * the same login come from a short cache. A cached answer is only a hint: it is dropped once a sign-in shows
 * the login now belongs to another account, and claims always match the signed-in account's numeric ID.
 */

let h: Harness;
before(async () => {
  h = await createHarness();
});
after(async () => {
  await h.close();
});

/** GitHub as seen from the server: who holds each login right now, and how many lookups were made. */
let owners: Map<string, number>;
let lookups: number;
let githubDown: boolean;

beforeEach(async () => {
  await h.reset();
  owners = new Map(Object.entries(ACCOUNTS).map(([login, account]) => [login, account.id]));
  lookups = 0;
  githubDown = false;
  const fetch: FetchLike = async (url) => {
    lookups += 1;
    if (githubDown) throw new Error("network down");
    const login = /\/users\/([^/]+)$/.exec(url)?.[1]?.toLowerCase();
    const id = login ? owners.get(login) : undefined;
    return id && login ? Response.json({ id, login, type: "User" }) : new Response("Not Found", { status: 404 });
  };
  const cache = createGithubLookupCache({ now: () => h.clock.getTime() });
  h.deps = { ...h.deps, github: { fetch, cache } };
});

const later = (ms: number) => {
  h.clock = new Date(h.clock.getTime() + ms);
};

async function signIn(providerUserId: string, login: string): Promise<Viewer> {
  const record = await upsertVerifiedIdentity(h.db, { provider: "github", providerUserId, login, avatarUrl: null }, h.clock);
  return { identityId: record.id, provider: "github", providerUserId, login, avatarUrl: null };
}

describe("GitHub lookups", () => {
  it("looks a login up once for repeated gifts to the same person, whatever the case", async () => {
    await h.fundGift("creator", "1000");
    await h.fundGift("Creator", "1000");
    assert.equal(lookups, 1);
  });

  it("looks the login up again once the cached answer is ten minutes old", async () => {
    await h.fundGift("creator", "1000");
    later(11 * 60_000);
    await h.fundGift("creator", "1000");
    assert.equal(lookups, 2);
  });

  it("does not cache a failure: the next attempt asks GitHub again", async () => {
    githubDown = true;
    await rejectsWith(h.fundGift("creator", "1000"), "github_unavailable");
    githubDown = false;
    await h.fundGift("creator", "1000");
    assert.equal(lookups, 2);
  });

  it("drops a cached answer once someone else signs in holding that login, and binds the gift to them", async () => {
    await h.fundGift("creator", "1000");
    // The login changes hands on GitHub, and its new owner signs in here.
    owners.set("creator", 999);
    later(1_000);
    await signIn("999", "creator");
    later(1_000);

    const gift = await h.fundGift("creator", "1000");
    assert.equal(lookups, 2, "the stale answer was not used");
    assert.equal((await findDropByPublicId(h.db, gift))?.slot.providerUserId, "999");
  });

  it("drops a cached \"no such login\" once someone signs in holding that login", async () => {
    await rejectsWith(h.fundGift("newcomer", "1000"), "recipient_not_found");
    // The login is created on GitHub and its owner signs in here, within the minute the miss is cached.
    owners.set("newcomer", 777);
    later(1_000);
    await signIn("777", "newcomer");
    later(1_000);

    const gift = await h.fundGift("newcomer", "1000");
    assert.equal(lookups, 2, "the cached miss was not used");
    assert.equal((await findDropByPublicId(h.db, gift))?.slot.providerUserId, "777");
  });

  it("matches claims on the numeric ID, so a login that changed hands cannot claim the old owner's gift", async () => {
    // Bound while @creator was account 200. The login then moves to account 999 before anyone signs in.
    const gift = await h.fundGift("creator", "1000");
    owners.set("creator", 999);
    const newOwner = await signIn("999", "creator");
    await rejectsWith(prepareClaim(h.deps, newOwner, gift, { wallet: h.wallet("creator").publicKey.toBase58(), idempotencyKey: "claim-new-owner-0001" }), "wrong_account");

    // The original account, now under another name, still can.
    const original = await signIn("200", "creator-renamed");
    const prepared = await prepareClaim(h.deps, original, gift, { wallet: h.wallet("creator").publicKey.toBase58(), idempotencyKey: "claim-old-owner-0001" });
    assert.ok(prepared.operationId);
  });
});
