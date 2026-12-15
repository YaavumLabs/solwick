"use client";

import { useId } from "react";
import { CoinGeckoAttribution } from "@/components/market/CoinGeckoAttribution";
import { formatUsd, formatUtc } from "@/components/market/format";
import { RefreshIcon, StatusIcon } from "@/components/market/icons";
import { SimulatedBanner } from "@/components/market/SimulatedStale";
import { BUTTON, CARD } from "@/components/market/styles";
import { WhyThisAmount } from "@/components/market/WhyThisAmount";
import { DevnetLabel, MemeCard } from "@/components/meme-card";
import { WalletButton } from "@/components/wallet-provider";
import type { DropPreview } from "@/lib/drops/create";
import { errorClass, ReviewRow } from "./composer-fields";

export interface ReviewStepProps {
  readonly preview: DropPreview;
  /** The mainnet asset whose price values the token, such as BONK. */
  readonly referenceName: string;
  readonly isBusy: boolean;
  readonly refreshing: boolean;
  /** True once a wallet that can sign is connected. */
  readonly canFund: boolean;
  /** Why the last step failed, or null. */
  readonly message: string | null;
  /** What a refresh changed, or null. */
  readonly notice: string | null;
  readonly onFund: () => void;
  readonly onEdit: () => void;
  readonly onRefresh: () => void;
}

/**
 * The review: exactly what the wallet will sign, its value at the CoinGecko price behind it, and that price's
 * own time. Refresh asks the server again; a changed amount is said aloud and shown before anything is signed.
 */
export function ReviewStep(props: ReviewStepProps) {
  const { preview, referenceName, isBusy, refreshing, canFund, message, notice, onFund, onEdit, onRefresh } = props;
  const symbol = preview.token.symbol;
  const isRain = preview.guests.length > 1;
  const hasRemainder = preview.remainderUnits !== "0";
  const usd = preview.usd;
  const guestNames = preview.guests.map((guest) => `@${guest.login}`).join(", ");
  const ids = useId();
  const canPress = !isBusy;
  const fundReady = canFund && canPress;

  return (
    <section className="flex flex-col gap-5" aria-labelledby={`${ids}-title`}>
      <h2 id={`${ids}-title`} tabIndex={-1} data-step-focus className="text-xl font-semibold focus:outline-none">
        Review your gift
      </h2>
      <DevnetLabel />
      {preview.price?.simulated ? <SimulatedBanner /> : null}
      <MemeCard templateId={preview.templateId} caption={preview.caption} altText={preview.altText} />

      <dl className="divide-y divide-foreground/10 rounded-2xl border border-foreground/15 text-sm">
        <ReviewRow
          label="To"
          value={isRain ? `${preview.guests.length} guests: ${guestNames}` : `@${preview.recipient.login} on GitHub`}
          note={isRain ? "Token Rain: each guest claims one equal share. Only you see this list." : undefined}
        />
        <ReviewRow
          label="Budget"
          value={<Amount display={preview.amountDisplay} symbol={symbol} />}
          note={budgetNote(preview)}
        />
        {isRain ? (
          <ReviewRow
            label="Each guest gets"
            value={<Amount display={preview.shareDisplay} symbol={symbol} />}
            note={usd ? `Worth ${formatUsd(usd.share)} at the price below` : undefined}
          />
        ) : null}
        <ReviewRow
          label="Your wallet signs"
          value={<Amount display={preview.fundedDisplay} symbol={symbol} />}
          note={`Exactly ${preview.fundedUnits} base units${usd ? `, worth ${formatUsd(usd.funded)}` : ""}. Nothing else leaves your wallet.`}
        />
        {hasRemainder ? (
          <ReviewRow
            label="Stays with you"
            value={<Amount display={preview.remainderDisplay} symbol={symbol} />}
            note="Too small to split evenly between the guests, so it is not sent."
          />
        ) : null}
        <ReviewRow label="Claimable until" value={new Date(preview.expiresAt).toLocaleString()} />
      </dl>

      <PriceUsed preview={preview} referenceName={referenceName} refreshing={refreshing} notice={notice} onRefresh={onRefresh} />

      <p className="text-sm text-foreground/75">
        {isRain
          ? "Each guest claims by signing in with their own GitHub account. The link stays private until the gift is funded."
          : `Only @${preview.recipient.login} can claim it, after signing in with that GitHub account. The link stays private until the gift is funded.`}
      </p>

      <WhyThisAmount symbol={symbol} referenceName={referenceName} price={preview.price} preview={preview.sizing} />
      <CoinGeckoAttribution />

      <div className="flex flex-wrap items-center gap-3">
        <WalletButton />
        {/* aria-disabled, not disabled: the button keeps focus while busy, and says why it cannot be pressed. */}
        <button
          type="button"
          onClick={fundReady ? onFund : undefined}
          aria-disabled={!fundReady || undefined}
          aria-describedby={canFund ? undefined : `${ids}-wallet`}
          className="min-h-11 rounded-xl bg-foreground px-5 py-3 font-semibold text-background aria-disabled:opacity-40"
        >
          {isBusy && !refreshing ? "Waiting for wallet…" : "Fund gift"}
        </button>
        <button
          type="button"
          onClick={canPress ? onEdit : undefined}
          aria-disabled={!canPress || undefined}
          className="min-h-11 min-w-11 px-3 text-sm underline underline-offset-4 aria-disabled:opacity-40"
        >
          Edit
        </button>
      </div>
      {canFund ? null : (
        <p id={`${ids}-wallet`} className="text-sm text-foreground/75">
          Connect a Solana wallet to fund the gift.
        </p>
      )}
      {message ? (
        <p role="alert" className={errorClass}>
          {message}
        </p>
      ) : null}
    </section>
  );
}

