import fs from "node:fs";
import path from "node:path";
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { KEYS_DIR, ROOT, connection, loadKey, readKeyFile, run } from "./lib";

/**
 * Fills the deploy buffer with the built program at a pace the public devnet RPC accepts.
 *
 * `solana program deploy` sends every chunk at once. On the public RPC most of them are refused
 * for rate limiting, and a deploy of this program crawls for half an hour. This script creates
 * the buffer if needed, compares it with the built program, writes only the chunks that differ,
 * a few per second, and repeats until they match. `pnpm program:deploy` then has nothing left
 * to upload and only sends the final deploy transaction.
 *
 *   pnpm program:build      # writes .artifacts/meme_drops.so
 *   pnpm program:upload     # create and fill the buffer
 *   pnpm program:deploy     # finish
 *
 * A wrong or stale write cannot do harm: the deploy command checks the buffer against the program
 * before it deploys, and the loader verifies the program itself.
 */

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
/** A buffer account starts with a 4-byte tag and an optional 32-byte authority. */
const BUFFER_HEADER = 37;
/** Program bytes per transaction. The rest of the 1,232-byte transaction limit is overhead. */
const CHUNK = 1000;
const PAUSE_MS = 350;
const ROUNDS = 10;
/** The loader's instruction numbers. */
const INITIALIZE_BUFFER = 0;
const WRITE = 1;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

run(async () => {
  const programPath = path.join(ROOT, ".artifacts", "meme_drops.so");
  if (!fs.existsSync(programPath)) throw new Error('No .artifacts/meme_drops.so. Run "pnpm program:build" first.');
  const program = fs.readFileSync(programPath);
  const authority = loadKey("deployer");
  const conn = connection();
  const total = Math.ceil(program.length / CHUNK);

  // The buffer's key is a local file, so a later run or the deploy command continues with the same account.
  const bufferKeyPath = path.join(KEYS_DIR, "deploy-buffer.json");
  if (!fs.existsSync(bufferKeyPath)) {
    fs.writeFileSync(bufferKeyPath, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  const bufferKey = readKeyFile(bufferKeyPath);
  const buffer = bufferKey.publicKey;
  console.log(`Buffer ${buffer.toBase58()}`);

  if (!(await conn.getAccountInfo(buffer, "confirmed"))) {
    // A buffer is an account owned by the loader, sized for the program, then marked as a buffer
    // whose authority is the deployer.
    const space = BUFFER_HEADER + program.length;
    const create = SystemProgram.createAccount({
      fromPubkey: authority.publicKey,
      newAccountPubkey: buffer,
      lamports: await conn.getMinimumBalanceForRentExemption(space),
      space,
      programId: LOADER,
    });
    const initialize = new TransactionInstruction({
      programId: LOADER,
      keys: [
        { pubkey: buffer, isSigner: false, isWritable: true },
        { pubkey: authority.publicKey, isSigner: false, isWritable: false },
      ],
      data: Buffer.from([INITIALIZE_BUFFER, 0, 0, 0]),
    });
    await sendAndConfirmTransaction(conn, new Transaction().add(create, initialize), [authority, bufferKey], { commitment: "confirmed" });
    console.log(`Created the buffer for ${program.length} bytes`);
  }

  for (let round = 1; round <= ROUNDS; round++) {
    const account = await conn.getAccountInfo(buffer, "confirmed");
    if (!account) throw new Error(`The buffer ${buffer.toBase58()} is not visible yet. Run the command again.`);
    if (!account.owner.equals(LOADER)) throw new Error("The buffer account is not owned by the upgradeable loader");
    if (account.data.length !== BUFFER_HEADER + program.length) {
      throw new Error(
        "The buffer was made for a build of a different size. Close it and delete keys/deploy-buffer.json, then run this again:\n" +
          "  pnpm anchor exec solana program close --buffers --url https://api.devnet.solana.com --keypair keys/deployer.json",
      );
    }

    const onChain = account.data.subarray(BUFFER_HEADER, BUFFER_HEADER + program.length);
    const missing: number[] = [];
    for (let offset = 0; offset < program.length; offset += CHUNK) {
      const wanted = program.subarray(offset, offset + CHUNK);
      if (!wanted.equals(onChain.subarray(offset, offset + wanted.length))) missing.push(offset);
    }
    console.log(`Round ${round}: ${total - missing.length} of ${total} chunks are in place, ${missing.length} to write`);
    if (missing.length === 0) {
      console.log('The buffer matches the program. Finish with "pnpm program:deploy".');
      return;
    }

    let recent = await conn.getLatestBlockhash("confirmed");
    let fetchedAt = Date.now();
    let refused = 0;
    for (const offset of missing) {
      if (Date.now() - fetchedAt > 30_000) {
        recent = await conn.getLatestBlockhash("confirmed");
        fetchedAt = Date.now();
      }
      const bytes = program.subarray(offset, offset + CHUNK);
      const data = Buffer.alloc(16 + bytes.length);
      data.writeUInt32LE(WRITE, 0);
      data.writeUInt32LE(offset, 4);
      data.writeBigUInt64LE(BigInt(bytes.length), 8);
      bytes.copy(data, 16);

      const transaction = new Transaction({ feePayer: authority.publicKey, ...recent }).add(
        new TransactionInstruction({
          programId: LOADER,
          keys: [
            { pubkey: buffer, isSigner: false, isWritable: true },
            { pubkey: authority.publicKey, isSigner: true, isWritable: false },
          ],
          data,
        }),
      );
      transaction.sign(authority);
      try {
        await conn.sendRawTransaction(transaction.serialize(), { skipPreflight: true, maxRetries: 5 });
      } catch {
        // The next round finds this chunk still missing and sends it again.
        refused += 1;
      }
      await sleep(PAUSE_MS);
    }
    if (refused > 0) console.log(`  ${refused} sends were refused and will be retried`);
    // Give the last writes time to confirm before comparing again.
    await sleep(10_000);
  }
  throw new Error("The buffer is still incomplete. Run the command again to continue.");
});
