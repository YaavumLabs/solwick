import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";

/** Shared helpers for the devnet setup scripts. Nothing here ever prints a secret key. */

export const ROOT = path.resolve(__dirname, "..");
export const KEYS_DIR = path.join(ROOT, "keys");
export const CONFIG_PATH = path.join(ROOT, "config", "devnet.json");

/** The local keypairs the project uses. They live in `keys/`, which git ignores. */
export const KEY_NAMES = ["deployer", "approver", "alice", "bob"] as const;
export type KeyName = (typeof KEY_NAMES)[number];

export interface TokenConfig {
  name: string;
  mint: string | null;
  decimals: number;
  tokenProgram: string;
  isTestToken: boolean;
  referenceMarket?: { note: string; network: string; mainnetMint: string; coingeckoId: string };
}

export interface DevnetConfig {
  cluster: "devnet";
  rpcUrl: string;
  programId: string | null;
  tokens: Record<string, TokenConfig>;
}

export function readConfig(): DevnetConfig {
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as DevnetConfig;
  // These scripts mint free test tokens, so they refuse anything that is not devnet.
  if (config.cluster !== "devnet") throw new Error(`config/devnet.json must stay on devnet, found "${config.cluster}"`);
  return config;
}

export function writeConfig(config: DevnetConfig): void {
  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`);
}

export function connection(config: DevnetConfig = readConfig()): Connection {
  return new Connection(process.env.SOLANA_RPC_URL ?? config.rpcUrl, "confirmed");
}

export function keyPath(name: KeyName): string {
  return path.join(KEYS_DIR, `${name}.json`);
}

/**
 * The program's own keypair, which fixes its address. Anchor expects this file name. Whoever holds it
 * can deploy to that address, so it stays in `keys/` with the wallets.
 */
export const PROGRAM_KEY_PATH = path.join(KEYS_DIR, "meme_drops-keypair.json");

export function readKeyFile(file: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8")) as number[]));
}

export function isKeyName(value: string): value is KeyName {
  return (KEY_NAMES as readonly string[]).includes(value);
}

/** Loads a keypair saved in the Solana CLI format: a JSON array of 64 bytes. */
export function loadKey(name: KeyName): Keypair {
  const file = keyPath(name);
  if (!fs.existsSync(file)) throw new Error(`Missing keys/${name}.json. Run "pnpm keys" first.`);
  return readKeyFile(file);
}

/** A wallet given as one of the local key names or as a base58 address. */
export function resolveAddress(value: string): PublicKey {
  if (isKeyName(value)) return loadKey(value).publicKey;
  try {
    return new PublicKey(value);
  } catch {
    throw new Error(`"${value}" is neither a known key name (${KEY_NAMES.join(", ")}) nor a Solana address`);
  }
}

/** Exact decimal string to base units. No floating point, and no more precision than the token allows. */
export function toBaseUnits(amount: string, decimals: number): bigint {
  const trimmed = amount.trim().replace(/_/g, "");
  if (!/^\d+(\.\d+)?$/.test(trimmed)) throw new Error(`Invalid amount "${amount}"`);
  const [whole, fraction = ""] = trimmed.split(".");
  if (fraction.length > decimals) throw new Error(`"${amount}" has more than ${decimals} decimal places`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
}

/** Base units back to a plain decimal string. */
export function fromBaseUnits(units: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = units / scale;
  const fraction = (units % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function explorerAddress(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}

export function explorerTx(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

/** Runs a script's main function and exits non-zero with a short message when it fails. */
export function run(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    // Setting the code lets open sockets close on their own. Calling process.exit here crashes Node on Windows.
    process.exitCode = 1;
  });
}
