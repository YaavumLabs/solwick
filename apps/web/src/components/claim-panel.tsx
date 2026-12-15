"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { announce } from "@/components/announcer";
import { RemixDrawer } from "@/components/remix-drawer";
import { WalletButton, WalletProviders } from "@/components/wallet-provider";
import { describeError, newIdempotencyKey, postJson, signServerTransaction, waitForOperation } from "@/lib/client/api";
import type { PreparedClaim } from "@/lib/drops/claim";
import type { OperationView } from "@/lib/drops/operations";

interface ClaimPanelProps {
  publicId: string;
  amountDisplay: string;
  symbol: string;
  /** The gift's caption, offered as the starting point when passing part on. */
  caption: string;
  /** The server says this gift may be passed on (it is below the depth cap). */
  canPass: boolean;
}

export function ClaimPanel(props: ClaimPanelProps) {
  return (
    <WalletProviders>
      <ClaimSteps {...props} />
    </WalletProviders>
  );
}

/**
 * The recipient connects a wallet and taps "Keep all". The server builds the exact claim and pays its
 * fee; the wallet signing it proves the recipient controls the wallet the tokens go to.
 */
function ClaimSteps({ publicId, amountDisplay, symbol, caption, canPass }: ClaimPanelProps) {
  const router = useRouter();
  const { publicKey, signTransaction } = useWallet();
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const hintId = useId();
  const canClaim = Boolean(publicKey && signTransaction) && !isBusy;

  const claim = async () => {
    if (!publicKey || !signTransaction) return;
    setIsBusy(true);
    setMessage(null);
    try {
      const prepared = await postJson<PreparedClaim>(`/api/drops/${publicId}/claim`, { wallet: publicKey.toBase58(), idempotencyKey: newIdempotencyKey() });
      const signed = await signServerTransaction(prepared.transaction, signTransaction);
      setMessage("Waiting for the network to confirm…");
      const submitted = await postJson<OperationView>(`/api/operations/${prepared.operationId}/submit`, { transaction: signed });
      const view = submitted.state === "submitted" ? await waitForOperation(prepared.operationId) : submitted;
      if (view.state === "confirmed") {
        setMessage(null);
        announce(`You kept ${amountDisplay} ${symbol}. The tokens are in your wallet.`);
        router.refresh();
        return;
      }
      setMessage(view.failureReason ?? "The network has not confirmed it yet. Reload this page in a minute.");
    } catch (error) {
      setMessage(describeError(error));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-4 rounded-3xl border border-foreground/10 p-5">
      <h2 className="text-lg font-semibold">This gift is for you</h2>
      <p id={hintId} className="text-sm text-foreground/70">Connect a Solana wallet to receive it. You do not need any SOL: the network fee is covered.</p>
      <div className="flex flex-wrap items-center gap-3">
        <WalletButton />
        <button
          type="button"
          onClick={canClaim ? claim : undefined}
          aria-disabled={!canClaim || undefined}
          aria-describedby={hintId}
          className="rounded-xl bg-foreground px-5 py-3 font-semibold text-background aria-disabled:opacity-40"
        >
          {isBusy ? "Claiming…" : `Keep all ${amountDisplay} ${symbol}`}
        </button>
      </div>
      <p role="status" aria-live="polite" className="text-sm">
        {message ?? ""}
      </p>
      {canPass ? <RemixDrawer publicId={publicId} caption={caption} amountDisplay={amountDisplay} symbol={symbol} /> : null}
    </section>
  );
}
