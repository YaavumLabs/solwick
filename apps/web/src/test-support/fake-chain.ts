import bs58 from "bs58";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { ChainSendError, type ChainClient, type ConfirmOutcome, type SignatureState } from "../lib/solana/chain";
import type { MemeDropAccount } from "../lib/solana/codec";
import { associatedTokenAddress, dropAddress } from "../lib/solana/instructions";

/**
 * Stands in for devnet and the deployed program in tests. It checks signatures like the cluster does
 * and applies the rules of `create_drop` and `claim` that the website relies on: the PDA, the exact
 * deposit, the approver's signature, the deadline and one payout per slot.
 */
export class FakeChain implements ChainClient {
  readonly drops = new Map<string, MemeDropAccount>();
  /** Token balances by token account address. */
  readonly tokens = new Map<string, bigint>();
  readonly sent: string[] = [];
  readonly failed = new Set<string>();
  /** When set, the next send is refused with these program logs. */
  rejectNext: string[] | null = null;
  /** When true, sends are accepted but never land or confirm. */
  dropSends = false;
  /** When true, sends land but `confirm` gives up before seeing them, as on a slow RPC. */
  slowConfirm = false;
  /** The current block height. Blockhashes from `latestBlockhash` stay valid up to 1000. */
  height = 0;
  /** SOL balances in lamports. Addresses not set hold 10 SOL. */
  private readonly sol = new Map<string, number>();
  private readonly blockhashes = new Set<string>();

  constructor(
    private readonly programId: PublicKey,
    private readonly mint: PublicKey,
    private readonly nowSeconds: () => bigint,
  ) {}

  fund(owner: PublicKey, units: bigint): void {
    this.tokens.set(associatedTokenAddress(this.mint, owner).toBase58(), units);
  }

  setLamports(address: PublicKey, lamports: number): void {
    this.sol.set(address.toBase58(), lamports);
  }

  async lamports(address: PublicKey): Promise<number> {
    return this.sol.get(address.toBase58()) ?? 10_000_000_000;
  }

  balanceOf(owner: PublicKey): bigint {
    return this.tokens.get(associatedTokenAddress(this.mint, owner).toBase58()) ?? 0n;
  }

  async latestBlockhash() {
    const blockhash = Keypair.generate().publicKey.toBase58();
    this.blockhashes.add(blockhash);
    return { blockhash, lastValidBlockHeight: 1_000 };
  }

  async tokenBalance(owner: PublicKey, mint: PublicKey): Promise<bigint | null> {
    return this.tokens.get(associatedTokenAddress(mint, owner).toBase58()) ?? null;
  }

  async sendRaw(raw: Uint8Array): Promise<string> {
    const tx = Transaction.from(raw);
    if (!tx.verifySignatures(true)) throw new ChainSendError("Transaction signature verification failure", []);
    if (!tx.recentBlockhash || !this.blockhashes.has(tx.recentBlockhash)) throw new ChainSendError("Blockhash not found", []);
    if (this.rejectNext) {
      const logs = this.rejectNext;
      this.rejectNext = null;
      throw new ChainSendError("Simulation failed", logs);
    }
    const signature = bs58.encode(tx.signature as Buffer);
    // A dropped send is accepted by the RPC but never lands, so nothing changes on chain.
    if (this.dropSends) return signature;
    for (const instruction of tx.instructions) {
      if (!instruction.programId.equals(this.programId)) continue;
      const keys = instruction.keys.map((meta) => meta.pubkey);
      const data = instruction.data;
      if (data[0] === 157) this.createDrop(keys, data);
      else if (data[0] === 62) this.claim(keys, data);
      else throw new ChainSendError("Unknown instruction", []);
    }
    this.sent.push(signature);
    return signature;
  }

  async blockHeight(): Promise<number> {
    return this.height;
  }

  async confirm(signature: string, _blockhash: string, lastValidBlockHeight: number): Promise<ConfirmOutcome> {
    if (this.failed.has(signature)) return "failed";
    if (this.sent.includes(signature)) return this.slowConfirm ? "pending" : "confirmed";
    return this.height > lastValidBlockHeight ? "expired" : "pending";
  }

  async signatureState(signature: string): Promise<SignatureState> {
    if (this.failed.has(signature)) return "failed";
    return this.sent.includes(signature) ? "confirmed" : "unknown";
  }

  async readDrop(address: PublicKey): Promise<MemeDropAccount | null> {
    return this.drops.get(address.toBase58()) ?? null;
  }

  private createDrop(keys: PublicKey[], data: Buffer): void {
    const [funder, approver, mint, funderToken, drop, vault] = keys;
    const dropId = new Uint8Array(data.subarray(8, 24));
    const shareUnits = data.readBigUInt64LE(24);
    const slotCount = data[32];
    const expiresAt = data.readBigInt64LE(33);
    const rosterCommitment = new Uint8Array(data.subarray(41, 73));

    if (!drop.equals(dropAddress(this.programId, dropId))) throw programError("ConstraintSeeds");
    if (this.drops.has(drop.toBase58())) throw programError("AccountAlreadyInUse");
    const lifetime = expiresAt - this.nowSeconds();
    if (lifetime < 60n || lifetime > 30n * 86_400n) throw programError("InvalidExpiry");
    const total = shareUnits * BigInt(slotCount);
    const held = this.tokens.get(funderToken.toBase58()) ?? 0n;
    if (held < total) throw new ChainSendError("Simulation failed", ["Program log: Error: insufficient funds"]);

    this.tokens.set(funderToken.toBase58(), held - total);
    this.tokens.set(vault.toBase58(), total);
    this.drops.set(drop.toBase58(), {
      dropId,
      bump: 255,
      mint,
      funder,
      approver,
      parent: PublicKey.default,
      depth: 0,
      shareUnits,
      slotCount,
      claimedCount: 0,
      claimedBitmap: 0n,
      createdAt: this.nowSeconds(),
      expiresAt,
      rosterCommitment,
      refunded: false,
      keptUnits: 0n,
      passedUnits: 0n,
      refundedUnits: 0n,
    });
  }

  private claim(keys: PublicKey[], data: Buffer): void {
    const [, , approver, , drop, vault, recipientToken] = keys;
    const slot = data[8];
    const account = this.drops.get(drop.toBase58());
    if (!account) throw programError("AccountNotInitialized");
    if (!account.approver.equals(approver)) throw programError("WrongApprover");
    if (this.nowSeconds() >= account.expiresAt) throw programError("DropExpired");
    if (slot >= account.slotCount) throw programError("SlotOutOfRange");
    const bit = 1n << BigInt(slot);
    if ((account.claimedBitmap & bit) !== 0n) throw programError("SlotAlreadyClaimed");

    this.drops.set(drop.toBase58(), {
      ...account,
      claimedBitmap: account.claimedBitmap | bit,
      claimedCount: account.claimedCount + 1,
      keptUnits: account.keptUnits + account.shareUnits,
    });
    this.tokens.set(vault.toBase58(), (this.tokens.get(vault.toBase58()) ?? 0n) - account.shareUnits);
    this.tokens.set(recipientToken.toBase58(), (this.tokens.get(recipientToken.toBase58()) ?? 0n) + account.shareUnits);
  }
}

function programError(name: string): ChainSendError {
  return new ChainSendError("Simulation failed", [`Program log: AnchorError occurred. Error Code: ${name}. Error Number: 6000.`]);
}
