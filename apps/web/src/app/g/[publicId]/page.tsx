import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { ClaimPanel } from "@/components/claim-panel";
import { DevnetLabel, MemeCard } from "@/components/meme-card";
import { RefundNotice } from "@/components/refund-notice";
import { SignInButton, SignOutButton } from "@/components/sign-in-status";
import { explorerAddressUrl, explorerTxUrl } from "@/lib/config";
import { getGiftView, type GiftView } from "@/lib/drops/view";
import { getDatabase } from "@/lib/server/deps";
import { settlePendingTransactions } from "@/lib/server/settle";
import { currentViewer } from "@/lib/server/viewer";
import type { Viewer } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "A meme gift · Meme Drops",
  description: "Someone sent you a meme with a few devnet test tokens.",
  robots: { index: false },
};

/**
 * The gift page. Anyone with the link can read it without a wallet. It only reads the database, so
 * opening it, refreshing it or sharing it never prepares or uses up a claim.
 */
export default function GiftPage({ params }: PageProps<"/g/[publicId]">) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-10">
      <DevnetLabel />
      <Suspense
        fallback={
          <div role="status" className="aspect-square w-full rounded-3xl bg-foreground/10 motion-safe:animate-pulse">
            <span className="sr-only">Loading the gift…</span>
          </div>
        }
      >
        <Gift params={params} />
      </Suspense>
    </main>
  );
}

