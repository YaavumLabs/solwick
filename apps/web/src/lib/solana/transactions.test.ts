import assert from "node:assert/strict";
import { createPrivateKey, sign } from "node:crypto";
import { describe, it } from "node:test";
import bs58 from "bs58";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  TransactionMismatchError,
  buildUnsignedTransaction,
  cosign,
  signatureOf,
  unsignedTransactionFromMessage,
  verifySignedTransaction,
} from "./transactions";

const blockhash = Keypair.generate().publicKey.toBase58();

/** A transaction that needs two signers: a wallet and the server, like a claim. */
function twoSignerSetup() {
  const wallet = Keypair.generate();
  const server = Keypair.generate();
  const instruction = SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: server.publicKey, lamports: 1 });
  instruction.keys.push({ pubkey: server.publicKey, isSigner: true, isWritable: false });
  const built = buildUnsignedTransaction([instruction], server.publicKey, blockhash);
  return { wallet, server, built };
}

function walletSigns(base64: string, signer: Keypair): string {
  const tx = Transaction.from(Buffer.from(base64, "base64"));
  tx.partialSign(signer);
  return tx.serialize({ requireAllSignatures: false }).toString("base64");
}

describe("buildUnsignedTransaction", () => {
  it("returns an unsigned transaction and its exact message", () => {
    const { built, server } = twoSignerSetup();
    const tx = Transaction.from(Buffer.from(built.transaction, "base64"));
    assert.ok(tx.feePayer?.equals(server.publicKey));
    assert.equal(tx.recentBlockhash, blockhash);
    assert.ok(tx.signatures.every((entry) => entry.signature === null));
    assert.equal(tx.serializeMessage().toString("base64"), built.message);
  });
});

describe("unsignedTransactionFromMessage", () => {
  it("rebuilds the same unsigned transaction from the stored message", () => {
    const { built } = twoSignerSetup();
    assert.equal(unsignedTransactionFromMessage(built.message), built.transaction);
    assert.throws(() => unsignedTransactionFromMessage(""), TransactionMismatchError);
  });
});

describe("verifySignedTransaction", () => {
  it("accepts the same message signed by the required wallet", () => {
    const { wallet, built } = twoSignerSetup();
    const tx = verifySignedTransaction(walletSigns(built.transaction, wallet), built.message, wallet.publicKey);
    assert.equal(tx.serializeMessage().toString("base64"), built.message);
  });

  it("refuses a different message, even one signed by the right wallet", () => {
    const { wallet, built, server } = twoSignerSetup();
    const other = buildUnsignedTransaction(
      [SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 999 })],
      server.publicKey,
      blockhash,
    );
    assert.throws(() => verifySignedTransaction(walletSigns(other.transaction, wallet), built.message, wallet.publicKey), TransactionMismatchError);
  });

  it("refuses a missing or forged wallet signature", () => {
    const { wallet, built } = twoSignerSetup();
    assert.throws(() => verifySignedTransaction(built.transaction, built.message, wallet.publicKey), TransactionMismatchError);
    // Another key signs the right message and puts its signature in the wallet's place.
    const impostor = Keypair.generate();
    const unsigned = Transaction.from(Buffer.from(built.transaction, "base64"));
    const seed = Buffer.from(impostor.secretKey.subarray(0, 32));
    const key = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" });
    unsigned.addSignature(wallet.publicKey, sign(null, Buffer.from(built.message, "base64"), key));
    const impostorSigned = unsigned.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
    assert.throws(() => verifySignedTransaction(impostorSigned, built.message, wallet.publicKey), TransactionMismatchError);

    const tx = Transaction.from(Buffer.from(walletSigns(built.transaction, wallet), "base64"));
    const entry = tx.signatures.find((candidate) => candidate.publicKey.equals(wallet.publicKey));
    assert.ok(entry?.signature);
    entry.signature[0] ^= 0xff;
    const forged = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
    assert.throws(() => verifySignedTransaction(forged, built.message, wallet.publicKey), TransactionMismatchError);
  });

  it("refuses junk and oversized input", () => {
    const { wallet, built } = twoSignerSetup();
    assert.throws(() => verifySignedTransaction("not base64 at all!!", built.message, wallet.publicKey), TransactionMismatchError);
    assert.throws(() => verifySignedTransaction("A".repeat(5_000), built.message, wallet.publicKey), TransactionMismatchError);
  });
});

describe("cosign", () => {
  it("adds the server signature so every signature verifies", () => {
    const { wallet, server, built } = twoSignerSetup();
    const tx = verifySignedTransaction(walletSigns(built.transaction, wallet), built.message, wallet.publicKey);
    const raw = cosign(tx, server, built.message);
    const final = Transaction.from(raw);
    assert.ok(final.verifySignatures(true));
    assert.equal(signatureOf(final), bs58.encode(final.signature as Buffer));
  });

  it("refuses to sign if the message no longer matches", () => {
    const { wallet, server, built } = twoSignerSetup();
    const tx = verifySignedTransaction(walletSigns(built.transaction, wallet), built.message, wallet.publicKey);
    tx.feePayer = new PublicKey(Keypair.generate().publicKey);
    assert.throws(() => cosign(tx, server, built.message), TransactionMismatchError);
  });
});
