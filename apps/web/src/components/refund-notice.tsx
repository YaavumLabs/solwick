import { RefundPanel } from "@/components/refund-panel";
import { explorerTxUrl } from "@/lib/config";
import type { GiftView } from "@/lib/drops/view";

/**
 * The refund part of a gift: a finished refund (shown to everyone, like the funding), a refund still being
 * checked, or, for the account that funded the gift, the "Refund unclaimed" button once the gift has expired.
 * Renders nothing when none of these applies.
 */
export function RefundNotice({ gift }: { gift: GiftView }) {
  const symbol = gift.amount.symbol;
  if (gift.refund) {
    return (
      <section aria-labelledby="refund-heading" className="flex flex-col gap-2 rounded-3xl border border-foreground/10 p-5">
        <h2 id="refund-heading" className="text-lg font-semibold">
          Refunded
        </h2>
        <p className="text-sm text-foreground/80">
          {gift.refund.display} {symbol} that nobody claimed went back to the wallet that funded this gift.{" "}
          <a href={explorerTxUrl(gift.refund.signature)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            View the refund<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>
      </section>
    );
  }
  if (gift.refundPending) {
    return (
      <section aria-labelledby="refund-heading" className="flex flex-col gap-2 rounded-3xl border border-foreground/10 p-5">
        <h2 id="refund-heading" className="text-lg font-semibold">
          Checking the refund
        </h2>
        <p className="text-sm text-foreground/80">We&apos;re checking the refund. You don&apos;t need to ask again. Reload this page in a minute.</p>
      </section>
    );
  }
  if (!gift.refundable || gift.status !== "expired") return null;

  const amount = `${gift.refundable.display} ${symbol}`;
  return (
    <section aria-labelledby="refund-heading" className="flex flex-col gap-3 rounded-3xl border border-foreground/10 p-5">
      <h2 id="refund-heading" className="text-lg font-semibold">
        {gift.canRefund ? "Refund the unclaimed shares" : "Claims are closed"}
      </h2>
      {gift.canRefund ? (
        <>
          <p className="text-sm text-foreground/80">
            This gift expired, so nobody can claim it any more. Refunding sends the unclaimed {amount} back to the wallet that funded it. You don&apos;t need to
            connect a wallet or pay a fee.
          </p>
          <RefundPanel publicId={gift.publicId} amountDisplay={gift.refundable.display} symbol={symbol} />
        </>
      ) : (
        <p className="text-sm text-foreground/80">
          You can refund the unclaimed {amount} once the gift expires on {new Date(gift.expiresAt).toUTCString()}. Reload this page then.
        </p>
      )}
    </section>
  );
}