async function Gift({ params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params;
  const viewer = await currentViewer();
  // Records a funding or claim that confirmed after its sender left. It reads the chain, never sends.
  await settlePendingTransactions(publicId);
  const gift = await getGiftView(getDatabase(), publicId, viewer, new Date());
  if (!gift) notFound();

  return (
    <>
      <MemeCard templateId={gift.templateId} caption={gift.caption} altText={gift.altText} />
      <header className="flex flex-col gap-1">
        <p className="text-sm text-foreground/70">From @{gift.senderLogin}</p>
        <h1 className="text-3xl font-semibold tracking-tight">
          {gift.amount.display} {gift.amount.symbol}
          {gift.guestCount > 1 ? " each" : null}
        </h1>
        {gift.guestCount > 1 ? (
          <p className="text-sm font-medium">
            Token Rain for {gift.guestCount} guests: {gift.claimedCount} of {gift.guestCount} claimed
          </p>
        ) : null}
        {gift.amount.isTestToken ? <p className="text-sm text-foreground/60">A devnet test token with no market value.</p> : null}
      </header>
      <GiftState gift={gift} viewer={viewer} />
      <p className="text-xs text-foreground/60">
        <a href={explorerAddressUrl(gift.dropAddress)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
          See this gift on the Solana explorer<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </p>
    </>
  );
}

function GiftState({ gift, viewer }: { gift: GiftView; viewer: Viewer | null }) {
  const returnTo = `/g/${gift.publicId}`;
  if (gift.status === "funding") return <Notice title="Not ready yet">This gift has not been funded yet. Check back soon.</Notice>;

  // A handoff exists only once its slot is claimed: the whole gift, or a Token Rain guest's own share.
  if (gift.handoff) return <PassedOn gift={gift} handoff={gift.handoff} />;

  const isRain = gift.guestCount > 1;
  if (gift.viewerClaimed && isRain) {
    return (
      <Notice title="You kept your share">
        The tokens are in your wallet.{" "}
        {gift.claimSignature ? (
          <a href={explorerTxUrl(gift.claimSignature)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            View your claim<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
        {gift.hasTrail ? (
          <Link href={`/g/${gift.publicId}/trail`} className="ml-4 underline underline-offset-4">
            Follow the meme
          </Link>
        ) : null}
      </Notice>
    );
  }

  // A refund, or the funder's "Refund unclaimed" once the gift has expired.
  if (gift.refund || gift.refundPending || (gift.status === "expired" && gift.refundable)) {
    return (
      <>
        <RefundNotice gift={gift} />
        {gift.hasTrail ? <TrailLink publicId={gift.publicId} /> : null}
      </>
    );
  }

  if (gift.status === "claimed") {
    return (
      <Notice title={gift.viewer === "recipient" ? "You kept it" : isRain ? "Every share is claimed" : "Already claimed"}>
        {gift.viewer === "recipient" ? "The tokens are in your wallet." : isRain ? "All the guests have claimed their shares." : "This gift has already been claimed."}{" "}
        {gift.claimSignature ? (
          <a href={explorerTxUrl(gift.claimSignature)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            View the claim<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
        {gift.hasTrail ? (
          <Link href={`/g/${gift.publicId}/trail`} className="ml-4 underline underline-offset-4">
            Follow the meme
          </Link>
        ) : null}
      </Notice>
    );
  }

  if (gift.status === "expired") {
    return <Notice title="Expired">This gift expired on {new Date(gift.expiresAt).toUTCString()} and can no longer be claimed.</Notice>;
  }

  if (gift.viewer === "anonymous") {
    return (
      <Notice title="Is this for you?">
        <span className="mb-3 block">
          {isRain ? "If you are on the guest list, sign in with that GitHub account." : "Sign in with the GitHub account it was sent to."} You will need a
          Solana wallet to receive it.
        </span>
        <SignInButton returnTo={returnTo} label="Sign in with GitHub to claim" />
      </Notice>
    );
  }

  if (gift.viewer === "sender") {
    return (
      <Notice title={isRain ? "Waiting for your guests" : `Waiting for @${gift.recipientLogin}`}>
        <span className="mb-2 block">
          {isRain
            ? `Your gift is funded. ${gift.claimedCount} of ${gift.guestCount} guests have claimed; only your guests can claim.`
            : `Your gift is funded. Only @${gift.recipientLogin} can claim it.`}
        </span>
        <Link href={`/drops/${gift.publicId}`} className="underline underline-offset-4">
          Share the link again
        </Link>
        {gift.hasTrail ? (
          <Link href={`/g/${gift.publicId}/trail`} className="ml-4 underline underline-offset-4">
            Follow the meme
          </Link>
        ) : null}
      </Notice>
    );
  }

  if (gift.viewer === "other") {
    return (
      <Notice title={isRain ? "You are not on this guest list" : "This gift belongs to a different account"}>
        <span className="mb-3 block">
          You are signed in as @{viewer?.login}. If the gift is yours, sign out and sign in with the GitHub account it was sent to.
        </span>
        <SignOutButton label="Sign out and switch account" />
      </Notice>
    );
  }

  if (gift.pendingTransfer) {
    return <Notice title="Checking the transfer">We&apos;re checking the transfer. You don&apos;t need to send again. Reload this page in a minute.</Notice>;
  }

  return (
    <>
      <ClaimPanel publicId={gift.publicId} amountDisplay={gift.amount.display} symbol={gift.amount.symbol} caption={gift.caption} canPass={gift.canPass} />
      {gift.hasTrail ? <TrailLink publicId={gift.publicId} /> : null}
    </>
  );
}

/** A claimed gift whose recipient kept part and passed the rest on. Names the next person only to the recipient. */
function PassedOn({ gift, handoff }: { gift: GiftView; handoff: NonNullable<GiftView["handoff"]> }) {
  const symbol = gift.amount.symbol;
  if (gift.viewer !== "recipient" && gift.viewer !== "sender") return <Notice title="Already claimed">This gift has already been claimed.</Notice>;
  const title = gift.viewer === "recipient" ? "You passed it on" : `@${gift.recipientLogin} passed it on`;
  return (
    <Notice title={title}>
      <span className="mb-2 block">
        {gift.viewer === "recipient" ? "You kept" : "They kept"} {handoff.keptDisplay} {symbol} and passed {handoff.passedDisplay} {symbol}
        {handoff.nextLogin ? ` to @${handoff.nextLogin}` : " on"}.
      </span>
      <span className="flex flex-wrap gap-x-4 gap-y-1">
        {handoff.childPublicId ? (
          <Link href={`/drops/${handoff.childPublicId}`} className="underline underline-offset-4">
            Share the new link
          </Link>
        ) : null}
        <Link href={`/g/${gift.publicId}/trail`} className="underline underline-offset-4">
          Follow the meme
        </Link>
        {gift.claimSignature ? (
          <a href={explorerTxUrl(gift.claimSignature)} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
            View the transaction<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </span>
    </Notice>
  );
}

function TrailLink({ publicId }: { publicId: string }) {
  return (
    <Link href={`/g/${publicId}/trail`} className="self-start text-sm underline underline-offset-4">
      Follow the meme
    </Link>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-3xl border border-foreground/10 p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="text-sm text-foreground/80">{children}</div>
    </section>
  );
}
