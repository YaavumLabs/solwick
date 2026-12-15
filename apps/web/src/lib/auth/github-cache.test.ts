import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGithubLookupCache } from "./github-cache";
import type { GithubAccount } from "./github";

const octocat: GithubAccount = { id: "583231", login: "octocat", type: "User", avatarUrl: null };

describe("the GitHub lookup cache", () => {
  it("remembers an account for a few minutes, whatever the login's case", () => {
    let now = 0;
    const cache = createGithubLookupCache({ now: () => now });
    cache.set("OctoCat", octocat);
    assert.deepEqual(cache.get("octocat")?.account, octocat);
    now += 9 * 60_000;
    assert.deepEqual(cache.get("OCTOCAT")?.account, octocat);
    now += 2 * 60_000;
    assert.equal(cache.get("octocat"), undefined, "gone after ten minutes");
  });

  it("remembers that a login does not exist for a minute only", () => {
    let now = 0;
    const cache = createGithubLookupCache({ now: () => now });
    cache.set("nobody-here", null);
    assert.equal(cache.get("nobody-here")?.account, null);
    now += 61_000;
    assert.equal(cache.get("nobody-here"), undefined);
  });

  it("records when each answer was fetched, so a later sign-in can prove it stale", () => {
    const cache = createGithubLookupCache({ now: () => 1_234 });
    cache.set("octocat", octocat);
    assert.equal(cache.get("octocat")?.fetchedAt.getTime(), 1_234);
  });

  it("forgets one login on request", () => {
    const cache = createGithubLookupCache();
    cache.set("octocat", octocat);
    cache.forget("Octocat");
    assert.equal(cache.get("octocat"), undefined);
  });

  it("stays bounded, dropping the oldest entry first", () => {
    const cache = createGithubLookupCache({ maxEntries: 2 });
    cache.set("a", { ...octocat, login: "a", id: "1" });
    cache.set("b", { ...octocat, login: "b", id: "2" });
    cache.set("c", { ...octocat, login: "c", id: "3" });
    assert.equal(cache.get("a"), undefined);
    assert.equal(cache.get("b")?.account?.id, "2");
    assert.equal(cache.get("c")?.account?.id, "3");
  });
});
