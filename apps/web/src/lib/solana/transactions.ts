import { createPublicKey, verify } from "node:crypto";
import bs58 from "bs58";
import { Transaction, type Keypair, type PublicKey, type TransactionInstruction } from "@solana/web3.js";

/**
 * Server-built transactions. The server builds every transaction and keeps its exact message. The
 * browser's wallet only signs it. When the signed copy comes back, the server checks that the message
 * is byte for byte the one it built and that the wallet's signature is valid, before it adds its own
 * signature or sends anything.
 */

/** The largest transaction Solana accepts is 1232 bytes; base64 makes that about 1644 characters. */
const MAX_BASE64_LENGTH = 2_000;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const SIGNATURE_LENGTH = 64;
/** DER header of an Ed25519 SubjectPublicKeyInfo; the 32 key bytes follow it. */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export class TransactionMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransactionMismatchError";
  }
}

export interface BuiltTransaction {
  /** The unsigned transaction for the wallet, base64. */
  readonly transaction: string;
  /** The exact message bytes the server will accept back, base64. */
  readonly message: string;
}

export function buildUnsignedTransaction(instructions: readonly TransactionInstruction[], feePayer: PublicKey, blockhash: string): BuiltTransaction {
  const tx = new Transaction({ feePayer, recentBlockhash: blockhash });
  tx.add(...instructions);
  const message = tx.serializeMessage();
  const transaction = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
  return { transaction: transaction.toString("base64"), message: message.toString("base64") };
}

/**
 * The unsigned wire transaction for a stored message: empty signature slots followed by the exact
 * message bytes. A legacy message starts with its number of required signatures.
 */
export function unsignedTransactionFromMessage(messageBase64: string): string {
  const message = Buffer.from(messageBase64, "base64");
  const count = message[0];
  if (!count || count > 127) throw new TransactionMismatchError("The stored message is not a legacy transaction message.");
  return Buffer.concat([Uint8Array.of(count), Buffer.alloc(count * SIGNATURE_LENGTH), message]).toString("base64");
}

/** Parses a signed transaction from the browser and checks it is the one the server built. */
export function verifySignedTransaction(base64: string, expectedMessage: string, requiredSigner: PublicKey): Transaction {
  if (typeof base64 !== "string" || base64.length === 0 || base64.length > MAX_BASE64_LENGTH || !BASE64.test(base64)) {
    throw new TransactionMismatchError("The signed transaction is not readable.");
  }
  const raw = Buffer.from(base64, "base64");
  const message = messageBytes(raw);
  if (!message || !message.equals(Buffer.from(expectedMessage, "base64"))) {
    throw new TransactionMismatchError("The signed transaction is not the one prepared for this gift.");
  }

  let tx: Transaction;
  try {
    tx = Transaction.from(raw);
  } catch {
    throw new TransactionMismatchError("The signed transaction is not readable.");
  }
  const entry = tx.signatures.find((candidate) => candidate.publicKey.equals(requiredSigner));
  if (!entry?.signature || !verifyEd25519(requiredSigner, message, entry.signature)) {
    throw new TransactionMismatchError("The wallet's signature is missing or does not match.");
  }
  return tx;
}

/** Adds the server's signature and returns the wire bytes, checking every signature first. */
export function cosign(tx: Transaction, signer: Keypair, expectedMessage: string): Uint8Array {
  if (!tx.serializeMessage().equals(Buffer.from(expectedMessage, "base64"))) {
    throw new TransactionMismatchError("The transaction changed after it was checked.");
  }
  tx.partialSign(signer);
  try {
    return new Uint8Array(tx.serialize({ requireAllSignatures: true, verifySignatures: true }));
  } catch {
    throw new TransactionMismatchError("A signature on the transaction is missing or invalid.");
  }
}

/** The transaction's ID: the fee payer's signature, base58. */
export function signatureOf(tx: Transaction): string {
  if (!tx.signature) throw new TransactionMismatchError("The transaction has no fee payer signature.");
  return bs58.encode(tx.signature);
}

/** The message part of a wire transaction: after a compact-u16 count and that many signatures. */
function messageBytes(raw: Buffer): Buffer | null {
  let count = 0;
  let offset = 0;
  for (let shift = 0; offset < raw.length && offset < 3; shift += 7) {
    const byte = raw[offset++];
    count |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      const start = offset + count * SIGNATURE_LENGTH;
      return count > 0 && start < raw.length ? raw.subarray(start) : null;
    }
  }
  return null;
}

function verifyEd25519(publicKey: PublicKey, message: Uint8Array, signature: Uint8Array): boolean {
  if (signature.length !== SIGNATURE_LENGTH) return false;
  try {
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, publicKey.toBuffer()]), format: "der", type: "spki" });
    return verify(null, message, key, signature);
  } catch {
    return false;
  }
}
