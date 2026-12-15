"use client";

import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { network } from "@/lib/config";
import "@solana/wallet-adapter-react-ui/styles.css";

/**
 * Wallet connection for the composer and the claim panel. Wallets are found through the Wallet
 * Standard, so no adapter list is needed. The endpoint is the public devnet one from the config: the
 * browser only asks the wallet to sign, and the server sends every transaction through its own RPC.
 */
export function WalletProviders({ children }: { children: ReactNode }) {
  return (
    <ConnectionProvider endpoint={network.rpcUrl}>
      <WalletProvider wallets={[]} autoConnect={false}>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

/** The wallet button renders only in the browser, where wallets can be detected. */
export const WalletButton = dynamic(() => import("@solana/wallet-adapter-react-ui").then((module) => module.WalletMultiButton), {
  ssr: false,
  loading: () => <span className="inline-block h-12 w-40 motion-safe:animate-pulse rounded-md bg-foreground/10" aria-hidden="true" />,
});
