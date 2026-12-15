import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { Suspense } from "react";
import { CopyLink } from "@/components/copy-link";
import { DevnetLabel, MemeCard } from "@/components/meme-card";
import { RefundNotice } from "@/components/refund-notice";
import { SignInButton } from "@/components/sign-in-status";
import { explorerTxUrl } from "@/lib/config";
import { getGiftView } from "@/lib/drops/view";
import { getDatabase } from "@/lib/server/deps";
import { settlePendingTransactions } from "@/lib/server/settle";
import { env } from "@/lib/server/env";
import { currentViewer } from "@/lib/server/viewer";

export const metadata: Metadata = { title: "Share your gift · Meme Drops", robots: { index: false } };

/** The sender's page for a gift: the link and QR code, shown only once funding is confirmed. */
export default function SharePage({ params }: PageProps<"/drops/[publicId]">) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-10">
      <DevnetLabel />
      <Suspense fallback={<p className="text-foreground/70">Loading your gift…</p>}>
        <Share params={params} />
      </Suspense>
    </main>
  );
}

async function Share({ params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params;
  const viewer = await currentViewer();
  if (!viewer) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">Your gift</h1>
        <p className="text-sm text-foreground/70">Sign in with the GitHub account that sent this gift to see its link and who has claimed it.</p>
        <SignInButton returnTo={`/drops/${publicId}`} label="Sign in to see your gift" />
      </section>
    );
  }
  await settlePendingTransactions(publicId);
  const gift = await getGiftView(getDatabase(), publicId, viewer, new Date());
  if (!gift || gift.viewer !== "sender") notFound();

  if (gift.status === "funding") {
    return (
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Not funded yet</h1>
        <p className="text-foreground/70">The network has not confirmed the funding yet, so there is no link to share. Reload this page in a minute.</p>
      </section>
    );
  }

  const url = new URL(`/g/${gift.publicId}`, env.appUrl()).toString();
  const qr = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });

  return (
    <>
      <header className="flex flex-col gap-1">
        <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">{gift.depth > 0 ? "Passed on and funded" : "Funded"}</p>
        <h1 className="text-2xl font-semibold">
          {gift.guestCount > 1
            ? `${gift.amount.display} ${gift.amount.symbol} each for ${gift.guestCount} guests`
            : `${gift.amount.display} ${gift.amount.symbol} for @${gift.recipientLogin}`}
        </h1>
        {gift.fundingSignature ? (
          <a href={explorerTxUrl(gift.fundingSignature)} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4">
            View the funding on the Solana explorer<span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </header>
      <MemeCard templateId={gift.templateId} caption={gift.caption} altText={gift.altText} size="small" />
      <CopyLink url={url} />
      {/* The QR code is drawn by the qrcode library from this site's own URL, then shown as an image. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`data:image/svg+xml;utf8,${encodeURIComponent(qr)}`} alt="QR code that opens the gift link above" width={240} height={240} className="self-center rounded-xl bg-white p-2" />
      {gift.guestCount > 1 && gift.guests ? <GuestStatus guests={gift.guests} claimedCount={gift.claimedCount} /> : null}
      <p className="text-sm text-foreground/70">
        {gift.status === "claimed"
          ? "Claimed."
          : gift.status === "expired"
            ? "This gift expired before every share was claimed."
            : gift.guestCount > 1
              ? `Only your guests can claim, until ${new Date(gift.expiresAt).toUTCString()}. The page shows others only how many shares are claimed.`
              : `Only @${gift.recipientLogin} can claim it, until ${new Date(gift.expiresAt).toUTCString()}.`}
      </p>
      <RefundNotice gift={gift} />
      {gift.hasTrail ? (
        <Link href={`/g/${gift.publicId}/trail`} className="text-sm underline underline-offset-4">
          Follow the meme
        </Link>
      ) : null}
    </>
  );
}

/** The Token Rain guest list, shown only to the sender. Claimed or not is said in words, not by colour. */
function GuestStatus({ guests, claimedCount }: { guests: readonly { login: string; claimed: boolean }[]; claimedCount: number }) {
  return (
    <section aria-labelledby="guest-status" className="flex flex-col gap-2 rounded-2xl border border-foreground/15 p-4">
      <h2 id="guest-status" className="text-base font-semibold">
        Guests: {claimedCount} of {guests.length} claimed
      </h2>
      <ul className="flex flex-col gap-1 text-sm">
        {guests.map((guest) => (
          <li key={guest.login} className="flex justify-between gap-3">
            <span>@{guest.login}</span>
            <span className={guest.claimed ? "font-semibold" : "text-foreground/70"}>{guest.claimed ? "Claimed" : "Not claimed yet"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
