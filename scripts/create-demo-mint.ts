import { TOKEN_PROGRAM_ID, createMint, getMint } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { connection, explorerAddress, loadKey, readConfig, run, writeConfig } from "./lib";

const SYMBOL = "DEMO-BONK";

/**
 * Creates the DEMO-BONK test mint on devnet and records its address in config/devnet.json.
 * The deployer key pays and is the mint authority. There is no freeze authority, so nobody can
 * freeze a holder's test tokens. Running it again keeps the mint that already exists.
 *
 *   pnpm mint:create
 */
run(async () => {
  const config = readConfig();
  const token = config.tokens[SYMBOL];
  if (!token) throw new Error(`config/devnet.json has no ${SYMBOL} entry`);
  if (token.tokenProgram !== TOKEN_PROGRAM_ID.toBase58()) throw new Error(`${SYMBOL} must use the original Token Program`);

  const conn = connection(config);
  const deployer = loadKey("deployer");

  if (token.mint) {
    const existing = await getMint(conn, new PublicKey(token.mint), "confirmed", TOKEN_PROGRAM_ID);
    if (existing.decimals !== token.decimals) {
      throw new Error(`${SYMBOL} at ${token.mint} has ${existing.decimals} decimals, config says ${token.decimals}`);
    }
    console.log(`${SYMBOL} already exists: ${token.mint}`);
    console.log(explorerAddress(token.mint));
    return;
  }

  const balance = await conn.getBalance(deployer.publicKey);
  if (balance < 10_000_000) {
    throw new Error(`The deployer ${deployer.publicKey.toBase58()} needs devnet SOL. Run "pnpm airdrop deployer 1".`);
  }

  const mint = await createMint(conn, deployer, deployer.publicKey, null, token.decimals, undefined, { commitment: "confirmed" }, TOKEN_PROGRAM_ID);
  token.mint = mint.toBase58();
  writeConfig(config);

  console.log(`Created ${SYMBOL}: ${token.mint} (${token.decimals} decimals, no freeze authority)`);
  console.log(explorerAddress(token.mint));
});
