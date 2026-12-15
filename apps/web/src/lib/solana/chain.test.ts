import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Keypair, type Connection } from "@solana/web3.js";
import { ChainSendError, ChainUnavailableError, createRpcChainClient, programErrorName } from "./chain";

const programId = Keypair.generate().publicKey;

describe("programErrorName", () => {
  it("finds the Anchor error code in simulation logs", () => {
    assert.equal(
      programErrorName(["Program log: Instruction: Claim", "Program log: AnchorError occurred. Error Code: SlotAlreadyClaimed. Error Number: 6005."]),
      "SlotAlreadyClaimed",
    );
    assert.equal(programErrorName(["Program log: Error: insufficient funds"]), "InsufficientFunds");
    assert.equal(programErrorName(["nothing useful"]), null);
  });
});

function client(overrides: Record<string, unknown>) {
  return createRpcChainClient(overrides as unknown as Connection, { programId, pollIntervalMs: 0, confirmTimeoutMs: 0, sleep: async () => {} });
}

const statuses = (value: unknown) => async () => ({ value: [value] });

describe("createRpcChainClient", () => {
  it("reads a token balance, and null when the wallet has no token account", async () => {
    const funded = client({
      getAccountInfo: async () => ({ data: Buffer.alloc(165) }),
      getTokenAccountBalance: async () => ({ value: { amount: "12345678901234567890" } }),
    });
    assert.equal(await funded.tokenBalance(Keypair.generate().publicKey, Keypair.generate().publicKey), 12_345_678_901_234_567_890n);

    const empty = client({ getAccountInfo: async () => null });
    assert.equal(await empty.tokenBalance(Keypair.generate().publicKey, Keypair.generate().publicKey), null);
  });

  it("reads a SOL balance in lamports, and reports an RPC failure as unavailable", async () => {
    assert.equal(await client({ getBalance: async () => 2_500_000_000 }).lamports(Keypair.generate().publicKey), 2_500_000_000);
    const broken = client({
      getBalance: async () => {
        throw new Error("fetch failed");
      },
    });
    await assert.rejects(broken.lamports(Keypair.generate().publicKey), ChainUnavailableError);
  });

  it("turns a refused send into a ChainSendError with the program logs", async () => {
    const refusing = client({
      sendRawTransaction: async () => {
        throw Object.assign(new Error("Simulation failed"), {
          transactionMessage: "Transaction simulation failed",
          transactionLogs: ["Program log: AnchorError occurred. Error Code: DropExpired. Error Number: 6006."],
        });
      },
    });
    await assert.rejects(refusing.sendRaw(new Uint8Array(10)), (error: unknown) => {
      assert.ok(error instanceof ChainSendError);
      assert.equal(programErrorName(error.logs), "DropExpired");
      return true;
    });
  });

  it("treats a network failure as unavailable, not as a refusal", async () => {
    const down = client({
      sendRawTransaction: async () => {
        throw new TypeError("fetch failed");
      },
      getLatestBlockhash: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await assert.rejects(down.sendRaw(new Uint8Array(10)), ChainUnavailableError);
    await assert.rejects(down.latestBlockhash(), ChainUnavailableError);
  });

  it("confirms by polling the signature until the blockhash runs out", async () => {
    assert.equal(await client({ getSignatureStatuses: statuses({ err: null, confirmationStatus: "confirmed" }) }).confirm("s", "h", 10), "confirmed");
    assert.equal(await client({ getSignatureStatuses: statuses({ err: { x: 1 }, confirmationStatus: "confirmed" }) }).confirm("s", "h", 10), "failed");
    assert.equal(await client({ getSignatureStatuses: statuses(null), getBlockHeight: async () => 11 }).confirm("s", "h", 10), "expired");
    assert.equal(await client({ getSignatureStatuses: statuses(null), getBlockHeight: async () => 5 }).confirm("s", "h", 10), "pending");
  });

  it("reads a signature's state", async () => {
    const make = (value: unknown) => client({ getSignatureStatuses: statuses(value) });
    assert.equal(await make({ err: null, confirmationStatus: "finalized" }).signatureState("s"), "confirmed");
    assert.equal(await make({ err: null, confirmationStatus: "processed" }).signatureState("s"), "pending");
    assert.equal(await make({ err: { x: 1 }, confirmationStatus: "confirmed" }).signatureState("s"), "failed");
    assert.equal(await make(null).signatureState("s"), "unknown");
  });

  it("reads a gift only from an account the program owns", async () => {
    assert.equal(await client({ getAccountInfo: async () => null }).readDrop(Keypair.generate().publicKey), null);
    const foreign = client({ getAccountInfo: async () => ({ owner: Keypair.generate().publicKey, data: Buffer.alloc(253) }) });
    await assert.rejects(foreign.readDrop(Keypair.generate().publicKey), ChainSendError);
  });
});
