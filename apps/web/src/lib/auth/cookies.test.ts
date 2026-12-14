import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cookieOptions, flowCookieName, sessionCookieName } from "./cookies";

describe("cookies", () => {
  it("uses the __Host- prefix only when the site is served over https", () => {
    assert.equal(sessionCookieName(true), "__Host-md_session");
    assert.equal(sessionCookieName(false), "md_session");
    assert.equal(flowCookieName(true), "__Host-md_oauth");
    assert.equal(flowCookieName(false), "md_oauth");
  });

  it("keeps cookies away from scripts and other sites", () => {
    assert.deepEqual(cookieOptions(true, 600), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 600 });
    assert.equal(cookieOptions(false, 600).secure, false);
  });
});
