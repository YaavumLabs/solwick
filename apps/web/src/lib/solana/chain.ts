import type { Connection, PublicKey } from "@solana/web3.js";
import { decodeMemeDrop, type MemeDropAccount } from "./codec";
import { associatedTokenAddress } from "./instructions";

/**
 * The few chain reads and writes the server needs, behind an interface so tests can use a fake chain.
 * The RPC URL stays on the server; the browser never talks to the RPC.
 */

export type ConfirmOutcome = "confirmed" | "failed" | "expired" | "pending";
export type SignatureState = "confirmed" | "pending" | "failed" | "unknown";

export interface ChainClient {
  latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  /** The confirmed block height, to tell when a blockhash can no longer land. */
  blockHeight(): Promise<number>;
  /** Null when the owner has no token account for the mint. */
  tokenBalance(owner: PublicKey, mint: PublicKey): Promise<bigint | null>;
  /** The SOL balance of an address, in lamports. */
  lamports(address: PublicKey): Promise<number>;
  /** Simulates, then sends. Throws `ChainSendError` when the cluster or the program refuses it. */
  sendRaw(raw: Uint8Array): Promise<string>;
  /** Waits a short while for a confirmed result. "pending" means it is not known yet. */
  confirm(signature: string, blockhash: string, lastValidBlockHeight: number): Promise<ConfirmOutcome>;
  signatureState(signature: string): Promise<SignatureState>;
  readDrop(address: PublicKey): Promise<MemeDropAccount | null>;
}

/** The cluster or the program refused the transaction. Nothing was sent. */
export class ChainSendError extends Error {
  constructor(
    message: string,
    readonly logs: readonly string[],
  ) {
    super(message);
    this.name = "ChainSendError";
  }
}

/** The RPC could not be reached. The transaction may or may not have been sent. */
export class ChainUnavailableError extends Error {
  constructor(message = "The Solana network could not be reached.") {
    super(message);
    this.name = "ChainUnavailableError";
  }
}

/** The program's error name from simulation logs, such as "SlotAlreadyClaimed". */
export function programErrorName(logs: readonly string[]): string | null {
  for (const line of logs) {
    const anchor = /Error Code: ([A-Za-z0-9]+)\./.exec(line);
    if (anchor) return anchor[1];
    if (/insufficient funds/i.test(line)) return "InsufficientFunds";
  }
  return null;
}

export interface RpcChainOptions {
  readonly programId: PublicKey;
  readonly pollIntervalMs?: number;
  readonly confirmTimeoutMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

const COMMITMENT = "confirmed";
const DEFAULT_POLL_MS = 1_000;
const DEFAULT_CONFIRM_TIMEOUT_MS = 20_000;

export function createRpcChainClient(connection: Connection, options: RpcChainOptions): ChainClient {
  const pollMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
  const timeoutMs = options.confirmTimeoutMs ?? DEFAULT_CONFIRM_TIMEOUT_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const rpc = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch {
      throw new ChainUnavailableError();
    }
  };

  const signatureState = async (signature: string): Promise<SignatureState> => {
    const { value } = await rpc(() => connection.getSignatureStatuses([signature], { searchTransactionHistory: true }));
    const status = value[0];
    if (!status) return "unknown";
    if (status.err) return "failed";
    return status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized" ? "confirmed" : "pending";
  };

  return {
    latestBlockhash: () => rpc(() => connection.getLatestBlockhash(COMMITMENT)),

    blockHeight: () => rpc(() => connection.getBlockHeight(COMMITMENT)),

    async tokenBalance(owner, mint) {
      const account = associatedTokenAddress(mint, owner);
      const info = await rpc(() => connection.getAccountInfo(account, COMMITMENT));
      if (!info) return null;
      const balance = await rpc(() => connection.getTokenAccountBalance(account, COMMITMENT));
      return BigInt(balance.value.amount);
    },

    lamports: (address) => rpc(() => connection.getBalance(address, COMMITMENT)),

    async sendRaw(raw) {
      try {
        return await connection.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: COMMITMENT, maxRetries: 3 });
      } catch (error) {
        throw toSendError(error);
      }
    },

    async confirm(signature, _blockhash, lastValidBlockHeight) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const state = await signatureState(signature);
        if (state === "confirmed" || state === "failed") return state;
        const height = await rpc(() => connection.getBlockHeight(COMMITMENT));
        if (height > lastValidBlockHeight) {
          // One last look: it may have landed in the final valid block.
          const last = await signatureState(signature);
          return last === "confirmed" || last === "failed" ? last : "expired";
        }
        if (Date.now() >= deadline) return "pending";
        await sleep(pollMs);
      }
    },

    signatureState,

    async readDrop(address) {
      const info = await rpc(() => connection.getAccountInfo(address, COMMITMENT));
      if (!info) return null;
      if (!info.owner.equals(options.programId)) throw new ChainSendError("That address is not a gift of this program.", []);
      return decodeMemeDrop(new Uint8Array(info.data));
    },
  };
}

function toSendError(error: unknown): Error {
  if (typeof error === "object" && error !== null && "transactionMessage" in error) {
    const logs = (error as { transactionLogs?: unknown }).transactionLogs;
    return new ChainSendError("The network refused the transaction.", Array.isArray(logs) ? logs.map(String) : []);
  }
  if (typeof error === "object" && error !== null && Array.isArray((error as { logs?: unknown }).logs)) {
    return new ChainSendError("The network refused the transaction.", (error as { logs: unknown[] }).logs.map(String));
  }
  return new ChainUnavailableError();
}
