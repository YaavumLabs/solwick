import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GithubError,
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchAuthenticatedUser,
  lookupGithubUser,
  parseGithubHandle,
  type FetchLike,
} from "./github";

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: (url: string, init: RequestInit) => Response): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (input, init = {}) => {
      const url = String(input);
      calls.push({ url, init });
      return respond(url, init);
    },
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("parseGithubHandle", () => {
  it("accepts a login, an @login and a profile URL", () => {
    assert.equal(parseGithubHandle("octocat"), "octocat");
    assert.equal(parseGithubHandle("  @Octo-Cat "), "Octo-Cat");
    assert.equal(parseGithubHandle("https://github.com/octocat"), "octocat");
    assert.equal(parseGithubHandle("github.com/octocat/"), "octocat");
    assert.equal(parseGithubHandle("https://www.github.com/octocat?tab=repositories"), "octocat");
  });

  it("refuses anything that is not a valid GitHub login", () => {
    for (const value of [
      "",
      "-octocat",
      "octocat-",
      "octo--cat",
      "a".repeat(40),
      "octo_cat",
      "https://gitlab.com/octocat",
      "https://github.com/octocat/repo",
      "https://github.com/settings",
      "octo cat",
    ]) {
      assert.equal(parseGithubHandle(value), null, `for ${JSON.stringify(value)}`);
    }
  });
});

describe("buildAuthorizeUrl", () => {
  it("asks for no scopes, uses S256 and forces the account picker", () => {
    const url = new URL(
      buildAuthorizeUrl({
        clientId: "client-1",
        redirectUri: "http://localhost:3000/api/oauth/github/callback",
        state: "state-1",
        codeChallenge: "challenge-1",
      }),
    );
    assert.equal(url.origin + url.pathname, "https://github.com/login/oauth/authorize");
    assert.equal(url.searchParams.get("client_id"), "client-1");
    assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:3000/api/oauth/github/callback");
    assert.equal(url.searchParams.get("state"), "state-1");
    assert.equal(url.searchParams.get("code_challenge"), "challenge-1");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("prompt"), "select_account");
    assert.equal(url.searchParams.get("scope"), "");
  });
});

describe("exchangeCodeForToken", () => {
  const params = {
    clientId: "client-1",
    clientSecret: "secret-1",
    code: "code-1",
    redirectUri: "http://localhost:3000/api/oauth/github/callback",
    codeVerifier: "v".repeat(43),
  };

  it("posts the code with the PKCE verifier and returns the access token", async () => {
    const { fetch, calls } = fakeFetch(() => json({ access_token: "gho_token", token_type: "bearer" }));
    assert.equal(await exchangeCodeForToken(fetch, params), "gho_token");

    assert.equal(calls[0].url, "https://github.com/login/oauth/access_token");
    assert.equal(calls[0].init.method, "POST");
    const body = new URLSearchParams(String(calls[0].init.body));
    assert.equal(body.get("code"), "code-1");
    assert.equal(body.get("code_verifier"), params.codeVerifier);
    assert.equal(body.get("client_secret"), "secret-1");
    assert.equal(new Headers(calls[0].init.headers).get("accept"), "application/json");
  });

  it("reports GitHub's refusal without echoing the code or secret", async () => {
    const { fetch } = fakeFetch(() => json({ error: "bad_verification_code", error_description: "The code passed is incorrect or expired." }));
    await assert.rejects(exchangeCodeForToken(fetch, params), (error: unknown) => {
      assert.ok(error instanceof GithubError);
      assert.equal(error.code, "denied");
      assert.doesNotMatch(error.message, /code-1|secret-1/);
      return true;
    });
  });

  it("treats a server error as unavailable", async () => {
    const { fetch } = fakeFetch(() => new Response("oops", { status: 502 }));
    await assert.rejects(exchangeCodeForToken(fetch, params), { code: "unavailable" });
  });
});

describe("fetchAuthenticatedUser", () => {
  it("returns the numeric account id as a string and the current login", async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ id: 583231, login: "octocat", type: "User", avatar_url: "https://avatars.githubusercontent.com/u/583231?v=4" }),
    );
    const user = await fetchAuthenticatedUser(fetch, "gho_token");
    assert.deepEqual(user, {
      id: "583231",
      login: "octocat",
      type: "User",
      avatarUrl: "https://avatars.githubusercontent.com/u/583231?v=4",
    });
    assert.equal(calls[0].url, "https://api.github.com/user");
    assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer gho_token");
  });

  it("refuses a response without a positive integer id", async () => {
    for (const id of [0, -1, 1.5, "583231", null, 2 ** 53]) {
      const { fetch } = fakeFetch(() => json({ id, login: "octocat", type: "User" }));
      await assert.rejects(fetchAuthenticatedUser(fetch, "t"), { code: "invalid_response" }, `for ${JSON.stringify(id)}`);
    }
  });

  it("drops an avatar URL that is not on GitHub's avatar host", async () => {
    const { fetch } = fakeFetch(() => json({ id: 1, login: "octocat", type: "User", avatar_url: "https://evil.example/a.png" }));
    assert.equal((await fetchAuthenticatedUser(fetch, "t")).avatarUrl, null);
  });

  it("maps a 401 to denied", async () => {
    const { fetch } = fakeFetch(() => json({ message: "Bad credentials" }, 401));
    await assert.rejects(fetchAuthenticatedUser(fetch, "t"), { code: "denied" });
  });
});

describe("lookupGithubUser", () => {
  it("resolves a login to its numeric account id", async () => {
    const { fetch, calls } = fakeFetch(() => json({ id: 9919, login: "github", type: "Organization", avatar_url: null }));
    const user = await lookupGithubUser(fetch, "github");
    assert.equal(user?.id, "9919");
    assert.equal(user?.type, "Organization");
    assert.equal(calls[0].url, "https://api.github.com/users/github");
    assert.equal(new Headers(calls[0].init.headers).get("authorization"), null);
  });

  it("sends the optional token to raise the rate limit", async () => {
    const { fetch, calls } = fakeFetch(() => json({ id: 1, login: "a", type: "User" }));
    await lookupGithubUser(fetch, "a", "ghp_lookup");
    assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer ghp_lookup");
  });

  it("returns null when the account does not exist", async () => {
    const { fetch } = fakeFetch(() => json({ message: "Not Found" }, 404));
    assert.equal(await lookupGithubUser(fetch, "nobody-here"), null);
  });

  it("reports a rate limit separately", async () => {
    const { fetch } = fakeFetch(() => json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" }));
    await assert.rejects(lookupGithubUser(fetch, "octocat"), { code: "rate_limited" });
  });

  it("refuses to look up an invalid login without calling GitHub", async () => {
    const { fetch, calls } = fakeFetch(() => json({}));
    await assert.rejects(lookupGithubUser(fetch, "../user"), RangeError);
    assert.equal(calls.length, 0);
  });

  it("treats a network failure as unavailable", async () => {
    const fetch: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    await assert.rejects(lookupGithubUser(fetch, "octocat"), { code: "unavailable" });
  });
});
