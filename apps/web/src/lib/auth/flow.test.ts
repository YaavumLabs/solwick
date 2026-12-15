import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { createTestDatabase, type TestDatabase } from "../../test-support/pglite";
import type { FetchLike } from "./github";
import { SignInError, finishSignIn, startSignIn, type SignInDeps } from "./flow";
import { readSession } from "./session";

const secret = "test-session-secret-at-least-32-chars";
let clock = new Date("2026-12-15T05:00:00Z");

let db: TestDatabase;
before(async () => {
  db = await createTestDatabase();
});
after(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.reset();
  clock = new Date("2026-12-15T05:00:00Z");
});

interface GithubStub {
  fetch: FetchLike;
  tokenRequests: URLSearchParams[];
}

function githubStub(account = { id: 583231, login: "octocat", type: "User" }): GithubStub {
  const tokenRequests: URLSearchParams[] = [];
  return {
    tokenRequests,
    fetch: async (url, init = {}) => {
      if (url === "https://github.com/login/oauth/access_token") {
        tokenRequests.push(new URLSearchParams(String(init.body)));
        return Response.json({ access_token: "gho_test" });
      }
      if (url === "https://api.github.com/user") return Response.json(account);
      return new Response("unexpected", { status: 500 });
    },
  };
}

function deps(fetch: FetchLike): SignInDeps {
  return {
    db,
    secret,
    github: { clientId: "client-1", clientSecret: "secret-1", redirectUri: "http://localhost:3000/api/oauth/github/callback" },
    fetch,
    now: () => clock,
  };
}

const stateOf = (authorizeUrl: string) => new URL(authorizeUrl).searchParams.get("state");

describe("GitHub sign-in", () => {
  it("signs in with PKCE and opens a session for the numeric account id", async () => {
    const github = githubStub();
    const started = await startSignIn(deps(github.fetch), "/g/abc");
    const url = new URL(started.authorizeUrl);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.ok(started.flowToken.length >= 43);

    const finished = await finishSignIn(deps(github.fetch), { flowToken: started.flowToken, state: stateOf(started.authorizeUrl), code: "code-1" });
    assert.equal(finished.returnTo, "/g/abc");
    assert.equal(finished.identity.providerUserId, "583231");

    const verifier = github.tokenRequests[0].get("code_verifier");
    assert.ok(verifier && verifier.length >= 43, "the verifier goes to GitHub with the code");
    const { createHash } = await import("node:crypto");
    assert.equal(createHash("sha256").update(verifier).digest("base64url"), url.searchParams.get("code_challenge"));

    const viewer = await readSession(db, secret, finished.sessionToken, clock);
    assert.equal(viewer?.login, "octocat");
  });

  it("is single use: the same callback cannot sign in twice", async () => {
    const github = githubStub();
    const started = await startSignIn(deps(github.fetch), "/");
    const params = { flowToken: started.flowToken, state: stateOf(started.authorizeUrl), code: "code-1" };
    await finishSignIn(deps(github.fetch), params);
    await assert.rejects(finishSignIn(deps(github.fetch), params), { code: "flow_expired" });
  });

  it("is bound to the browser that started it: another browser's cookie does not match", async () => {
    const github = githubStub();
    const victim = await startSignIn(deps(github.fetch), "/");
    const attacker = await startSignIn(deps(github.fetch), "/");
    await assert.rejects(
      finishSignIn(deps(github.fetch), { flowToken: attacker.flowToken, state: stateOf(victim.authorizeUrl), code: "code-1" }),
      { code: "state_mismatch" },
    );
    assert.equal(github.tokenRequests.length, 0, "no code is exchanged on a mismatch");
  });

  it("refuses a callback with no flow cookie, and one after the flow expired", async () => {
    const github = githubStub();
    const started = await startSignIn(deps(github.fetch), "/");
    await assert.rejects(finishSignIn(deps(github.fetch), { flowToken: undefined, state: "x", code: "c" }), { code: "flow_missing" });

    clock = new Date(clock.getTime() + 11 * 60_000);
    await assert.rejects(
      finishSignIn(deps(github.fetch), { flowToken: started.flowToken, state: stateOf(started.authorizeUrl), code: "c" }),
      { code: "flow_expired" },
    );
  });

  it("refuses a callback without a code", async () => {
    const github = githubStub();
    const started = await startSignIn(deps(github.fetch), "/");
    await assert.rejects(
      finishSignIn(deps(github.fetch), { flowToken: started.flowToken, state: stateOf(started.authorizeUrl), code: null }),
      (error: unknown) => error instanceof SignInError && error.code === "github_denied",
    );
  });

  it("keeps the return path on this site", async () => {
    const github = githubStub();
    const started = await startSignIn(deps(github.fetch), "https://evil.example/");
    const finished = await finishSignIn(deps(github.fetch), { flowToken: started.flowToken, state: stateOf(started.authorizeUrl), code: "c" });
    assert.equal(finished.returnTo, "/");
  });

  it("reports GitHub being down as unavailable", async () => {
    const started = await startSignIn(deps(githubStub().fetch), "/");
    const down: FetchLike = async () => new Response("bad gateway", { status: 502 });
    await assert.rejects(
      finishSignIn(deps(down), { flowToken: started.flowToken, state: stateOf(started.authorizeUrl), code: "c" }),
      { code: "github_unavailable" },
    );
  });
});
