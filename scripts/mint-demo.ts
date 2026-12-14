import { TOKEN_PROGRAM_ID, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { connection, explorerTx, fromBaseUnits, loadKey, readConfig, resolveAddress, run, toBaseUnits } from "./lib";

const SYMBOL = "DEMO-BONK";

/**
 * Mints DEMO-BONK test tokens to a wallet, creating its token account when needed.
 * The amount is in whole tokens, so 10000000 means ten million DEMO-BONK.
 *
 *   pnpm mint:to <key name or address> <amount>
 *   pnpm mint:to alice 10000000
 */
run(async () => {
  const [target, amount] = process.argv.slice(2);
  if (!target || !amount) throw new Error("Usage: pnpm mint:to <key name or address> <amount>");

  const config = readConfig();
  const token = config.tokens[SYMBOL];
  if (!token?.mint) throw new Error(`${SYMBOL} has no mint yet. Run "pnpm mint:create" first.`);

  const units = toBaseUnits(amount, token.decimals);
  if (units <= 0n) throw new Error("Amount must be greater than zero");

  const conn = connection(config);
  const deployer = loadKey("deployer");
  const mint = new PublicKey(token.mint);
  const owner = resolveAddress(target);

  const account = await getOrCreateAssociatedTokenAccount(conn, deployer, mint, owner, true, "confirmed", { commitment: "confirmed" }, TOKEN_PROGRAM_ID);
  const signature = await mintTo(conn, deployer, mint, account.address, deployer, units, [], { commitment: "confirmed" }, TOKEN_PROGRAM_ID);
  const balance = await conn.getTokenAccountBalance(account.address, "confirmed");

  console.log(`Minted ${fromBaseUnits(units, token.decimals)} ${SYMBOL} to ${owner.toBase58()}`);
  console.log(`Balance: ${balance.value.uiAmountString} ${SYMBOL}`);
  console.log(explorerTx(signature));
});
