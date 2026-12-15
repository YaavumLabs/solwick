import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DropError } from "../drops/errors";
import { EnvError } from "../server/env";
import { ChainUnavailableError } from "../solana/chain";
import { HttpError, clientAddress, errorResponse, fail, isSameOrigin, ok, readJsonBody } from "./api";

const post = (body: string, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request("http://localhost:3000/api/x", { method: "POST", body, headers });

describe("response envelope", () => {
  it("wraps data and errors the same way, and is never cached", async () => {
    const good = ok({ a: 1 });
    assert.deepEqual(await good.json(), { success: true, data: { a: 1 }, error: null });
    assert.equal(good.headers.get("cache-control"), "no-store");

    const bad = fail(422, "self_send", "No.", { recipient: "That is you." });
    assert.equal(bad.status, 422);
    assert.deepEqual(await bad.json(), { success: false, data: null, error: { code: "self_send", message: "No.", fields: { recipient: "That is you." } } });
  });

  it("maps known errors to their status and hides unknown ones", async () => {
    assert.equal(errorResponse(new DropError("wrong_account", "Not yours.")).status, 403);
    assert.equal(errorResponse(new HttpError(415, "unsupported_media_type", "Send JSON.")).status, 415);
    assert.equal(errorResponse(new ChainUnavailableError()).status, 503, "a network outage is a retryable 503, not a 500");
    const unconfigured = errorResponse(new EnvError("DATABASE_URL is not set."));
    assert.equal(unconfigured.status, 503);
    assert.ok(!JSON.stringify(await unconfigured.json()).includes("DATABASE_URL"), "configuration details stay in the server log");

    const original = console.error;
    console.error = () => {};
    try {
      const unknown = errorResponse(new Error("secret detail"));
      assert.equal(unknown.status, 500);
      assert.ok(!JSON.stringify(await unknown.json()).includes("secret detail"));
    } finally {
      console.error = original;
    }
  });
});

describe("readJsonBody", () => {
  it("reads a JSON object", async () => {
    assert.deepEqual(await readJsonBody(post('{"a":1}')), { a: 1 });
  });

  it("refuses other content types, bad JSON and oversized bodies", async () => {
    await assert.rejects(readJsonBody(post("a=1", { "content-type": "application/x-www-form-urlencoded" })), { status: 415 });
    await assert.rejects(readJsonBody(post("{nope")), { status: 400 });
    await assert.rejects(readJsonBody(post(JSON.stringify({ a: "x".repeat(20_000) }))), { status: 413 });
  });

  it("stops reading a streamed body with no length as soon as it passes the limit", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 1_000) controller.close();
        else controller.enqueue(new Uint8Array(1_024).fill(32));
      },
    });
    const request = new Request("http://localhost:3000/api/x", { method: "POST", body: endless, headers: { "content-type": "application/json" }, duplex: "half" } as RequestInit);
    await assert.rejects(readJsonBody(request, 4_096), { status: 413 });
    assert.ok(pulled < 20, `read ${pulled} chunks before refusing`);
  });
});

describe("isSameOrigin", () => {
  it("accepts requests from the app's own origin only", () => {
    const from = (headers: Record<string, string>) => new Request("http://localhost:3000/api/x", { method: "POST", headers });
    assert.equal(isSameOrigin(from({ origin: "http://localhost:3000" }), "http://localhost:3000"), true);
    assert.equal(isSameOrigin(from({ origin: "https://evil.example" }), "http://localhost:3000"), false);
    assert.equal(isSameOrigin(from({ "sec-fetch-site": "same-origin" }), "http://localhost:3000"), true);
    assert.equal(isSameOrigin(from({ "sec-fetch-site": "cross-site" }), "http://localhost:3000"), false);
    assert.equal(isSameOrigin(from({}), "http://localhost:3000"), false);
  });
});

describe("clientAddress", () => {
  it("uses the first forwarded address, bounded in length", () => {
    const request = new Request("http://localhost:3000/", { headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } });
    assert.equal(clientAddress(request), "203.0.113.9");
    assert.equal(clientAddress(new Request("http://localhost:3000/")), "unknown");
  });
});
