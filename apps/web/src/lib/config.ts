import devnet from "../../../../config/devnet.json";

/**
 * The public network settings the app runs on: which cluster, which program, and which tokens can be sent.
 * These are addresses anyone can read on chain, so they are committed in `config/devnet.json`.
 * Secrets never belong here.
 */

export interface TokenConfig {
  /** Display name. A token is identified by its mint, never by its name or symbol. */
  name: string;
  /** The token's address. Null until the setup script has created it. */
  mint: string | null;
  decimals: number;
  tokenProgram: string;
  /** True for a devnet token with no market value. */
  isTestToken: boolean;
  /** A real asset whose price is shown as a labeled reference for a test token. */
  referenceMarket?: { note: string; network: string; mainnetMint: string; coingeckoId: string };
}

export interface NetworkConfig {
  cluster: "devnet";
  rpcUrl: string;
  programId: string | null;
  tokens: Record<string, TokenConfig>;
}

export const network = devnet as NetworkConfig;

/** Every sendable token with its symbol, in the order the config lists them. */
export const tokens = Object.entries(network.tokens).map(([symbol, token]) => ({ symbol, ...token }));

export function explorerAddressUrl(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=${network.cluster}`;
}

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=${network.cluster}`;
}
