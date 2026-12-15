import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createTestDatabase, type TestDatabase } from "../../test-support/pglite";
import {
  consumeAuthFlow,
  findActiveSession,
  insertAuthFlow,
  insertSession,
  revokeSession,
  upsertVerifiedIdentity,
} from "./auth-store";

const now = new Date("2026-12-15T05:00:00Z");
const minutes = (count: number) => new Date(now.getTime() + count * 60_000);

let db: TestDatabase;
before(async () => {
  db = await createTestDatabase();
});
after(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
});

describe("upsertVerifiedIdentity", () => {
  it("keys an identity on the numeric account id, so a login change updates the same row", async () => {
    const first = await upsertVerifiedIdentity(db, { provider: "github", providerUserId: "583231", login: "octocat", avatarUrl: null }, now);
    const renamed = await upsertVerifiedIdentity(db, { provider: "github", providerUserId: "583231", login: "octo-renamed", avatarUrl: null }, now);
    assert.equal(renamed.id, first.id);
    assert.equal(renamed.login, "octo-renamed");

    const other = await upsertVerifiedIdentity(db, { provider: "github", providerUserId: "1", login: "octocat", avatarUrl: null }, now);
    assert.notEqual(other.id, first.id, "a reused login is a different person");
  });

  it("refuses an id that is not a positive decimal", async () => {
    await assert.rejects(upsertVerifiedIdentity(db, { provider: "github", providerUserId: "abc", login: "x", avatarUrl: null }, now));
  });
});

describe("auth flows", () => {
  const flow = { id: "f".repeat(64), stateHash: "s".repeat(64), codeVerifier: "v".repeat(43), returnTo: "/g/abc", expiresAt: minutes(10) };

  it("can be consumed exactly once", async () => {
    await insertAuthFlow(db, flow, now);
    const consumed = await consumeAuthFlow(db, flow.id, minutes(1));
    assert.deepEqual(consumed, { stateHash: flow.stateHash, codeVerifier: flow.codeVerifier, returnTo: "/g/abc" });
    assert.equal(await consumeAuthFlow(db, flow.id, minutes(2)), null);
  });

  it("cannot be consumed once expired or if it never existed", async () => {
    await insertAuthFlow(db, flow, now);
    assert.equal(await consumeAuthFlow(db, flow.id, minutes(10)), null);
    assert.equal(await consumeAuthFlow(db, "0".repeat(64), now), null);
  });
});

describe("sessions", () => {
  it("finds an active session and its identity, and stops after expiry or revocation", async () => {
    const identity = await upsertVerifiedIdentity(db, { provider: "github", providerUserId: "583231", login: "octocat", avatarUrl: null }, now);
    await insertSession(db, { id: "a".repeat(64), identityId: identity.id, expiresAt: minutes(60) }, now);

    const found = await findActiveSession(db, "a".repeat(64), minutes(30));
    assert.equal(found?.providerUserId, "583231");
    assert.equal(found?.login, "octocat");

    assert.equal(await findActiveSession(db, "a".repeat(64), minutes(60)), null);

    await revokeSession(db, "a".repeat(64), minutes(5));
    assert.equal(await findActiveSession(db, "a".repeat(64), minutes(10)), null);
  });
});