function Amount({ display, symbol }: { readonly display: string; readonly symbol: string }) {
  return (
    <span className="font-mono">
      {display} {symbol}
    </span>
  );
}

function budgetNote(preview: DropPreview): string {
  const parts: string[] = [];
  if (preview.requestedUsd !== null) parts.push(`You entered ${formatUsd(preview.requestedUsd)}; this is the exact amount it buys.`);
  if (preview.usd) parts.push(`Worth ${formatUsd(preview.usd.budget)} at the price below.`);
  if (preview.token.isTestToken) parts.push("A devnet test token with no market value of its own.");
  return parts.join(" ");
}

interface PriceUsedProps {
  readonly preview: DropPreview;
  readonly referenceName: string;
  readonly refreshing: boolean;
  readonly notice: string | null;
  readonly onRefresh: () => void;
}

/** The price behind the figures, CoinGecko's own time for it, and a Refresh button. */
function PriceUsed({ preview, referenceName, refreshing, notice, onRefresh }: PriceUsedProps) {
  const headingId = useId();
  const { price } = preview;
  const fresh = price !== null && price.freshness.fresh;
  return (
    <section aria-labelledby={headingId} className={`${CARD} flex flex-col gap-2 text-sm`}>
      <h3 id={headingId} className="text-base font-semibold">
        Price used
      </h3>
      {price ? (
        <>
          <p>
            <strong className="font-mono text-base">{formatUsd(price.priceUsd, { exact: true })}</strong> per {referenceName}, from
            CoinGecko
          </p>
          <p>CoinGecko&rsquo;s time: {price.sourceTime === null ? "not given" : formatUtc(price.sourceTime)}</p>
          <p className="flex items-center gap-2 font-medium">
            <StatusIcon status={fresh ? "fresh" : "stale"} />
            {fresh ? "Fresh" : `Not fresh: ${price.freshness.message ?? "USD values are off."} The token amounts above are exact.`}
          </p>
        </>
      ) : (
        <p className="flex items-center gap-2 font-medium">
          <StatusIcon status="unavailable" />
          No CoinGecko price right now, so USD values are off. The token amounts above are exact.
        </p>
      )}
      <button type="button" onClick={refreshing ? undefined : onRefresh} aria-disabled={refreshing || undefined} className={`${BUTTON} w-fit`}>
        <RefreshIcon spinning={refreshing} />
        {refreshing ? "Refreshing…" : "Refresh price"}
      </button>
      {/* Always present, so the outcome of a refresh is announced as it appears. */}
      <p role="status" aria-live="polite" className={notice ? "font-medium" : "sr-only"}>
        {notice}
      </p>
    </section>
  );
}
