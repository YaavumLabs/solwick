import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createTestDatabase, type TestDatabase } from "../../test-support/pglite";
import { upsertVerifiedIdentity } from "../db/auth-store";
import { SESSION_TTL_MS, endSession, readSession, startSession } from "./session";

const secret = "test-session-secret-at-least-32-chars";
const now = new Date("2026-12-15T05:00:00Z");
const later = (ms: number) => new Date(now.getTime() + ms);

let db: TestDatabase;
let identityId: string;
before(async () => {
  db = await createTestDatabase();
});
after(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  identityId = (await upsertVerifiedIdentity(db, { provider: "github", providerUserId: "583231", login: "octocat", avatarUrl: null }, now)).id;
});

describe("sessions", () => {
  it("returns the viewer for a fresh token", async () => {
    const token = await startSession(db, secret, identityId, now);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(await readSession(db, secret, token, later(1_000)), {
      identityId,
      provider: "github",
      providerUserId: "583231",
      login: "octocat",
      avatarUrl: null,
    });
  });

  it("stores only a keyed hash, so the raw token is not in the database", async () => {
    const token = await startSession(db, secret, identityId, now);
    const { rows } = await db.query<{ id: string }>("SELECT id FROM auth_session");
    assert.notEqual(rows[0].id, token);
    assert.equal(await readSession(db, "another-secret-that-is-32-chars-long", token, now), null);
  });

  it("is short: it ends after the time limit", async () => {
    const token = await startSession(db, secret, identityId, now);
    assert.equal(await readSession(db, secret, token, later(SESSION_TTL_MS)), null);
    assert.ok(SESSION_TTL_MS <= 2 * 60 * 60_000);
  });

  it("ends when the viewer signs out", async () => {
    const token = await startSession(db, secret, identityId, now);
    await endSession(db, secret, token, later(1_000));
    assert.equal(await readSession(db, secret, token, later(2_000)), null);
  });

  it("ignores a missing or malformed cookie without touching the database", async () => {
    assert.equal(await readSession(db, secret, undefined, now), null);
    assert.equal(await readSession(db, secret, "", now), null);
    assert.equal(await readSession(db, secret, "x".repeat(500), now), null);
    assert.equal(await readSession(db, secret, "not a token!", now), null);
  });
});
