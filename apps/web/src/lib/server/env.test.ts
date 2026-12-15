import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Keypair } from "@solana/web3.js";
import { EnvError, createEnvReader } from "./env";

const secretKey = () => JSON.stringify([...Keypair.generate().secretKey]);

const complete = {
  APP_URL: "http://localhost:3000",
  GITHUB_CLIENT_ID: "Iv1.client",
  GITHUB_CLIENT_SECRET: "client-secret-value",
  SESSION_SECRET: "x".repeat(32),
  DATABASE_URL: "postgres://user:pass@localhost:5432/memedrops",
  APPROVER_SECRET_KEY: secretKey(),
};

function noFile(): string {
  throw new Error("no file reads expected");
}

describe("createEnvReader", () => {
  it("keeps the seven-day gift lifetime unless a demo lifetime in whole minutes is set", () => {
    assert.equal(createEnvReader(complete, noFile).giftLifetimeMs(), undefined);
    assert.equal(createEnvReader({ ...complete, GIFT_LIFETIME_MINUTES: "10" }, noFile).giftLifetimeMs(), 600_000);
    for (const bad of ["4", "10081", "2.5", "ten", "-5"]) {
      assert.throws(() => createEnvReader({ ...complete, GIFT_LIFETIME_MINUTES: bad }, noFile).giftLifetimeMs(), /GIFT_LIFETIME_MINUTES/, bad);
    }
  });

  it("reads a complete configuration", () => {
    const env = createEnvReader(complete, noFile);
    assert.equal(env.appUrl().origin, "http://localhost:3000");
    assert.deepEqual(env.githubOAuth(), {
      clientId: "Iv1.client",
      clientSecret: "client-secret-value",
      redirectUri: "http://localhost:3000/api/oauth/github/callback",
    });
    assert.equal(env.githubLookupToken(), undefined);
    assert.equal(env.sessionSecret(), "x".repeat(32));
    assert.equal(env.databaseUrl(), complete.DATABASE_URL);
    assert.equal(env.approver().secretKey.length, 64);
    assert.equal(env.secureCookies(), false);
  });

  it("uses the public devnet RPC when no private one is set, and the private one when it is", () => {
    assert.equal(createEnvReader(complete, noFile).rpcUrl(), "https://api.devnet.solana.com");
    assert.equal(
      createEnvReader({ ...complete, SOLANA_RPC_URL: "https://devnet.example-rpc.com/?key=abc" }, noFile).rpcUrl(),
      "https://devnet.example-rpc.com/?key=abc",
    );
  });

  it("names the missing variable without printing any value", () => {
    const env = createEnvReader({ ...complete, GITHUB_CLIENT_SECRET: "" }, noFile);
    assert.throws(() => env.githubOAuth(), (error: unknown) => {
      assert.ok(error instanceof EnvError);
      assert.match(error.message, /GITHUB_CLIENT_SECRET/);
      assert.doesNotMatch(error.message, /client-secret-value|Iv1\.client/);
      return true;
    });
  });

  it("only checks the variables a feature needs", () => {
    const env = createEnvReader({ DATABASE_URL: complete.DATABASE_URL }, noFile);
    assert.equal(env.databaseUrl(), complete.DATABASE_URL);
    assert.throws(() => env.sessionSecret(), EnvError);
  });

  it("refuses a short session secret and a malformed app URL", () => {
    assert.throws(() => createEnvReader({ ...complete, SESSION_SECRET: "short" }, noFile).sessionSecret(), /SESSION_SECRET/);
    assert.throws(() => createEnvReader({ ...complete, APP_URL: "localhost:3000" }, noFile).appUrl(), /APP_URL/);
    assert.throws(() => createEnvReader({ ...complete, APP_URL: "http://localhost:3000/app" }, noFile).appUrl(), /APP_URL/);
  });

  it("marks cookies secure on https", () => {
    assert.equal(createEnvReader({ ...complete, APP_URL: "https://memedrops.example" }, noFile).secureCookies(), true);
  });

  it("refuses a plain-http app URL unless it points at this computer, so cookies are never sent in the clear", () => {
    assert.throws(() => createEnvReader({ ...complete, APP_URL: "http://memedrops.example" }, noFile).appUrl(), /APP_URL/);
    assert.equal(createEnvReader({ ...complete, APP_URL: "http://127.0.0.1:3000" }, noFile).appUrl().origin, "http://127.0.0.1:3000");
  });

  it("refuses a plain-http RPC URL that is not local", () => {
    assert.throws(() => createEnvReader({ ...complete, SOLANA_RPC_URL: "http://rpc.example.com" }, noFile).rpcUrl(), /SOLANA_RPC_URL/);
    assert.equal(createEnvReader({ ...complete, SOLANA_RPC_URL: "http://127.0.0.1:8899" }, noFile).rpcUrl(), "http://127.0.0.1:8899");
  });

  it("reads the approver from a key file path instead", () => {
    const key = secretKey();
    const reads: string[] = [];
    const env = createEnvReader({ ...complete, APPROVER_SECRET_KEY: "", APPROVER_KEY_PATH: "C:/keys/approver.json" }, (path) => {
      reads.push(path);
      return key;
    });
    assert.deepEqual([...env.approver().secretKey], JSON.parse(key));
    assert.deepEqual(reads, ["C:/keys/approver.json"]);
  });

  it("refuses both approver settings at once, neither, or a malformed key", () => {
    assert.throws(() => createEnvReader({ ...complete, APPROVER_KEY_PATH: "a.json" }, noFile).approver(), /only one/);
    assert.throws(() => createEnvReader({ ...complete, APPROVER_SECRET_KEY: "" }, noFile).approver(), /APPROVER_SECRET_KEY/);
    assert.throws(() => createEnvReader({ ...complete, APPROVER_SECRET_KEY: "[1,2,3]" }, noFile).approver(), /APPROVER_SECRET_KEY/);
    assert.throws(() => createEnvReader({ ...complete, APPROVER_SECRET_KEY: "not json" }, noFile).approver(), (error: unknown) => {
      assert.ok(error instanceof EnvError);
      assert.doesNotMatch(error.message, /not json/);
      return true;
    });
  });
});
