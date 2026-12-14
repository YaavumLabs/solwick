import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { codeChallengeS256, createPkcePair, hashToken, randomToken, safeEqual } from "./pkce";

describe("PKCE", () => {
  it("derives the S256 challenge from the RFC 7636 example verifier", () => {
    // RFC 7636 appendix B.
    assert.equal(
      codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("creates a verifier of 43 unreserved characters and its matching challenge", () => {
    const pair = createPkcePair();
    assert.match(pair.verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(pair.challenge, codeChallengeS256(pair.verifier));
  });

  it("refuses a verifier outside the RFC's length and alphabet", () => {
    assert.throws(() => codeChallengeS256("short"), RangeError);
    assert.throws(() => codeChallengeS256(`${"a".repeat(42)}!`), RangeError);
    assert.throws(() => codeChallengeS256("a".repeat(129)), RangeError);
  });
});

describe("randomToken", () => {
  it("returns unpadded base64url of the requested entropy and never repeats", () => {
    const first = randomToken(32);
    assert.match(first, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(first, randomToken(32));
    assert.match(randomToken(16), /^[A-Za-z0-9_-]{22}$/);
  });

  it("refuses fewer than 16 bytes", () => {
    assert.throws(() => randomToken(8), RangeError);
  });
});

describe("hashToken", () => {
  it("is keyed: the same token hashes differently under another secret", () => {
    const secret = "s".repeat(32);
    assert.equal(hashToken(secret, "abc"), hashToken(secret, "abc"));
    assert.notEqual(hashToken(secret, "abc"), hashToken("t".repeat(32), "abc"));
    assert.match(hashToken(secret, "abc"), /^[0-9a-f]{64}$/);
  });
});

describe("safeEqual", () => {
  it("compares strings without short-circuiting on length", () => {
    assert.equal(safeEqual("abc", "abc"), true);
    assert.equal(safeEqual("abc", "abd"), false);
    assert.equal(safeEqual("abc", "abcd"), false);
    assert.equal(safeEqual("", ""), true);
  });
});
