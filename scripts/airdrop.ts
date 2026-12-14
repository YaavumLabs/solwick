import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { connection, explorerTx, resolveAddress, run } from "./lib";

/**
 * Requests devnet SOL for a wallet. The public faucet is rate limited, so a refusal is common.
 *
 *   pnpm airdrop <key name or address> [sol]
 *   pnpm airdrop deployer 2
 */
run(async () => {
  const [target, amount = "1"] = process.argv.slice(2);
  if (!target) throw new Error("Usage: pnpm airdrop <key name or address> [sol]");
  const sol = Number(amount);
  if (!Number.isFinite(sol) || sol <= 0 || sol > 5) throw new Error("Amount must be between 0 and 5 SOL");

  const conn = connection();
  const address = resolveAddress(target);
  let signature: string;
  try {
    signature = await conn.requestAirdrop(address, Math.round(sol * LAMPORTS_PER_SOL));
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw new Error(
      `The devnet faucet refused the request (${reason}).\n` +
        `Use https://faucet.solana.com for ${address.toBase58()} instead, then run "pnpm keys" to check the balance.`,
    );
  }
  const latest = await conn.getLatestBlockhash();
  await conn.confirmTransaction({ signature, ...latest }, "confirmed");
  console.log(`Airdropped ${sol} SOL to ${address.toBase58()}`);
  console.log(explorerTx(signature));
  console.log(`Balance: ${(await conn.getBalance(address)) / LAMPORTS_PER_SOL} SOL`);
});
