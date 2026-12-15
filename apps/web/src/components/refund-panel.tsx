"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { announce } from "@/components/announcer";
import { describeError, newIdempotencyKey, postJson, waitForOperation } from "@/lib/client/api";
import type { OperationView } from "@/lib/drops/operations";

interface RefundPanelProps {
  publicId: string;
  amountDisplay: string;
  symbol: string;
}

/**
 * "Refund unclaimed". No wallet is needed: the server signs and pays for the refund, and the program sends
 * the tokens back to the wallet that funded the gift. The live region is always in the page so screen
 * readers announce each change.
 */
export function RefundPanel({ publicId, amountDisplay, symbol }: RefundPanelProps) {
  const router = useRouter();
  const [isBusy, setIsBusy] = useState(false);
  const [message, setMessage] = useState("");

  const refund = async () => {
    setIsBusy(true);
    setMessage("Sending the refund…");
    try {
      const started = await postJson<OperationView>(`/api/drops/${publicId}/refund`, { idempotencyKey: newIdempotencyKey() });
      const view = started.state === "submitted" || started.state === "cosigning" ? await waitForOperation(started.id) : started;
      if (view.state === "confirmed") {
        setMessage("Refunded.");
        announce(`Refunded ${amountDisplay} ${symbol} to the wallet that funded this gift.`);
        router.refresh();
        return;
      }
      setMessage(view.failureReason ?? "The network has not confirmed the refund yet. Reload this page in a minute.");
    } catch (error) {
      setMessage(describeError(error));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        onClick={isBusy ? undefined : refund}
        aria-disabled={isBusy || undefined}
        className="self-start rounded-xl bg-foreground px-5 py-3 font-semibold text-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground aria-disabled:opacity-40"
      >
        {isBusy ? "Refunding…" : `Refund unclaimed ${amountDisplay} ${symbol}`}
      </button>
      <p role="status" aria-live="polite" className="min-h-5 text-sm">
        {message}
      </p>
    </div>
  );
}
