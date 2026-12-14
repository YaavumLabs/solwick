import fs from "node:fs";
import { Keypair } from "@solana/web3.js";
import { KEYS_DIR, KEY_NAMES, PROGRAM_KEY_PATH, connection, keyPath, loadKey, readConfig, readKeyFile, run, writeConfig } from "./lib";

/**
 * Creates any missing local keypair and lists every public key with its devnet SOL balance.
 * Existing keys are never replaced. Only public keys are printed.
 *
 *   pnpm keys
 */
run(async () => {
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const conn = connection();

  for (const name of KEY_NAMES) {
    const file = keyPath(name);
    const created = createIfMissing(file);
    const publicKey = loadKey(name).publicKey;
    let balance = "balance unavailable";
    try {
      balance = `${(await conn.getBalance(publicKey)) / 1e9} SOL`;
    } catch {
      // The RPC being down must not stop key creation.
    }
    console.log(`${name.padEnd(9)} ${publicKey.toBase58()}  ${balance}${created ? "  (new)" : ""}`);
  }

  const programCreated = createIfMissing(PROGRAM_KEY_PATH);
  const programId = readKeyFile(PROGRAM_KEY_PATH).publicKey.toBase58();
  console.log(`${"program".padEnd(9)} ${programId}${programCreated ? "  (new)" : ""}`);

  // The committed config names the team's program. A fresh clone keeps that address and only
  // fills it in when the config has none.
  const config = readConfig();
  if (config.programId === null) {
    config.programId = programId;
    writeConfig(config);
    console.log("Recorded the program address in config/devnet.json");
  } else if (config.programId !== programId) {
    console.log(`Note: config/devnet.json points at ${config.programId}, which this local program key cannot deploy to.`);
  }
});

function createIfMissing(file: string): boolean {
  if (fs.existsSync(file)) return false;
  fs.writeFileSync(file, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  return true;
}
