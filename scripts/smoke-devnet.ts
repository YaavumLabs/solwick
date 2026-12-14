import { createHash, randomBytes } from "node:crypto";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import idl from "../idl/meme_drops.json";
import type { MemeDrops } from "../idl/meme_drops";
import { connection, explorerAddress, explorerTx, fromBaseUnits, loadKey, readConfig, run, toBaseUnits } from "./lib";

/**
 * Runs the core story against the deployed program on devnet, with real transactions:
 *
 *   1. A sender funds a 10,000,000 DEMO-BONK gift.
 *   2. The creator keeps 6M and passes 4M on.
 *   3. The developer keeps 3M and passes 1M on.
 *   4. A friend keeps the last 1M.
 *   5. The first link is tried again and must be refused.
 *
 * With --refund it also funds a small gift that nobody claims, waits for it to expire and
 * sends the refund, which takes about a minute and a half.
 *
 *   pnpm smoke
 *   pnpm smoke --refund
 *
 * The local `approver` key signs each claim here, standing in for the identity service.
 * The `deployer` key pays every network fee, the way a fee sponsor would.
 */

const SYMBOL = "DEMO-BONK";
const HOUR = 60 * 60;

run(async () => {
  const config = readConfig();
  const token = config.tokens[SYMBOL];
  if (!token?.mint) throw new Error(`${SYMBOL} has no mint yet. Run "pnpm mint:create" first.`);
  const mint = new PublicKey(token.mint);
  const units = (amount: string) => toBaseUnits(amount, token.decimals);
  const show = (amount: bigint) => `${fromBaseUnits(amount, token.decimals)} ${SYMBOL}`;

  const conn = connection(config);
  const sponsor = loadKey("deployer");
  const approver = loadKey("approver");
  const sender = loadKey("alice");
  const creator = loadKey("bob");
  const developer = Keypair.generate();
  const friend = Keypair.generate();

  const program = new Program<MemeDrops>(idl as MemeDrops, new AnchorProvider(conn, new Wallet(sponsor), { commitment: "confirmed" }));
  const deployed = await conn.getAccountInfo(program.programId);
  if (!deployed?.executable) throw new Error(`The program ${program.programId.toBase58()} is not deployed on devnet yet.`);
  console.log(`Program  ${program.programId.toBase58()}`);
  console.log(`Token    ${SYMBOL} ${mint.toBase58()}\n`);

  const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, TOKEN_PROGRAM_ID);
  const dropAddress = (id: Buffer) => PublicKey.findProgramAddressSync([Buffer.from("drop"), id], program.programId)[0];
  const balance = async (owner: PublicKey): Promise<bigint> => {
    const account = await conn.getAccountInfo(ata(owner), "confirmed");
    if (!account) return 0n;
    return BigInt((await conn.getTokenAccountBalance(ata(owner), "confirmed")).value.amount);
  };
  const send = (instruction: TransactionInstruction, signers: Keypair[]) => sendTx(conn, instruction, [sponsor, ...signers]);

  /** Tops the sender up to `amount` test tokens and enough SOL to pay for a gift's accounts. */
  async function prepareSender(amount: bigint) {
    if ((await conn.getBalance(sender.publicKey)) < 0.02 * LAMPORTS_PER_SOL) {
      const top = SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: sender.publicKey, lamports: 0.05 * LAMPORTS_PER_SOL });
      await sendTx(conn, top, [sponsor]);
    }
    const held = await balance(sender.publicKey);
    if (held < amount) {
      const account = await getOrCreateAssociatedTokenAccount(conn, sponsor, mint, sender.publicKey, true, "confirmed", { commitment: "confirmed" }, TOKEN_PROGRAM_ID);
      await mintTo(conn, sponsor, mint, account.address, sponsor, amount - held, [], { commitment: "confirmed" }, TOKEN_PROGRAM_ID);
    }
  }

  async function createDrop(shareUnits: bigint, slotCount: number, lifetimeSeconds: number) {
    const id = randomBytes(16);
    const drop = dropAddress(id);
    const expiresAt = (await chainTime(conn)) + lifetimeSeconds;
    const instruction = await program.methods
      .createDrop({
        dropId: [...id],
        shareUnits: new BN(shareUnits.toString()),
        slotCount,
        expiresAt: new BN(expiresAt),
        rosterCommitment: [...commitment(id)],
      })
      .accountsStrict({
        funder: sender.publicKey,
        approver: approver.publicKey,
        mint,
        funderToken: ata(sender.publicKey),
        drop,
        vault: ata(drop),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { drop, expiresAt, signature: await send(instruction, [sender]) };
  }

  async function claimInstruction(drop: PublicKey, recipient: PublicKey) {
    return program.methods
      .claim(0)
      .accountsStrict({
        payer: sponsor.publicKey,
        recipient,
        approver: approver.publicKey,
        mint,
        drop,
        vault: ata(drop),
        recipientToken: ata(recipient),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async function claimAndPass(parent: PublicKey, recipient: Keypair, keepUnits: bigint) {
    const id = randomBytes(16);
    const child = dropAddress(id);
    const instruction = await program.methods
      .claimAndPass({
        slot: 0,
        keepUnits: new BN(keepUnits.toString()),
        childDropId: [...id],
        childExpiresAt: new BN((await chainTime(conn)) + HOUR),
        childRosterCommitment: [...commitment(id)],
      })
      .accountsStrict({
        payer: sponsor.publicKey,
        recipient: recipient.publicKey,
        approver: approver.publicKey,
        mint,
        parent,
        parentVault: ata(parent),
        recipientToken: ata(recipient.publicKey),
        child,
        childVault: ata(child),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { child, signature: await send(instruction, [recipient, approver]) };
  }

  // The core story.
  const total = units("10000000");
  await prepareSender(total);
  const before = { sender: await balance(sender.publicKey), creator: await balance(creator.publicKey) };

  const root = await createDrop(total, 1, HOUR);
  console.log(`1. Sender funded ${show(total)}`);
  console.log(`   gift ${explorerAddress(root.drop.toBase58())}`);
  console.log(`   ${explorerTx(root.signature)}`);

  const first = await claimAndPass(root.drop, creator, units("6000000"));
  console.log(`2. Creator kept 6M and passed 4M on`);
  console.log(`   ${explorerTx(first.signature)}`);

  const second = await claimAndPass(first.child, developer, units("3000000"));
  console.log(`3. Developer kept 3M and passed 1M on`);
  console.log(`   ${explorerTx(second.signature)}`);

  const last = await send(await claimInstruction(second.child, friend.publicKey), [friend, approver]);
  console.log(`4. Friend kept the last 1M`);
  console.log(`   ${explorerTx(last)}`);

  let refused = false;
  try {
    await send(await claimInstruction(root.drop, creator.publicKey), [creator, approver]);
  } catch (error) {
    refused = String(error).includes("SlotAlreadyClaimed") || logsOf(error).includes("SlotAlreadyClaimed");
    if (!refused) throw error;
  }
  if (!refused) throw new Error("The first link paid twice. That must never happen.");
  console.log(`5. The first link was tried again and refused: already claimed\n`);

  const result = {
    sender: before.sender - (await balance(sender.publicKey)),
    creator: (await balance(creator.publicKey)) - before.creator,
    developer: await balance(developer.publicKey),
    friend: await balance(friend.publicKey),
    waiting: (await balance(root.drop)) + (await balance(first.child)) + (await balance(second.child)),
  };
  console.log(`Sender paid      ${show(result.sender)}`);
  console.log(`Creator kept     ${show(result.creator)}`);
  console.log(`Developer kept   ${show(result.developer)}`);
  console.log(`Friend kept      ${show(result.friend)}`);
  console.log(`Waiting to claim ${show(result.waiting)}`);
  const balanced =
    result.sender === total &&
    result.creator === units("6000000") &&
    result.developer === units("3000000") &&
    result.friend === units("1000000") &&
    result.waiting === 0n;
  if (!balanced) throw new Error("The trail does not balance.");
  console.log(`One gift of ${show(total)} reached three people. Nothing was added and nothing is waiting.`);

  if (!process.argv.includes("--refund")) return;

  // A gift nobody claims goes back to its sender once it expires.
  console.log(`\nRefund check: funding 1,000 ${SYMBOL} that nobody will claim`);
  const small = units("1000");
  await prepareSender(small);
  const held = await balance(sender.publicKey);
  const unclaimed = await createDrop(small, 1, 75);
  console.log(`   gift ${explorerAddress(unclaimed.drop.toBase58())}`);
  console.log(`   waiting for it to expire...`);
  while ((await chainTime(conn)) < unclaimed.expiresAt) await new Promise((resolve) => setTimeout(resolve, 5_000));

  const refund = await program.methods
    .refundExpired()
    .accountsStrict({
      caller: sponsor.publicKey,
      mint,
      drop: unclaimed.drop,
      vault: ata(unclaimed.drop),
      funder: sender.publicKey,
      funderToken: ata(sender.publicKey),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  const refundSignature = await send(refund, []);
  console.log(`   refunded ${explorerTx(refundSignature)}`);
  if ((await balance(sender.publicKey)) !== held) throw new Error("The refund did not return the full amount.");
  console.log(`   The sender has all ${show(small)} back.`);
});

/** Stands in for the real roster commitment, which milestone M2 derives from the verified identity. */
function commitment(dropId: Buffer): Buffer {
  return createHash("sha256").update("meme-drops:smoke:").update(dropId).digest();
}

/** The cluster's own clock, which is what the program compares deadlines against. */
async function chainTime(conn: Connection): Promise<number> {
  const time = await conn.getBlockTime(await conn.getSlot("confirmed"));
  if (time === null) throw new Error("The RPC did not report a block time");
  return time;
}

async function sendTx(conn: Connection, instruction: TransactionInstruction, signers: Keypair[]): Promise<string> {
  const unique = signers.filter((signer, index) => signers.findIndex((other) => other.publicKey.equals(signer.publicKey)) === index);
  const transaction = new Transaction().add(instruction);
  transaction.feePayer = unique[0].publicKey;
  return sendAndConfirmTransaction(conn, transaction, unique, { commitment: "confirmed" });
}

function logsOf(error: unknown): string {
  const logs = (error as { logs?: unknown; transactionLogs?: unknown } | null)?.logs ?? (error as { transactionLogs?: unknown } | null)?.transactionLogs;
  return Array.isArray(logs) ? logs.join("\n") : "";
}
