import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { safeReturnTo } from "./return-to";

describe("safeReturnTo", () => {
  it("keeps a path on this site, with its query", () => {
    assert.equal(safeReturnTo("/g/abc123"), "/g/abc123");
    assert.equal(safeReturnTo("/send?draft=1"), "/send?draft=1");
  });

  it("falls back to the home page for anything that could leave the site", () => {
    for (const value of [
      null,
      undefined,
      "",
      "g/abc",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "https://evil.example/g/1",
      "javascript:alert(1)",
      "/g/\u0000x",
      "/g/\nx",
      `/${"a".repeat(600)}`,
    ]) {
      assert.equal(safeReturnTo(value), "/", `for ${JSON.stringify(value)}`);
    }
  });

  it("refuses a path that only becomes protocol-relative once its dot segments are resolved", () => {
    for (const value of ["/..//evil.example/x", "/.//evil.example/x", "/%2e%2e//evil.example/x", "/%2E//evil.example", "/a/../..//evil.example"]) {
      assert.equal(safeReturnTo(value), "/", `for ${JSON.stringify(value)}`);
    }
  });

  it("drops a fragment and normalizes dot segments", () => {
    assert.equal(safeReturnTo("/g/abc#claim"), "/g/abc");
    assert.equal(safeReturnTo("/a/../g/abc"), "/g/abc");
  });
});
